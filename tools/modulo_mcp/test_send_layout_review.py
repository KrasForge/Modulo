"""A card goes to the owner's inbox once, with the pictures it was made with and no others."""
from __future__ import annotations

import hashlib
import json
import tempfile
import unittest
from pathlib import Path

from client import ModuloError
from send_layout_review import NAMESPACE, SCHEMA, SCHEMA_ID, send


class Recorder:
    def __init__(self):
        self.calls = []

    def register_schema(self, *args):
        self.calls.append(("schema", *args))

    def create_record(self, *args):
        self.calls.append(("record", *args))


class SendLayoutReviewTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.folder = Path(temporary.name)
        (self.folder / "renders").mkdir()

    def card(self, picture=b"png", path=None):
        name = path or f"renders/{hashlib.sha256(picture).hexdigest()}.png"
        if path is None:
            (self.folder / name).write_bytes(picture)
        side = {"approved": True, "scene_sha256": "0" * 64, "receipt_sha256": "0" * 64, "renders": {"plan": name}}
        card = {"schema": "chora.review-card-v1", "baseline": side, "proposal": side, "metrics": [], "citations": [], "scope": ""}
        (self.folder / "card.json").write_text(json.dumps(card))
        return name

    def test_sends_one_pending_record_with_its_pictures(self):
        name, client = self.card(), Recorder()
        key = send(client, self.folder, "Lobby")
        schema, record = client.calls
        self.assertEqual(schema, ("schema", NAMESPACE, SCHEMA_ID, SCHEMA, 1))
        self.assertEqual(record[1:4], (NAMESPACE, key, SCHEMA_ID))
        self.assertEqual(record[4]["status"], "pending")
        self.assertEqual(record[4]["pictures"], {name: "data:image/png;base64,cG5n"})
        self.assertLessEqual(set(record[4]), set(SCHEMA["properties"]))
        self.assertEqual(key, send(Recorder(), self.folder, "Another title"))

    def test_refuses_altered_foreign_and_oversized_pictures(self):
        name = self.card()
        (self.folder / name).write_bytes(b"other")
        self.refused()
        self.card(path="../../etc/passwd")
        self.refused()
        self.card(picture=b"x" * 900_000)
        self.refused()

    def refused(self):
        client = Recorder()
        with self.assertRaises(ModuloError):
            send(client, self.folder, "Lobby")
        self.assertEqual(client.calls, [])


if __name__ == "__main__":
    unittest.main()
