#!/usr/bin/env python3
"""Puts cards of failed simulations, made by Chora, into the owner's approval inbox.

    python tools/modulo_mcp/send_simulation_cards.py <workspace>/.chora/cards <workspace>/.praxis/quarantine

Every card.json below the folders is sent once; one that was sent before is left out, also after it was
decided. So the command can run on a timer. It uses the same sign-in as the MCP server (MODULO_BASE_URL and
MODULO_API_TOKEN or _FILE). Chora itself has no way out to the network.
"""
from __future__ import annotations

import argparse
import base64
import datetime as dt
import hashlib
import json
import re
import sys
from pathlib import Path
from typing import Any

from client import ModuloClient, ModuloError

NAMESPACE = "simulation-cards"
SCHEMA_ID = "chora.simulation-card"
LARGEST = 1_000_000  # Modulo keeps at most 1 MiB in a record
SCHEMA: dict[str, Any] = {
    "type": "object",
    "required": ["title", "status", "createdAt", "card"],
    "additionalProperties": False,
    "properties": {
        "title": {"type": "string", "minLength": 1, "maxLength": 200},
        "status": {"enum": ["pending", "accepted", "rejected"]},
        "createdAt": {"type": "string", "maxLength": 40},
        "card": {"type": "object"},
        "picture": {"type": "string"},
        "frame": {"type": "string"},
        "reason": {"type": "string", "maxLength": 2000},
        "decidedAt": {"type": "string", "maxLength": 40},
    },
}


def _beside(folder: Path, digest: Any, ending: str) -> str | None:
    """A file of the card in base64, if the card has one. Its name is its digest."""
    if digest is None:
        return None
    if not isinstance(digest, str) or not re.fullmatch(r"[0-9a-f]{64}", digest):
        raise ModuloError("the card names a file outside its folder")
    data = (folder / f"{digest}.{ending}").read_bytes()
    if hashlib.sha256(data).hexdigest() != digest:
        raise ModuloError(f"{digest}.{ending} is not the file the card was made with")
    return base64.b64encode(data).decode("ascii")


def record(folder: Path) -> tuple[str, dict[str, Any]]:
    """The key and the value of a card's record."""
    raw = (folder / "card.json").read_bytes()
    card = json.loads(raw)
    if not isinstance(card, dict) or card.get("schema") != "chora.sim-card-v1":
        raise ModuloError("card.json is not a chora.sim-card-v1")
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    value = {"title": str(card["name"])[:200] or "Simulation", "status": "pending", "createdAt": now, "card": card}
    if picture := _beside(folder, card.get("picture"), "png"):
        value["picture"] = "data:image/png;base64," + picture
    if frame := _beside(folder, card.get("frame"), "viewport"):
        value["frame"] = frame
    size = len(json.dumps(value, ensure_ascii=False).encode())
    if size > LARGEST:
        raise ModuloError(f"the card has {size} bytes with its files; Modulo takes {LARGEST}")
    return "simulation-" + hashlib.sha256(raw).hexdigest()[:32], value


def send(client: ModuloClient, folder: Path) -> str | None:
    """The key of the new record, or None if the card is already there."""
    key, value = record(folder)
    client.register_schema(NAMESPACE, SCHEMA_ID, SCHEMA, 1)
    try:
        client.create_record(NAMESPACE, key, SCHEMA_ID, value, 1)
    except ModuloError:
        try:
            client.get_record(NAMESPACE, key)
        except ModuloError:
            pass
        else:
            return None
        raise
    return key


def main(argv: list[str] | None = None, client: ModuloClient | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folders", type=Path, nargs="+")
    args = parser.parse_args(argv)
    failed = 0
    found = sorted({card.parent for folder in args.folders for card in folder.rglob("card.json")})
    for folder in found:
        try:
            client = client or ModuloClient()
            if key := send(client, folder):
                print(f"{folder}: {key}")
        except (ModuloError, OSError, ValueError, KeyError, TypeError, AttributeError) as error:
            failed += 1  # one bad card must not hold back the others
            print(f"{folder}: not sent: {error}", file=sys.stderr)
    return 1 if failed else 0


if __name__ == "__main__":
    raise SystemExit(main())
