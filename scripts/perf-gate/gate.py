"""Starts Modulo with a large synthetic dataset and runs k6-tests/slo-gate.js on it. See run.sh."""

import argparse
import json
import os
import shutil
import signal
import subprocess
import sys
import tempfile
import threading
import time
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts/phase3-gate"))
from gate import Api, Proc, Tokens, free_port, run, wait_http  # noqa: E402  the issuer and helpers of the Phase 3 gate

NOTES, CARDS = 100_000, 10_000
PLUGINS, RECORDS = 130, 500  # plugins with a schema of their own, and what each of them keeps
K6 = "grafana/k6:1.4.0@sha256:6a3ee54ac0e9ff5527923f6295257453dd88012f32f40dadf0eb1b638cbb21c7"

# About 1.5 kB of text for each note, 20 notes for each subject, two links from each note.
SEED = """
insert into application.notes (note_id, title, content, markdown_content, user_id, version, created_at, updated_at, is_public)
  select n, 'Note ' || n, body, body, {owner}, 0, now() - n * interval '1 minute', now() - n * interval '1 minute', false
  from (select n, 'About subject' || (n % {subjects} + 1) || 'x. ' || (select string_agg(md5(n || '-' || k), ' ') from generate_series(1, 44) k) as body
        from generate_series(1, {notes}) n) seeded;
insert into application.note_links (link_id, link_type, source_note_id, target_note_id)
  select gen_random_uuid(), 'REFERENCES', n, (n * 7919::bigint + k) % {notes} + 1 from generate_series(1, {notes}) n, generate_series(1, 2) k;
insert into inbox_cards (id, owner_id, source, external_id, kind, title, summary, artifact_ref, artifact_sha256, updated_at)
  select gen_random_uuid(), {owner}, 'morphe', 'load-' || n, 'fab_release', 'Release ' || n, repeat('Text. ', 50), 'load:' || n,
         encode(sha256(n::text::bytea), 'hex'), now() - n * interval '1 second' from generate_series(1, {cards}) n;
insert into plugin_state_schemas (owner_id, namespace, schema_id, schema_version, definition)
  select {owner}, 'plugin-' || p, 'load-item', 1, jsonb_build_object('type', 'object', 'additionalProperties', false, 'required', jsonb_build_array('title'),
    'properties', (select jsonb_object_agg(name, '{{"type": "string", "maxLength": 2000}}'::jsonb)
                   from unnest(array['title', 'text'] || (select array_agg('field' || k) from generate_series(1, 20) k)) name))
  from generate_series(1, {plugins}) p;
insert into plugin_state (owner_id, workspace_id, namespace, state_key, schema_id, schema_version, version, value, payload_bytes)
  select {owner}, 'personal', 'plugin-' || p, 'item-' || k, 'load-item', 1, 1, value, octet_length(value::text)
  from generate_series(1, {plugins}) p, generate_series(1, {records}) k,
       lateral (select jsonb_build_object('title', 'Item ' || k, 'text', repeat(md5(p || '-' || k), 20)) as value) made;
"""


class Load:
    def __init__(self, work, report, url, tokens, account):
        self.work, self.report, self.url, self.tokens, self.account = work, report, url, tokens, account
        self.first_card = 0
        self.seconds = int(os.environ.get("SECONDS_MEASURED", "60"))

    def run(self, name):
        """One run of k6; the limits are in the script, and k6 fails if one is not kept."""
        report = self.report / f"slo-gate-{name}.json"
        environment = {"BASE_URL": self.url, "TOKEN": self.tokens.mint("owner"), "ACCOUNT": self.account, "NOTES": NOTES, "PLUGINS": PLUGINS, "RECORDS": RECORDS, "CARDS": "/work/cards.json",
                       "SECONDS": self.seconds, "FIRST_CARD": self.first_card, "REPORT": f"/report/{report.name}"}
        self.first_card += 4 * (self.seconds + 40)
        command = ["docker", "run", "--rm", "--memory", "1g", "--memory-swap", "1g", "--network", "host", "--user", f"{os.getuid()}:{os.getgid()}",
                   "-v", f"{ROOT}/k6-tests:/tests:ro,z", "-v", f"{self.work}/k6:/work:ro,z", "-v", f"{self.report}:/report:z"]
        for key, value in environment.items():
            command += ["-e", f"{key}={value}"]
        print(f"== {name}", flush=True)
        return subprocess.run([*command, K6, "run", "--quiet", "/tests/slo-gate.js"]).returncode == 0


def alive(backend):
    """The limits say nothing about a backend that is gone; k6 calls a limit without answers kept."""
    if (code := backend.p.poll()) is not None:
        reason = " (SIGKILL: probably no memory left on this machine)" if code == -signal.SIGKILL else ""
        sys.exit(f"The backend ended with {code}{reason}. This is not a measurement.")


def upload(url, token, jar, mode):
    form = subprocess.run(["curl", "-sS", "-H", f"@{token}", "-F", f"file=@{jar};filename=rogue.jar", "--form-string",
                           f'config={{"mode":"{mode}"}}', f"{url}/api/plugins/install"], capture_output=True, text=True, check=True)
    return json.loads(form.stdout)


