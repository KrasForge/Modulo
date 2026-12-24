"""Classifies every Blueprint and pack, writes the drafts and a report, and has them checked by their own lints."""
from __future__ import annotations

from dataclasses import asdict, dataclass, field
import hashlib
import json
from pathlib import Path
import re
import shlex
import subprocess
from typing import Any

from . import toml
from .workflow import MOST_BYTES, TRIGGERS, Finding, Translation

KIT, AUTOMATION, PLAYBOOK = "STATIC_KIT", "DETERMINISTIC_AUTOMATION", "AGENT_PLAYBOOK"
#: Read-only by the server as well, whatever this file says. One JSON document comes back.
QUERY = """select coalesce(json_agg(b order by b.id), '[]') from (
  select r.id, r.owner_id, coalesce(r.blueprint_name, r.name) as name, r.description, r.version, r.status, r.config as ir,
    (select coalesce(json_agg(p.permission), '[]') from plugin_permissions p where p.plugin_id = r.id and p.granted) as granted
  from plugin_registry r where r.runtime = 'BLUEPRINT' and r.owner_id is not null) b"""


@dataclass
class Result:
    source: str
    title: str
    kind: str
    active: bool = True
    files: list[str] = field(default_factory=list)
    findings: list[Finding] = field(default_factory=list)

    @property
    def translated(self) -> bool:
        return not any(f.level == "error" for f in self.findings)


def from_database(url: str) -> list[dict[str, Any]]:
    done = subprocess.run(
        ["psql", "--no-psqlrc", "--tuples-only", "--no-align", "--set=ON_ERROR_STOP=1", "--command", QUERY],
        env={**_environment(), "PGOPTIONS": "-c default_transaction_read_only=on", "PGDATABASE": url},
        capture_output=True, text=True, check=False,
    )
    if done.returncode:
        raise SystemExit(f"The Blueprints could not be read: {done.stderr.strip()}")
    return json.loads(done.stdout)


def _environment() -> dict[str, str]:
    import os
    return dict(os.environ)


def slug(text: str, separator: str = "-") -> str:
    made = re.sub(r"[^a-z0-9]+", separator, text.lower()).strip(separator)[:40].strip(separator)
    return made if made and made[0].isalpha() else f"blueprint{separator}{made or 'draft'}"


def plain(text: Any, most: int, fallback: str) -> str:
    """Text without the characters that a kit refuses."""
    made = re.sub(r"\s+", " ", re.sub(r"[\x00-\x1f\x7f<>`{}$\\]", " ", str(text or ""))).strip()[:most].strip()
    return made or fallback


