"""Blueprints that together use every built-in node, and a stand-in for Praxis that runs their drafts."""
import base64
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from blueprint_migrator.migrate import render  # noqa: E402
from blueprint_migrator.workflow import Translation  # noqa: E402

WASM = base64.b64encode((ROOT / "backend/src/test/resources/wasm/titlecase.wasm").read_bytes()).decode()
NOTE = {"note_id": 7, "note_title": "heat pumps in old buildings", "note_text": "Do they work <b>without</b> new \"radiators\"?\nÄ → 1"}


def graph(trigger, *steps, config=None, exec_edges=None, data=()):
    """Steps are (id, type, config). Without exec_edges they follow each other."""
    nodes = [{"id": "t", "type": f"trigger.{trigger}", "nodeVersion": 1, **({"config": config} if config else {})}]
    nodes += [{"id": i, "type": k, "nodeVersion": 1, **({"config": c} if c else {})} for i, k, c in steps]
    ids = [n["id"] for n in nodes]
    flow = exec_edges or [(a, "then", b) for a, b in zip(ids, ids[1:])]
    edges = [{"id": f"x{n}", "kind": "exec", "fromNode": a, "fromPin": p, "toNode": b, "toPin": "in"} for n, (a, p, b) in enumerate(flow)]
    edges += [{"id": f"d{n}", "kind": "data", "fromNode": a, "fromPin": p, "toNode": b, "toPin": q} for n, (a, p, b, q) in enumerate(data)]
    return {"irVersion": 1, "metadata": {"name": "case"}, "nodes": nodes, "edges": edges}


CREATE, TAG = "action.note.create", "action.tag.add"
ASK = ("ask", "action.approval.request", {"approverUserId": "2", "expirySeconds": 3600, "message": "Is it right?"})
APPROVAL = [ASK, ("wait", "logic.approval.wait", None), ("result", "logic.approval.result", None)]
APPROVAL_DATA = [("t", "note", "ask", "context"), ("ask", "request", "wait", "request"), ("wait", "request", "result", "request")]
CODE = ("code", "action.code.execute", {"code": "function (note) { return note.title.toUpperCase() + ' ' + note.content.length; }"})
BOTH_WAYS = {
    "exec_edges": [("t", "then", "ask"), ("ask", "then", "wait"), ("wait", "then", "result"), ("result", "approved", "yes"),
                   ("result", "rejected", "no"), ("result", "expired", "no")],
    "data": [*APPROVAL_DATA, ("t", "note", "yes", "note"), ("code", "output", "no", "title")],
}
VIES = {
    "exec_edges": [("t", "then", "vies"), ("vies", "then", "if"), ("if", "true", "good"), ("if", "false", "bad"), ("good", "then", "after")],
    "data": [("t", "payload", "vies", "vatId"), ("vies", "valid", "if", "condition"), ("vies", "status", "good", "title"),
             ("vies", "checkedAt", "after", "title"), ("vies", "status", "bad", "content")],
}


def approval_both():
    ir = graph("manual", *APPROVAL, ("yes", "action.note.anchor", None), ("no", CREATE, None), **BOTH_WAYS)
    ir["edges"] = [e for e in ir["edges"] if e["fromNode"] != "code"]
    return ir


