"""Phase 3 exit gate (KrasForge/praxis-harness#9), against real processes.

Starts PostgreSQL, a real ``praxis.host`` with a remote worker (mutual TLS), and the packaged
Modulo backend; signs users in with tokens from a local JWK set. A STOMP client behaves like the
Web/Electron/Android clients (subscribe to /user/queue/praxis, replay GET /api/praxis/stream after
every connect, hand each outbox id on once). It then:

1. submits a Praxis task through Modulo that runs on the remote worker and stages a message_send;
2. kills the Modulo backend with SIGKILL while the task's events are streaming, restarts it;
3. checks that the client received exactly the events Praxis journaled: none lost, none twice;
4. approves the staged effect through Modulo's inbox API: Modulo signs the decision, Praxis
   verifies it and delivers the message once; a retried decision delivers nothing more.

Usage: scripts/phase3-gate/run.sh [praxis checkout]  (CI: .github/workflows/phase3-gate.yml)

Pass criteria: the task is still running at the kill; Praxis' journal, the outbox and the events the
client handed on are the same cursors with none twice; events arrive live over STOMP (not only by
replay); the approved message is delivered exactly once, also when the decision is retried; another
user sees nothing and gets 404.
"""

import argparse
import asyncio
import base64
import hashlib
import http.server
import json
import os
import secrets
import shutil
import signal
import socket
import ssl
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
import uuid
from pathlib import Path

import websockets
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

ISSUER_PATH = "/gate"


def free_port() -> int:
    with socket.socket() as s:
        s.bind(("127.0.0.1", 0))
        return s.getsockname()[1]


def run(*cmd, cwd=None, env=None, check=True, capture=False):
    result = subprocess.run(cmd, cwd=cwd, env=env, check=check, text=True,
                            stdout=subprocess.PIPE if capture else subprocess.DEVNULL,
                            stderr=subprocess.PIPE if capture else subprocess.DEVNULL)
    return result.stdout if capture else ""


