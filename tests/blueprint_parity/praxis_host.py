"""The drafts in a real Praxis host with its sandbox: what arrives at Modulo is what the parity test compared.

Run with the environment of Praxis: uv run --project <praxis> python tests/blueprint_parity/praxis_host.py <praxis>
"""
import asyncio
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path
import sys
import tempfile
import threading
import time

sys.path[:0] = [str(Path(__file__).parent), str(Path(sys.argv[1]).resolve() / "tests")]
from cases import ROOT, draft, render  # noqa: E402
from praxis.host.app import build_host  # noqa: E402
from test_host_effects import MODULO, REVIEW, call, host_config  # noqa: E402

received = []


class Receiver(BaseHTTPRequestHandler):
    def do_POST(self):
        received.append(json.loads(self.rfile.read(int(self.headers["Content-Length"]))))
        body = b'{"id": "1", "delivered": true}'
        self.send_response(200)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def log_message(self, *_):
        pass


async def run(case, port):
    received.clear()
    _, workflow = draft(case["ir"])
    for node in workflow["nodes"]:  # the reviewer is an account of the test host
        if "approval" in node:
            node["approval"]["approvers"] = ["review/bob"]
    with tempfile.TemporaryDirectory() as work:
        host = build_host(host_config(Path(work), [{"kind": "message_send", "target": "modulo/commands", "policy": "human", "approvers": ["review/bob"]}],
                                      effects=[{"kind": "message_send", "adapter": "webhook", "base_url": f"http://127.0.0.1:{port}"}]))
        ahead = [0.0]
        host.control.graphs.clock = lambda: time.time() + ahead[0]
        status, found = await call(host.app, "POST", "/v1/workflows", MODULO, {"source": render(workflow)}, user="alice")
        assert status == 201, found
        given = {k: v for k, v in case["inputs"].items() if k in workflow["inputs"]}
        status, body = await call(host.app, "POST", f"/v1/workflows/case/{found['version']}/runs", MODULO, {"digest": found["digest"], "inputs": given}, user="alice")
        assert status == 202, body
        for _ in range(600):
            for gate in (await call(host.app, "GET", "/v1/gates", REVIEW, user="bob"))[1]["gates"]:
                answer = {"approved": case["decision"] == "approved", "digest": gate["digest"], "reason": "test"}
                await call(host.app, "POST", f"/v1/graphs/{gate['graph_id']}/gates/{gate['node']}", REVIEW, answer, user="bob")
            for effect in (await call(host.app, "GET", "/v1/effects/pending", REVIEW, user="bob"))[1]["effects"]:
                _, done = await call(host.app, "POST", f"/v1/processes/{effect['process_id']}/approvals", REVIEW,
                           {"effect_id": effect["effect_id"], "version": effect["version"], "attempt_id": effect["attempt_id"],
                            "approved": True, "reason": "test"}, user="bob")
                await call(host.app, "POST", f"/v1/processes/{effect['process_id']}/effects/{effect['effect_id']}/apply", MODULO,
                           {"attempt_id": effect["attempt_id"], "version": done["effect"]["version"]}, user="alice")
            states = [host.kernel.processes[p].state.value for p in body["nodes"].values()]
            if all(s in ("completed", "failed", "cancelled") for s in states) and len(received) >= len(case["messages"]):
                break
            ahead[0] += 1  # nobody waits for a delay here
            await host.control.graphs.recover()
            await asyncio.sleep(0.05)
        await asyncio.sleep(0.3)
        assert "failed" not in states, states
        assert [m["text"] for m in received] == case["messages"], (states, received)
        assert all(m["destination"] == "modulo/commands" and m["process_id"] in body["nodes"].values() for m in received), received
        host.close()


server = HTTPServer(("127.0.0.1", 0), Receiver)
threading.Thread(target=server.serve_forever, daemon=True).start()
for case in json.loads((ROOT / "backend/src/test/resources/blueprint-parity.json").read_text()):
    if case["class"] == "AGENT_PLAYBOOK":
        continue  # needs a model
    asyncio.run(run(case, server.server_port))
    print("ok", case["name"], len(case["messages"]))
