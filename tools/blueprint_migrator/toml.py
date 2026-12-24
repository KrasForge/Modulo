"""Writes the little TOML that the drafts need; the standard library can only read it."""
import json
import re
from typing import Any


def key(name: str) -> str:
    return name if re.fullmatch(r"[A-Za-z0-9_-]+", name) else json.dumps(name)


def value(data: Any) -> str:
    if isinstance(data, bool):
        return "true" if data else "false"
    if isinstance(data, str):
        if "\n" in data and '"""' not in data and "\\" not in data and all(c >= " " or c == "\n" for c in data) and "\x7f" not in data:
            return f'"""\n{data}"""' if not data.endswith('"') else json.dumps(data, ensure_ascii=False)
        return json.dumps(data, ensure_ascii=False).replace("\x7f", "\\u007f")
    if isinstance(data, (int, float)):
        return repr(data)
    if isinstance(data, (list, tuple)):
        return "[" + ", ".join(value(item) for item in data) + "]"
    if isinstance(data, dict):
        return "{ " + ", ".join(f"{key(k)} = {value(v)}" for k, v in data.items()) + " }" if data else "{}"
    raise TypeError(type(data).__name__)


def table(data: dict[str, Any]) -> str:
    return "".join(f"{key(k)} = {value(v)}\n" for k, v in data.items())
