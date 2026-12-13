"""MODULO-03: the MCP server exposes only the tools its granted scopes allow."""
from __future__ import annotations

import importlib
import json
import os
import sys
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parent))

WRITES = {"register_plugin_schema", "create_plugin_record", "append_plugin_entry", "update_para_task_status",
          "create_note", "cti_ingest", "cti_link", "cti_enrich", "cti_add_sighting", "cti_add_note"}


def load(scopes: str | None):
    env = {k: v for k, v in os.environ.items() if k != "MODULO_MCP_SCOPES"}
    if scopes is not None:
        env["MODULO_MCP_SCOPES"] = scopes
    with patch.dict(os.environ, env, clear=True):
        sys.modules.pop("server", None)
        return importlib.import_module("server")


class Proposals(BaseHTTPRequestHandler):
    received: list[tuple[str, str, dict]] = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        Proposals.received.append(("POST", self.path, body))
        raw = json.dumps({"id": "p-1", "status": "pending", **body}).encode()
        self.send_response(201)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class ScopeTests(unittest.TestCase):
    def test_default_is_read_and_draft_with_no_direct_writes(self):
        server = load(None)
        self.assertEqual(server.GRANTED, frozenset({"read", "stage_draft"}))
        self.assertFalse(WRITES & server.REGISTERED)
        self.assertIn("propose_note_edit", server.REGISTERED)
        self.assertIn("search_notes", server.REGISTERED)
        self.assertEqual({n for n, s in server.TOOL_SCOPES.items() if s == "write"}, WRITES)

    def test_read_only_exposes_no_proposals_and_write_must_be_granted_explicitly(self):
        self.assertFalse({n for n in load("read").REGISTERED if n.startswith("propose_")})
        self.assertTrue(WRITES <= load("read,stage_draft,write").REGISTERED)

    def test_unknown_scope_refuses_to_start(self):
        with self.assertRaises(SystemExit):
            load("read,admin")

    def test_proposals_post_to_the_owner_scoped_proposal_api(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), Proposals)
        threading.Thread(target=httpd.serve_forever, daemon=True).start()
        try:
            server = load(None)
            env = {"MODULO_BASE_URL": f"http://127.0.0.1:{httpd.server_port}", "MODULO_API_TOKEN": "t" * 40,
                   "MODULO_MCP_AGENT": "claude"}
            with patch.dict(os.environ, env):
                result = server.propose_note_edit(7, "Tighten the intro", base_version=3, content="new")
            method, path, body = Proposals.received[-1]
            self.assertEqual((method, path), ("POST", "/api/agent-proposals"))
            self.assertEqual(body["kind"], "note_update")
            self.assertEqual(body["target"], {"noteId": 7})
            self.assertEqual(body["baseVersion"], 3)
            self.assertEqual(body["agent"], "claude")
            self.assertEqual(result["status"], "pending")
        finally:
            httpd.shutdown()
            httpd.server_close()


if __name__ == "__main__":
    unittest.main()