CASES = [
    # name, class, graph, inputs of the run, what a person decides, what Modulo's services answer
    ("tax-reminder", "DETERMINISTIC_AUTOMATION", graph("schedule", ("tax", "action.tax.deadline.reminder", {"cadence": "quarterly", "dauerfrist": True}),
     config={"cron": "0 0 7 * * MON-FRI", "zone": "Europe/Berlin"}), {}, None, {}),
    ("invoices", "DETERMINISTIC_AUTOMATION", graph("schedule", ("chase", "action.invoice.chase", None), ("note", CREATE, None),
     config={"cron": "0 30 6 1 * ?"}, data=[("chase", "overdueCount", "note", "title"), ("chase", "draftsCreated", "note", "content")]), {}, None, {}),
    ("brief", "DETERMINISTIC_AUTOMATION", graph("schedule", ("brief", "action.noesis.brief", None), ("note", CREATE, None), config={"cron": "0 0 6 * * *"},
     data=[("t", "firedAt", "brief", "since"), ("brief", "title", "note", "title"), ("brief", "markdown", "note", "content")]), {"fired_at": "2026-12-24T05:00:00Z"}, None, {}),
    ("reaudit-and-digest", "DETERMINISTIC_AUTOMATION", graph("webhook", ("re", "action.audit.reaudit", None), ("digest", "action.audit.digest", None),
     ("tag", TAG, None), config={"secret": "s3cret"}, data=[("t", "payload", "re", "payload"), ("t", "payload", "re", "engagement"), ("t", "payload", "digest", "engagement"),
     ("re", "note", "tag", "note"), ("t", "payload", "tag", "tag")]), {"payload": "acme"}, None, {}),
    ("vat-valid", "DETERMINISTIC_AUTOMATION", graph("webhook", ("vies", "action.vies.check", None), ("if", "logic.branch", None), ("good", CREATE, None),
     ("bad", CREATE, None), ("after", CREATE, None), config={"secret": "x"}, **VIES), {"payload": "DE1"}, None, {"vies": "VALID"}),
    ("vat-invalid", "DETERMINISTIC_AUTOMATION", graph("webhook", ("vies", "action.vies.check", None), ("if", "logic.branch", None), ("good", CREATE, None),
     ("bad", CREATE, None), ("after", CREATE, None), config={"secret": "x"}, **VIES), {"payload": "DE1"}, None, {"vies": "INVALID"}),
    ("wait-then-anchor", "DETERMINISTIC_AUTOMATION", graph("manual", ("empty", "logic.notes.filter", None), ("pause", "logic.wait", {"seconds": 30}),
     ("anchor", "action.note.anchor", None), ("note", CREATE, None), data=[("t", "note", "anchor", "note"), ("anchor", "txHash", "note", "content")]), {"note_id": 7}, None, {}),
    ("script", "DETERMINISTIC_AUTOMATION", graph("manual", CODE, ("tag", TAG, None), ("note", CREATE, None),
     data=[("t", "note", "code", "note"), ("t", "note", "tag", "note"), ("code", "output", "tag", "tag"), ("code", "output", "note", "title")]), NOTE, None, {}),
    ("module", "DETERMINISTIC_AUTOMATION", graph("manual", ("wasm", "action.wasm.execute", {"module": WASM, "moduleName": "titlecase.wasm"}), ("note", CREATE, None),
     data=[("t", "note", "wasm", "note"), ("wasm", "output", "note", "title")]), NOTE, None, {}),
    ("approved", "DETERMINISTIC_AUTOMATION", approval_both(), NOTE, "approved", {}),
    ("rejected", "DETERMINISTIC_AUTOMATION", approval_both(), NOTE, "rejected", {}),
    ("linked", "DETERMINISTIC_AUTOMATION", graph("link.created", ("anchor", "action.note.anchor", None), data=[("t", "target", "anchor", "note")]), {"source_id": 7, "target_id": 8}, None, {}),
    ("summary", "AGENT_PLAYBOOK", graph("manual", ("ai", "action.ai.summarize", None), ("note", CREATE, None),
     data=[("t", "note", "ai", "note"), ("ai", "summary", "note", "content")]), NOTE, None, {}),
]
SUMMARY = "They can, if the house is insulated."


def packs():
    for file in ("personal-harness", "security-audit"):
        pack = json.loads((ROOT / f"shared/packs/{file}.v2.json").read_text())
        for resource in pack["resources"]:
            if resource["kind"] == "blueprint":
                yield resource["id"], resource["spec"]["ir"]


def draft(ir):
    trigger = next(n for n in ir["nodes"] if n["type"].startswith("trigger."))
    made = Translation(ir, trigger, None)
    return made, made.workflow("case", "1.0.0", "A case")


def run(workflow, inputs, decision):
    """Runs the nodes as Praxis would, each in a directory of its own, and returns the messages to Modulo."""
    import tomllib
    workflow = tomllib.loads(render(workflow))
    messages, state = [], {}
    with tempfile.TemporaryDirectory() as work:
        for node in workflow["nodes"]:
            place = Path(work) / node["id"]
            place.mkdir()
            needs = [{"node": n, "requirement": "success"} if isinstance(n, str) else n for n in node.get("needs", [])]
            goes = all(n["node"] in state and (n["requirement"] == "terminal" or state[n["node"]]) for n in needs)
            if goes and "when" in node:
                when = node["when"]
                file = Path(work) / when["from"] / when["path"]
                goes = file.exists() and json.loads(file.read_text())[when["field"]] == when["equals"]
            if goes and "approval" in node:
                goes = decision == "approved"
            state[node["id"]] = goes
            if not goes:
                continue
            for item in node.get("receives", []):
                source = Path(work) / item["from"] / item["path"]
                if source.exists():
                    target = place / item.get("as", item["path"])
                    target.parent.mkdir(parents=True, exist_ok=True)
                    target.write_bytes(source.read_bytes())
            if node.get("executor") == "harness":
                (place / "summary.txt").write_text(SUMMARY)
            else:
                given = {name: inputs.get(name, workflow["inputs"][name].get("default")) for name in node.get("inputs", [])}
                program = "python3" if node["argv"][0].endswith("python3") else os.environ.get("NODE", "node")
                subprocess.run([program, *node["argv"][1:]], cwd=place, input=json.dumps(given) if given else "", text=True, check=True, timeout=60)
            for name in node["contract"]["required_outputs"]:
                assert (place / name).exists(), (node["id"], name)
            effect = place / ".praxis/effects/commands.json"
            if effect.exists():
                proposal = json.loads(effect.read_text())
                assert (proposal["kind"], proposal["target"]) == ("message_send", "modulo/commands")
                messages.append(proposal["payload"]["text"])
    return messages


def everything():
    """What the backend compares: the Blueprint, how it starts, and what its draft sent."""
    found = []
    for name, kind, ir, inputs, decision, services in CASES:
        _, workflow = draft(ir)
        found.append({"name": name, "class": kind, "ir": ir, "inputs": inputs, "decision": decision, "services": services, "messages": run(workflow, inputs, decision)})
    for name, ir in packs():
        _, workflow = draft(ir)
        found.append({"name": name, "class": "DETERMINISTIC_AUTOMATION", "ir": ir, "inputs": NOTE, "decision": "approved", "services": {}, "messages": run(workflow, NOTE, "approved")})
    return found