def b64url(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode()


class Tokens:
    """An RS256 issuer serving its JWK set over loopback HTTP."""

    def __init__(self):
        self.key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        numbers = self.key.public_key().public_numbers()
        self.jwk = {"kty": "RSA", "kid": "gate", "alg": "RS256", "use": "sig",
                    "n": b64url(numbers.n.to_bytes((numbers.n.bit_length() + 7) // 8, "big")),
                    "e": b64url(numbers.e.to_bytes(3, "big"))}
        self.port = free_port()
        jwks = json.dumps({"keys": [self.jwk]}).encode()

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def do_GET(self):
                self.send_response(200)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(jwks)))
                self.end_headers()
                self.wfile.write(jwks)
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()

    @property
    def issuer(self) -> str:
        return f"http://127.0.0.1:{self.port}{ISSUER_PATH}"

    def mint(self, subject: str, groups=("user",)) -> str:
        now = int(time.time())
        header = b64url(json.dumps({"alg": "RS256", "typ": "JWT", "kid": "gate"}).encode())
        claims = b64url(json.dumps({"iss": self.issuer, "sub": subject, "iat": now, "exp": now + 3600,
                                    "preferred_username": subject, "email": f"{subject}@gate.test",
                                    "email_verified": True, "aud": "modulo-api", "groups": list(groups)}).encode())
        signature = self.key.sign(f"{header}.{claims}".encode(), padding.PKCS1v15(), hashes.SHA256())
        return f"{header}.{claims}.{b64url(signature)}"


class Hook:
    """The message_send receiver: deduplicates by idempotency key and counts deliveries."""

    def __init__(self):
        self.sent: dict[str, int] = {}
        self.port = free_port()
        sent = self.sent

        class Handler(http.server.BaseHTTPRequestHandler):
            def log_message(self, *args):
                pass

            def reply(self, status, body):
                raw = json.dumps(body).encode()
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Content-Length", str(len(raw)))
                self.end_headers()
                self.wfile.write(raw)

            def do_POST(self):
                body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
                sent[body["idempotency_key"]] = sent.get(body["idempotency_key"], 0) + 1
                self.reply(200, {"id": body["idempotency_key"]})

            def do_GET(self):
                key = self.path.rsplit("/", 1)[-1]
                self.reply(200, {"delivered": True, "id": key}) if key in sent else self.reply(404, {})
        self.server = http.server.ThreadingHTTPServer(("127.0.0.1", self.port), Handler)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()


def pki(work: Path):
    def cert(name, cn, ext=None):
        run("openssl", "req", "-newkey", "rsa:2048", "-nodes", "-keyout", f"{name}.key", "-out", f"{name}.csr",
            "-subj", f"/CN={cn}", cwd=work)
        run("openssl", "x509", "-req", "-in", f"{name}.csr", "-CA", "ca.pem", "-CAkey", "ca.key", "-CAcreateserial",
            "-out", f"{name}.pem", "-days", "2", *(["-extfile", ext] if ext else []), cwd=work)
    run("openssl", "req", "-x509", "-newkey", "rsa:2048", "-nodes", "-keyout", "ca.key", "-out", "ca.pem", "-days", "2",
        "-subj", "/CN=phase3 gate CA", "-addext", "basicConstraints=critical,CA:TRUE",
        "-addext", "keyUsage=critical,keyCertSign,cRLSign", cwd=work)
    (work / "server.ext").write_text("subjectAltName=DNS:localhost,IP:127.0.0.1\n"
                                     "authorityKeyIdentifier=keyid,issuer\nbasicConstraints=CA:FALSE\n")
    cert("server", "localhost", "server.ext")
    cert("modulo", "modulo")
    cert("worker", "praxis-worker")
    run("openssl", "genpkey", "-algorithm", "ed25519", "-outform", "DER", "-out", "sign.key.der", cwd=work)
    run("openssl", "pkey", "-inform", "DER", "-in", "sign.key.der", "-pubout", "-outform", "DER", "-out", "sign.pub.der",
        cwd=work)
    for key in work.glob("*.key"):
        key.chmod(0o600)


class Proc:
    def __init__(self, name, cmd, cwd, env, log):
        self.name = name
        self.log = open(log, "a")
        self.p = subprocess.Popen(cmd, cwd=cwd, env=env, stdout=self.log, stderr=subprocess.STDOUT,
                                  start_new_session=True)

    def kill(self, sig=signal.SIGTERM):
        if self.p.poll() is None:
            os.killpg(self.p.pid, sig)
            self.p.wait(30)


def wait_http(url, ok=(200, 401, 403, 404), context=None, timeout=120):
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(url, timeout=3, context=context) as r:
                if r.status in ok:
                    return
        except urllib.error.HTTPError as e:
            if e.code in ok:
                return
        except Exception:
            pass
        time.sleep(1)
    raise SystemExit(f"timeout waiting for {url}")


class Api:
    def __init__(self, base, token):
        self.base = base
        self.token = token

    def call(self, method, path, body=None, headers=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(self.base + path, data=data, method=method, headers={
            "Authorization": f"Bearer {self.token}", "Accept": "application/json",
            **({"Content-Type": "application/json"} if data else {}), **(headers or {})})
        try:
            with urllib.request.urlopen(request, timeout=60) as r:
                return r.status, json.loads(r.read() or b"null")
        except urllib.error.HTTPError as e:
            return e.code, json.loads(e.read() or b"null")


class Client:
    """A Modulo client: STOMP /user/queue/praxis plus replay after every connect (PraxisEventFeed)."""

    def __init__(self, ws_url, api):
        self.ws_url = ws_url
        self.api = api
        self.seen: dict[int, dict] = {}
        self.raw_deliveries = 0
        self.stomp_frames: dict[int, int] = {}
        self.closes: list[str] = []
        self.replay_cursor = 0
        self.connects = 0
        self.stopped = False

    def accept(self, event):
        self.raw_deliveries += 1
        if event["id"] not in self.seen:
            self.seen[event["id"]] = event

    async def run(self):
        while not self.stopped:
            try:
                async with websockets.connect(self.ws_url, origin="https://localhost", open_timeout=5) as ws:
                    await ws.send(f"CONNECT\naccept-version:1.2\nheart-beat:0,0\nAuthorization:Bearer {self.api.token}\n\n\x00")
                    frame = await asyncio.wait_for(ws.recv(), 10)
                    if not str(frame).startswith("CONNECTED"):
                        raise ConnectionError(str(frame)[:200])
                    await ws.send("SUBSCRIBE\nid:praxis\ndestination:/user/queue/praxis\n\n\x00")
                    self.connects += 1
                    await asyncio.to_thread(self.replay)
                    async for message in ws:
                        text = str(message)
                        if text.startswith("MESSAGE"):
                            event = json.loads(text.split("\n\n", 1)[1].rstrip("\x00"))
                            self.stomp_frames[event["id"]] = self.stomp_frames.get(event["id"], 0) + 1
                            self.accept(event)
                        elif text.startswith("ERROR"):
                            raise ConnectionError(text[:200])
                    self.closes.append(f"closed {ws.close_code} {ws.close_reason}")
            except Exception as exc:
                self.closes.append(repr(exc)[:160])
                await asyncio.sleep(1)

    def replay(self):
        after, best = self.replay_cursor, self.replay_cursor
        while True:
            status, page = self.api.call("GET", f"/api/praxis/stream?after={after}")
            if status != 200:
                raise ConnectionError(f"replay {status}")
            for event in page["events"]:
                self.accept(event)
            best = max(best, page["next"])
            if page["complete"] or not page["events"]:
                break
            after = page["events"][-1]["id"]
        self.replay_cursor = best


def psql(container, sql):
    return run("docker", "exec", container, "psql", "-U", "modulo", "-d", "modulo", "-At", "-c", sql, capture=True).strip()


async def gate(args):
    work = Path(tempfile.mkdtemp(prefix="phase3-gate-"))
    praxis = Path(args.praxis).resolve()
    jar = Path(args.jar).resolve()
    report = {"work": str(work)}
    procs: list[Proc] = []
    container = f"phase3-gate-pg-{uuid.uuid4().hex[:8]}"
    try:
        pki(work)
        tokens, hook = Tokens(), Hook()
        host_port, worker_port, backend_port, pg_port = free_port(), free_port(), free_port(), free_port()
        out = subprocess.run(["uv", "run", "-q", "--with", "uvicorn", "python", "-m", "praxis.host", "token", "--client",
                              "modulo"], cwd=praxis, capture_output=True, text=True, check=True)
        token = next(w for w in out.stderr.split() if w.startswith("praxis_"))
        (work / "token").write_text(token)
        (work / "token").chmod(0o600)
        digest = next(line.split('"')[1] for line in out.stdout.splitlines() if line.startswith("token_sha256"))
        registration, dispatch = secrets.token_hex(32), secrets.token_hex(32)
        sign_pub = base64.b64encode((work / "sign.pub.der").read_bytes()).decode()
        (work / "host.toml").write_text(f'''data_dir = "{work}/host-data"
executors = ["local"]
[server]
host = "127.0.0.1"
port = {host_port}
tls_certfile = "{work}/server.pem"
tls_keyfile = "{work}/server.key"
tls_client_ca = "{work}/ca.pem"
[[clients]]
id = "modulo"
token_sha256 = "{digest}"
roles = ["submit", "read", "control", "approve", "publish"]
delegate = true
[[decision_signers]]
id = "modulo-gate"
client = "modulo"
public_key = "{sign_pub}"
[[effect_policy]]
kind = "message_send"
target = "ops"
policy = "human"
approvers = ["modulo/*"]
[[effects]]
kind = "message_send"
adapter = "webhook"
base_url = "http://127.0.0.1:{hook.port}"
[remote]
executors = ["remote"]
dispatch_token_env = "PRAXIS_DISPATCH_TOKEN"
heartbeat_ttl_seconds = 10
[[remote.workers]]
id = "worker-1"
url = "http://127.0.0.1:{worker_port}"
token_sha256 = "{hashlib.sha256(registration.encode()).hexdigest()}"
''')
        (work / "worker.toml").write_text(f'''worker_id = "worker-1"
data_dir = "{work}/worker-data"
registry_url = "https://127.0.0.1:{host_port}"
registration_token_env = "PRAXIS_WORKER_TOKEN"
dispatch_token_sha256 = "{hashlib.sha256(dispatch.encode()).hexdigest()}"
executors = {{ remote = "local" }}
capacity = 2
heartbeat_seconds = 1
registry_ca_file = "{work}/ca.pem"
registry_client_certfile = "{work}/worker.pem"
registry_client_keyfile = "{work}/worker.key"
[server]
host = "127.0.0.1"
port = {worker_port}
''')
        env = {**os.environ, "PRAXIS_DISPATCH_TOKEN": dispatch, "PRAXIS_WORKER_TOKEN": registration}
        procs.append(Proc("praxis-host", ["uv", "run", "-q", "--with", "uvicorn", "python", "-m", "praxis.host", "serve",
                                          "--config", str(work / "host.toml")], praxis, env, work / "host.log"))
        tls = ssl.create_default_context(cafile=str(work / "ca.pem"))
        tls.load_cert_chain(str(work / "modulo.pem"), str(work / "modulo.key"))
        wait_http(f"https://127.0.0.1:{host_port}/v1/health", context=tls)
        procs.append(Proc("praxis-worker", ["uv", "run", "-q", "--with", "uvicorn", "python", "-m", "praxis.host", "worker",
                                            "--config", str(work / "worker.toml")], praxis, env, work / "worker.log"))
        wait_http(f"http://127.0.0.1:{worker_port}/v1/worker", ok=(403, 405, 409, 422))

        run("docker", "run", "-d", "--rm", "--name", container, "-p", f"127.0.0.1:{pg_port}:5432",
            "-e", "POSTGRES_USER=modulo", "-e", "POSTGRES_PASSWORD=modulo", "-e", "POSTGRES_DB=modulo",
            "pgvector/pgvector:pg16")
        for _ in range(60):
            if subprocess.run(["docker", "exec", container, "pg_isready", "-U", "modulo"], capture_output=True).returncode == 0:
                break
            time.sleep(1)
        settings = {"modulo": {"praxis": {"enabled": True, "base-url": f"https://127.0.0.1:{host_port}",
                                          "ca-file": str(work / "ca.pem"), "client-cert-file": str(work / "modulo.pem"),
                                          "client-key-file": str(work / "modulo.key"), "token-file": str(work / "token"),
                                          "executor-features": {"remote": ["cancel"], "local": ["cancel"]}},
                               "approvals": {"signing": {"private-key-file": str(work / "sign.key.der"),
                                                         "public-key-file": str(work / "sign.pub.der"), "required": True}},
                               "security": {"oidc": {"issuer-uri": tokens.issuer,
                                                     "jwk-set-uri": tokens.issuer + "/certs"}}}}
        backend_env = {**os.environ, "SPRING_PROFILES_ACTIVE": "docker", "SERVER_PORT": str(backend_port), "SERVER_SERVLET_CONTEXT_PATH": "/",
                       "SPRING_DATASOURCE_URL": f"jdbc:postgresql://127.0.0.1:{pg_port}/modulo",
                       "SPRING_DATASOURCE_USERNAME": "modulo", "SPRING_DATASOURCE_PASSWORD": "modulo",
                       "IPFS_ENABLED": "false", "SPRING_APPLICATION_JSON": json.dumps(settings)}

        def start_backend():
            backend = Proc("modulo", ["java", "-jar", str(jar)], work, backend_env, work / "backend.log")
            wait_http(f"http://127.0.0.1:{backend_port}/api/praxis/status", ok=(200, 401, 403), timeout=240)
            return backend
        backend = start_backend()
        procs.append(backend)

        api = Api(f"http://127.0.0.1:{backend_port}", tokens.mint("alice"))
        status, praxis_status = api.call("GET", "/api/praxis/status")
        assert status == 200 and praxis_status.get("configured", True), praxis_status
        client = Client(f"ws://127.0.0.1:{backend_port}/ws/websocket", api)
        listener = asyncio.create_task(client.run())
        while client.connects == 0:
            await asyncio.sleep(0.2)

        proposal = json.dumps({"schema": "praxis.effect-proposal", "schema_version": 1, "kind": "message_send",
                               "target": "ops", "payload": {"text": "Phase 3 gate: release is out"}})
        script = ("import time\nfrom pathlib import Path\n"
                  "for step in range(8):\n    print('step', step, flush=True)\n    time.sleep(1)\n"
                  "Path('.praxis/effects').mkdir(parents=True)\n"
                  f"Path('.praxis/effects/1.json').write_text({proposal!r})\nPath('output').write_text('done')\n")
        status, receipt = api.call("POST", "/api/praxis/processes", {
            "objective": "Phase 3 gate run", "executor": "remote", "requiredOutputs": ["output"],
            "inputs": {"argv": [shutil.which("python3", path="/usr/bin:/bin") or "/usr/bin/python3", "-c", script]}}, headers={"Idempotency-Key": f"gate-{uuid.uuid4()}"})
        assert status == 200, (status, receipt)
        process_id = receipt["process_id"]
        report["process_id"] = process_id

        # Kill mid-stream: once events are flowing and the task is still running.
        deadline = time.time() + 60
        while not any(e["processId"] == process_id for e in client.seen.values()):
            assert time.time() < deadline, "no event reached the client"
            await asyncio.sleep(0.2)
        status, view = api.call("GET", f"/api/praxis/processes/{process_id}")
        report["state_at_kill"] = view.get("state")
        assert view.get("state") in ("pending", "running"), ("the task was no longer running at the kill", view)
        report["events_before_kill"] = sum(1 for e in client.seen.values() if e["processId"] == process_id)
        backend.kill(signal.SIGKILL)
        report["killed_at"] = time.time()
        procs.remove(backend)
        backend = start_backend()
        procs.append(backend)
        report["restarted_after_seconds"] = round(time.time() - report["killed_at"], 1)

        # The bridge resumes after its lease expires; wait until it has followed the task to the end.
        deadline = time.time() + 240
        while psql(container, f"SELECT state FROM praxis_stream_cursors WHERE process_id='{process_id}'") != "finished":
            assert time.time() < deadline, "the bridge did not finish the task"
            await asyncio.sleep(1)
        outbox = [int(x) for x in psql(container, f"SELECT id FROM praxis_stream_events WHERE process_id='{process_id}' "
                                                  "ORDER BY id").split()]
        cursors = [int(x) for x in psql(container, f"SELECT cursor FROM praxis_stream_events WHERE process_id='{process_id}' "
                                                   "ORDER BY cursor").split()]
        deadline = time.time() + 60
        while not set(outbox) <= set(client.seen):
            assert time.time() < deadline, f"client is missing {sorted(set(outbox) - set(client.seen))}"
            await asyncio.sleep(0.5)

        # What Praxis itself journaled for the task, read directly with Modulo's credentials.
        user_id = psql(container, "SELECT id FROM users WHERE username='alice'")
        request = urllib.request.Request(f"https://127.0.0.1:{host_port}/v1/processes/{process_id}/events?after=0",
                                         headers={"Authorization": f"Bearer {token}",
                                                  "X-Praxis-On-Behalf-Of": f"user-{user_id}"})
        praxis_cursors = []
        with urllib.request.urlopen(request, context=tls, timeout=30) as r:
            for line in r.read().decode().splitlines():
                if line.startswith("id: "):
                    praxis_cursors.append(int(line[4:]))
        received = sorted(e["cursor"] for e in client.seen.values() if e["processId"] == process_id)
        report.update(praxis_events=len(praxis_cursors), outbox_events=len(outbox), client_events=len(received),
                      client_raw_deliveries=client.raw_deliveries, client_connects=client.connects,
                      stomp_frames=sum(client.stomp_frames.values()),
                      stomp_duplicates=sum(n - 1 for n in client.stomp_frames.values()),
                      disconnects=client.closes[-6:])
        assert cursors == praxis_cursors, ("outbox != praxis journal", cursors, praxis_cursors)
        assert received == praxis_cursors, ("client != praxis journal", received, praxis_cursors)
        assert len(received) == len(set(received)), "a cursor reached the client twice"
        # Live delivery must work, not only the replay after a reconnect.
        assert sum(client.stomp_frames.values()) > 0, ("no event arrived over STOMP", client.closes[-3:])

        # Signed approval of the staged effect through the inbox API the clients use.
        deadline = time.time() + 60
        item = None
        while item is None:
            status, inbox = api.call("GET", "/api/praxis/approvals")
            item = next((a for a in inbox.get("approvals", []) if a["processId"] == process_id), None)
            assert item is not None or time.time() < deadline, inbox
            await asyncio.sleep(1)
        assert item["signed"] is True and "Phase 3 gate" in item["payloadPreview"], item
        decision = {"effectId": item["effectId"], "version": item["version"], "attemptId": item["attemptId"],
                    "approved": True, "reason": "Gate: wording checked"}
        status, accepted = api.call("POST", f"/api/praxis/processes/{process_id}/approvals", decision)
        assert status == 200 and accepted["effect"]["status"] == "applied", (status, accepted)
        key = accepted["effect"]["idempotency_key"]
        status, again = api.call("POST", f"/api/praxis/processes/{process_id}/approvals", decision)
        assert status == 200 and again["effect"]["status"] == "applied", (status, again)
        assert hook.sent == {key: 1}, hook.sent
        status, evidence = api.call("GET", f"/api/praxis/processes/{process_id}/decisions")
        record = evidence["decisions"][0]
        assert record["status"] == "accepted" and record["envelope"]["signatureState"] == "SERVER_SIGNED", record
        report.update(approval="applied once", deliveries=hook.sent[key], signature=record["envelope"]["keyId"][:16])

        # Another user sees nothing of it.
        other = Api(api.base, tokens.mint("mallory"))
        status, theirs = other.call("GET", "/api/praxis/approvals")
        assert not [a for a in theirs.get("approvals", []) if a["processId"] == process_id], theirs
        status, denied = other.call("POST", f"/api/praxis/processes/{process_id}/approvals", decision)
        assert status == 404, (status, denied)
        report["other_user"] = "404"

        client.stopped = True
        listener.cancel()
        report["result"] = "PASS"
        print(json.dumps(report, indent=2))
        return 0
    except BaseException as exc:
        report["result"] = f"FAIL: {exc!r}"
        print(json.dumps(report, indent=2, default=str))
        for name in ("backend.log", "host.log", "worker.log"):
            path = work / name
            if path.exists():
                print(f"--- {name}", *path.read_text().splitlines()[-25:], sep="\n")
        return 1
    finally:
        for proc in reversed(procs):
            proc.kill()
        subprocess.run(["docker", "rm", "-f", container], capture_output=True)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--praxis", required=True)
    parser.add_argument("--jar", required=True)
    sys.exit(asyncio.run(gate(parser.parse_args())))


if __name__ == "__main__":
    main()
