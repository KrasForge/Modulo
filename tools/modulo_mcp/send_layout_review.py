#!/usr/bin/env python3
"""Puts a review card made by `chora review-card` into the owner's approval inbox.

    python tools/modulo_mcp/send_layout_review.py <folder with card.json and renders/> --title "Lobby, cabinet moved"

It uses the same sign-in as the MCP server (MODULO_BASE_URL and MODULO_API_TOKEN or _FILE). A card that
was sent before is refused, also after it was decided. Chora itself has no way out to the network.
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

NAMESPACE = "layout-reviews"
SCHEMA_ID = "chora.layout-review"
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
        "pictures": {"type": "object"},
        "reason": {"type": "string", "maxLength": 2000},
        "decidedAt": {"type": "string", "maxLength": 40},
    },
}


def read_card(folder: Path) -> tuple[str, dict[str, Any], dict[str, str]]:
    """The record key, the card, and its pictures as data URLs by the paths the card uses."""
    raw = (folder / "card.json").read_bytes()
    card = json.loads(raw)
    if not isinstance(card, dict) or card.get("schema") != "chora.review-card-v1":
        raise ModuloError("card.json is not a chora.review-card-v1")
    pictures = {}
    for side in ("baseline", "proposal"):
        for path in card[side]["renders"].values():
            named = re.fullmatch(r"renders/([0-9a-f]{64})\.png", path)
            if not named:
                raise ModuloError("the card names a picture outside its folder")
            data = (folder / path).read_bytes()
            if hashlib.sha256(data).hexdigest() != named[1]:
                raise ModuloError(f"{path} is not the picture the card was made with")
            pictures[path] = "data:image/png;base64," + base64.b64encode(data).decode("ascii")
    return "review-" + hashlib.sha256(raw).hexdigest()[:32], card, pictures


def send(client: ModuloClient, folder: Path, title: str) -> str:
    key, card, pictures = read_card(folder)
    now = dt.datetime.now(dt.timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")
    value = {"title": title, "status": "pending", "createdAt": now, "card": card, "pictures": pictures}
    size = len(json.dumps(value, ensure_ascii=False).encode())
    if size > LARGEST:
        raise ModuloError(f"the card has {size} bytes with its pictures; Modulo takes {LARGEST}")
    client.register_schema(NAMESPACE, SCHEMA_ID, SCHEMA, 1)
    client.create_record(NAMESPACE, key, SCHEMA_ID, value, 1)
    return key


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("folder", type=Path)
    parser.add_argument("--title", required=True)
    args = parser.parse_args()
    try:
        print(send(ModuloClient(), args.folder, args.title))
    except (ModuloError, OSError, ValueError, KeyError, TypeError, AttributeError) as error:
        print(f"not sent: {error}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