def rogues(work, url, admin, token, stop, seen):
    """Installs a hostile plugin, waits until it was stopped, removes it, and does it again."""
    for n in range(10_000):
        if stop.is_set():
            return
        mode = ("memory", "segv")[n % 2]
        try:
            answer = upload(url, token, work / "rogue.jar", mode)
        except (subprocess.CalledProcessError, ValueError) as error:
            answer = {"error": str(error)}
        if not answer.get("success"):
            seen.append(("not installed", answer))
            return
        end = time.time() + 60
        while (state := admin.call("GET", "/api/plugins/rogue/status")[1].get("status")) != "ERROR" and time.time() < end:
            time.sleep(0.2)
        seen.append((mode, state))
        admin.call("DELETE", "/api/plugins/rogue")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--jar", required=True)
    parser.add_argument("--report", required=True)
    args = parser.parse_args()
    report = Path(args.report).resolve()
    report.mkdir(parents=True, exist_ok=True)
    work = Path(tempfile.mkdtemp(prefix="perf-gate-"))
    container, backend, failed = f"perf-gate-pg-{uuid.uuid4().hex[:8]}", None, True
    try:
        tokens, pg_port, port = Tokens(), free_port(), free_port()
        run("docker", "run", "-d", "--rm", "--name", container, "-p", f"127.0.0.1:{pg_port}:5432", "--shm-size", "256m",
            "--memory", "2g", "--memory-swap", "2g",
            "-e", "POSTGRES_USER=modulo", "-e", "POSTGRES_PASSWORD=modulo", "-e", "POSTGRES_DB=modulo", "pgvector/pgvector:pg16")
        # The server that initializes the database listens on its socket only, so ask over TCP.
        while subprocess.run(["docker", "exec", container, "pg_isready", "-h", "127.0.0.1", "-U", "modulo"], capture_output=True).returncode:
            time.sleep(1)
        run("openssl", "genpkey", "-algorithm", "ed25519", "-outform", "DER", "-out", "sign.key", cwd=work)
        run("openssl", "pkey", "-inform", "DER", "-in", "sign.key", "-pubout", "-outform", "DER", "-out", "sign.pub", cwd=work)
        settings = {"modulo": {"security": {"oidc": {"issuer-uri": tokens.issuer, "jwk-set-uri": tokens.issuer + "/certs"},
                                            "rate-limit": {"enabled": False}},  # one account sends everything
                               "approvals": {"signing": {"private-key-file": str(work / "sign.key"), "public-key-file": str(work / "sign.pub")}}}}
        environment = {**os.environ, "SPRING_PROFILES_ACTIVE": "docker", "SERVER_PORT": str(port), "MANAGEMENT_SERVER_PORT": str(free_port()),
                       "SERVER_SERVLET_CONTEXT_PATH": "/",
                       "SPRING_DATASOURCE_URL": f"jdbc:postgresql://127.0.0.1:{pg_port}/modulo", "SPRING_DATASOURCE_USERNAME": "modulo",
                       "SPRING_DATASOURCE_PASSWORD": "modulo", "IPFS_ENABLED": "false", "SPRING_APPLICATION_JSON": json.dumps(settings)}
        backend = Proc("modulo", ["java", "-Xmx1g", "-jar", str(Path(args.jar).resolve())], work, environment, work / "backend.log")
        url = f"http://127.0.0.1:{port}"
        wait_http(f"{url}/api/health", timeout=240)
        owner = Api(url, tokens.mint("owner"))
        owner.call("GET", "/api/notes/1")  # the first request makes the account

        def psql(sql):
            return subprocess.run(["docker", "exec", "-i", container, "psql", "-U", "modulo", "-d", "modulo", "-At", "-v", "ON_ERROR_STOP=1"],
                                  input=sql, capture_output=True, text=True, check=True).stdout.strip()
        account = psql("select id from users")
        started = time.time()
        psql(SEED.format(owner=account, notes=NOTES, subjects=NOTES // 20, cards=CARDS, plugins=PLUGINS, records=RECORDS))
        psql(f"select setval('hibernate_sequence', {NOTES});\nvacuum analyze;")
        (work / "k6").mkdir()
        cards = [line.split("|") for line in psql("select id, artifact_sha256 from inbox_cards order by updated_at desc").splitlines()]
        (work / "k6/cards.json").write_text(json.dumps(cards))
        work.chmod(0o755)
        print(f"{NOTES} notes, {len(cards)} cards and {PLUGINS} plugins with {RECORDS} records each in {time.time() - started:.0f} s", flush=True)

        load = Load(work, report, url, tokens, account)
        failed = not load.run("normal")
        alive(backend)

        classes = work / "rogue"
        classes.mkdir()
        run("javac", "-nowarn", "-cp", str(ROOT / "backend/target/classes"), "-d", str(classes), str(ROOT / "scripts/perf-gate/Rogue.java"))
        (classes / "META-INF/services").mkdir(parents=True)
        (classes / "META-INF/services/com.modulo.plugin.api.Plugin").write_text("Rogue")
        run("jar", "--create", "--file", str(work / "rogue.jar"), "-C", str(classes), ".")
        (work / "token").write_text(f"Authorization: Bearer {tokens.mint('admin', ('admin',))}")
        admin, stop, seen = Api(url, tokens.mint("admin", ("admin",))), threading.Event(), []
        plugins = threading.Thread(target=rogues, args=(work, url, admin, work / "token", stop, seen))
        plugins.start()
        failed = not load.run("hostile-plugins") or failed
        stop.set()
        plugins.join(90)
        alive(backend)
        reaped = [mode for mode, state in seen if state == "ERROR"]
        print(f"hostile plugins stopped: {reaped.count('memory')} for memory, {reaped.count('segv')} after SIGSEGV; anything else: "
              f"{[one for one in seen if one[1] != 'ERROR']}")
        failed = failed or len(reaped) != len(seen) or not {"memory", "segv"} <= set(reaped)
    finally:
        if backend:
            backend.kill(signal.SIGKILL)  # nothing of it is kept, and it may be too busy to stop
        subprocess.run(["docker", "rm", "-f", container], capture_output=True)
        if failed:
            print(f"The backend's log is in {work}", file=sys.stderr)
        else:
            shutil.rmtree(work, ignore_errors=True)
    sys.exit(failed)


if __name__ == "__main__":
    main()