class Migration:
    def __init__(self, out: Path):
        self.out = out
        self.results: list[Result] = []
        self.names: set[str] = set()

    def _name(self, wanted: str, separator: str = "-") -> str:
        made, number = slug(wanted, separator), 1
        while (made if number == 1 else f"{made}{separator}{number}") in self.names:
            number += 1
        made = made if number == 1 else f"{made}{separator}{number}"
        self.names.add(made)
        return made

    def _write(self, result: Result, path: str, text: str) -> None:
        target = self.out / path
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(text, encoding="utf-8")
        result.files.append(path)

    def blueprint(self, source: str, title: str, ir: dict[str, Any], granted: set[str] | None = None, version: str = "1", active: bool = True) -> Result:
        result = Result(source, title, AUTOMATION, active)
        self.results.append(result)
        nodes = ir.get("nodes") or []
        triggers = [n for n in nodes if str(n.get("type", "")).startswith("trigger.")]
        manual_only = (ir.get("metadata") or {}).get("autonomyLevel") == "MANUAL"
        if not triggers:
            result.kind = KIT
            result.findings.append(Finding("info", "NEVER_RUNS", "", "has no trigger, so it never did anything and there is nothing to migrate"))
            return result
        reached: set[str] = set()
        description = plain((ir.get("metadata") or {}).get("description"), 1000, f"Migrated from the Blueprint {title}.")
        for trigger in triggers:
            if trigger["type"] not in TRIGGERS:
                result.findings.append(Finding("error", "UNKNOWN_TRIGGER", trigger["id"], f"{trigger['type']} comes from a plugin and has no translation"))
                continue
            made = Translation({"nodes": nodes, "edges": ir.get("edges") or []}, trigger, granted)
            name = self._name(title if len(triggers) == 1 else f"{title} {trigger['id']}")
            workflow = made.workflow(name, semver(version), description)
            start = None
            if workflow is None:
                made.findings.append(Finding("info", "DOES_NOTHING", trigger["id"], "no step with an effect follows this trigger"))
            else:
                if manual_only and trigger["type"] != "trigger.manual":
                    made.findings.append(Finding("info", "MANUAL_ONLY", trigger["id"], "the Blueprint may only be started by hand, so the draft has no trigger"))
                else:
                    start = made.start(workflow, name)
                text = render(workflow)
                if len(text.encode()) > MOST_BYTES:
                    made.findings.append(Finding("error", "TOO_BIG", trigger["id"], "the workflow is larger than the 512 KiB that Praxis takes"))
                self._write(result, f"workflows/{name}/workflow.toml", text)
                if start:
                    self._write(result, f"workflows/{name}/trigger.json", json.dumps(start, indent=2) + "\n")
            for playbook, body in made.playbooks.items():
                self._playbook(result, playbook, body)
            if made.agent:
                result.kind = PLAYBOOK
            reached |= made.seen | {trigger["id"]}
            result.findings += [f for f in made.findings if f not in result.findings]
        for node in nodes:
            if node["id"] not in reached:
                result.findings.append(Finding("info", "NOT_CONNECTED", node["id"], "no trigger leads here, so it never ran"))
        return result

    def _playbook(self, result: Result, name: str, body: dict[str, Any]) -> None:
        text = body["text"]
        self._write(result, f"playbooks/playbooks/{name}.md", text)
        self._write(result, f"playbooks/{name}.toml", toml.table({
            "playbook_api": "v1", "name": name, "version": "1", "task_class": name, "description": body["description"],
            "scopes": [], "tools": ["workspace_fs", "stage_effect"] if name == "blueprint-triage" else ["workspace_fs"],
        }) + "\n[playbook]\n" + toml.table({"path": f"playbooks/{name}.md", "sha256": hashlib.sha256(text.encode()).hexdigest()})
            + "\n[limits]\n" + toml.table({"input_tokens": 200000, "wall_seconds": 300})
            + "\n[inputs.note_text]\n" + toml.table({"type": "string", "description": "The text of the note", "max_length": 65536})
            + "\n[inputs.note_title]\n" + toml.table({"type": "string", "description": "The title of the note", "required": False, "default": "", "max_length": 1000}))

    def pack(self, path: Path) -> None:
        pack = json.loads(path.read_text(encoding="utf-8"))
        resources = pack.get("resources") or []
        for resource in resources:
            if resource["kind"] == "blueprint":
                self.blueprint(f"pack {pack['id']}/{resource['id']}", resource["title"], resource["spec"]["ir"], set(resource.get("capabilities") or []), pack["version"])
        static = [r for r in resources if r["kind"] != "blueprint"]
        if static:
            self._kit(pack, static)

    def _kit(self, pack: dict[str, Any], resources: list[dict[str, Any]]) -> None:
        result = Result(f"pack {pack['id']}", pack["name"], KIT)
        self.results.append(result)
        schemas, plugins = [], []
        for resource in resources:
            spec = resource.get("spec") or {}
            if resource["kind"] == "propertySchema":
                fields = []
                for given in spec.get("fields", []):
                    kind = {"relation": "noteReference"}.get(given["type"], given["type"])
                    fields.append({"key": slug(given["id"]), "title": plain(given["title"], 100, given["id"]), "type": kind,
                                   **({"options": [plain(o, 100, "-") for o in given["options"]]} if given.get("options") else {})})
                schemas.append({"name": slug(resource["id"]), "title": plain(resource["title"], 100, resource["id"]), "fields": fields})
            elif resource["kind"] == "workspaceMode":
                plugins += [p for p in spec.get("builtinPlugins", []) if p not in plugins]
            else:
                result.findings.append(Finding("info", "STAYS_IN_PACK", resource["id"], f"a kit has no place for {resource['kind']}; the pack still brings it"))
        plugins = plugins or ["notes-editor"]
        name = self._name(pack["name"], "_")
        head = {"kit_api": "v1", "name": name, "version": pack["version"], "title": plain(pack["name"], 100, name),
                "description": plain(pack.get("description"), 500, f"Migrated from the pack {plain(pack['name'], 100, name)}."),
                "workspace_kind": "engineering", "default_view": plugins[0], "plugins": plugins, "areas": [], "missions": [],
                "inbox_queue": "triage", "folders": []}
        text = toml.table(head)
        if not schemas:
            text += "note_schemas = []\n"
        for schema in schemas:
            text += "\n[[note_schemas]]\n" + toml.table({"name": schema["name"], "title": schema["title"]})
            text += "fields = [\n" + "".join(f"  {toml.value(f)},\n" for f in schema["fields"]) + "]\n"
        self._write(result, f"kits/{name}.toml", text)
        result.findings.append(Finding("open", "KIT_DETAILS", "", "choose folders, areas and missions; a pack has none of them"))

    # -- the lints of the services themselves (META-101)

    def lint(self, praxis: str | None, techne: str | None) -> dict[str, str]:
        done = {}
        for name, command, files in (("praxis", praxis, "workflow.toml"), ("techne", techne, "playbooks/")):
            drafts = [f for r in self.results for f in r.files if (f.endswith(files) if name == "praxis" else re.fullmatch(r"playbooks/[^/]+\.toml", f))]
            if not drafts:
                done[name] = "no drafts"
                continue
            if not command:
                done[name] = "not run: no command given"
                continue
            for draft in dict.fromkeys(drafts):
                verb = ["workflow", "lint"] if name == "praxis" else ["playbook", "lint"]
                ran = subprocess.run([*shlex.split(command), *verb, str((self.out / draft).resolve())], capture_output=True, text=True, check=False)
                if ran.returncode:
                    for result in self.results:
                        if draft in result.files:
                            result.findings.append(Finding("error", "LINT", draft, (ran.stdout + ran.stderr).strip()[-500:]))
            done[name] = f"{len(set(drafts))} checked"
        return done

    def report(self, lints: dict[str, str]) -> None:
        self.out.mkdir(parents=True, exist_ok=True)
        whole = {"format": "modulo.blueprint-migration.v1", "lint": lints, "blueprints": [
            {**asdict(r), "translated": r.translated} for r in self.results]}
        (self.out / "report.json").write_text(json.dumps(whole, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        lines = ["# Migration of the Blueprints", "", "Drafts for review. Nothing was installed and nothing was changed in the database.", "",
                 "| Source | Title | Class | Translated |", "| --- | --- | --- | --- |"]
        lines += [f"| {_cell(r.source)}{'' if r.active else ' (inactive)'} | {_cell(r.title)} | `{r.kind}` | {'yes' if r.translated else '**no**'} |" for r in self.results]
        lines += ["", *(f"- Lint of {name}: {said}" for name, said in lints.items())]
        for result in self.results:
            lines += ["", f"## {_cell(result.title)}", "", f"Source: {_cell(result.source)}"]
            lines += [f"- `{file}`" for file in result.files]
            lines += [f"- **{f.level}** `{f.code}`{f' {_cell(f.node)}' if f.node else ''}: {_cell(f.text)}" for f in result.findings]
        (self.out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")


def _cell(text: str) -> str:
    return re.sub(r"\s+", " ", re.sub(r"([|<>`*_\[\]])", r"\\\1", text)) if text else ""


def semver(version: str) -> str:
    numbers = (re.findall(r"\d{1,5}", str(version)) + ["0", "0"])[:3]
    made = ".".join(str(int(n)) for n in (numbers if len(numbers) == 3 else numbers + ["0"] * (3 - len(numbers))))
    return made if made != "0.0.0" else "1.0.0"


def render(workflow: dict[str, Any]) -> str:
    text = "# Draft made from a Blueprint. Read it before you install it.\n"
    text += toml.table({k: workflow[k] for k in ("workflow_api", "name", "version", "description")})
    for name, spec in workflow["inputs"].items():
        text += f"\n[inputs.{name}]\n" + toml.table(spec)
    for node in workflow["nodes"]:
        text += "\n[[nodes]]\n" + toml.table(node)
    return text
