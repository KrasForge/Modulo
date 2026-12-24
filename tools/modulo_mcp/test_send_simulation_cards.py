"""Each card goes to the owner's inbox once, with the files it was made with and no others."""
from __future__ import annotations

import contextlib
import hashlib
import io
import json
import tempfile
import unittest
from pathlib import Path

from client import ModuloError
from send_simulation_cards import NAMESPACE, SCHEMA, SCHEMA_ID, main


class Inbox:
    def __init__(self):
        self.records, self.down = {}, False

    def register_schema(self, *args):
        assert args == (NAMESPACE, SCHEMA_ID, SCHEMA, 1)

    def create_record(self, namespace, key, schema_id, value, version):
        if self.down or key in self.records:
            raise ModuloError("HTTP 409")
        self.records[key] = value

    def get_record(self, namespace, key):
        if key not in self.records:
            raise ModuloError("HTTP 404")
        return {"value": self.records[key]}


class SendSimulationCardsTest(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root, self.inbox = Path(temporary.name), Inbox()

    def card(self, name, picture=b"png", frame=None, **changes):
        """A string instead of bytes is put into the card as it is."""
        folder = self.root / ".chora/cards" / name
        folder.mkdir(parents=True)
        card = {"schema": "chora.sim-card-v1", "name": name, "picture": None, "frame": None}
        for key, data, ending in (("picture", picture, "png"), ("frame", frame, "viewport")):
            if isinstance(data, str):
                card[key] = data
            elif data is not None:
                card[key] = hashlib.sha256(data).hexdigest()
                (folder / f"{card[key]}.{ending}").write_bytes(data)
        (folder / "card.json").write_text(json.dumps(card | changes))
        return folder

    def run_it(self):
        with contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
            return main([str(self.root)], self.inbox)

    def test_sends_every_card_once(self):
        self.card("run")
        self.card("board", frame=b"view")
        self.assertEqual((self.run_it(), self.run_it()), (0, 0))
        values = {v["title"]: v for v in self.inbox.records.values()}
        self.assertEqual(set(values), {"run", "board"})
        self.assertEqual((values["run"]["picture"], values["board"]["frame"]), ("data:image/png;base64,cG5n", "dmlldw=="))
        self.assertNotIn("frame", values["run"])
        self.assertTrue(all(v["status"] == "pending" and set(v) <= set(SCHEMA["properties"]) for v in values.values()))

    def test_one_bad_card_does_not_hold_back_the_others(self):
        folder = self.card("altered")
        next(folder.glob("*.png")).write_bytes(b"other")
        self.card("foreign", schema="other")
        self.card("outside", picture=None, frame="../../secret")
        self.card("large", picture=b"x" * 900_000)
        self.card("good")
        self.assertEqual(self.run_it(), 1)
        self.assertEqual([v["title"] for v in self.inbox.records.values()], ["good"])

    def test_a_refusal_by_modulo_is_no_success(self):
        self.card("run")
        self.inbox.down = True
        self.assertEqual(self.run_it(), 1)


if __name__ == "__main__":
    unittest.main()
