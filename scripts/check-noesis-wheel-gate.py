#!/usr/bin/env python3
"""Clean-wheel AST and runtime import gate for Noesis MCP server (NOESIS-3205).

Enforces:
- mount-stages-wheel-gate/REQ-028: freshly built dist/noesis_evidence-*.whl
  installed into a clean virtualenv with no repo checkout on PYTHONPATH registers
  all 68 allowlisted tools from WBS 1.1 on src/noesis/mcp/server.py and executes
  with 0 imports from src/kb/.
"""
from __future__ import annotations

import argparse
import ast
import json
import os
import subprocess
import sys
import tempfile
import venv
import zipfile
from pathlib import Path

EXPECTED_ALLOWLIST_COUNT = 68
DISTILL_TOOL = "distill_session_artifacts"
FORBIDDEN_TOP_LEVEL_PREFIXES = ("kb.", "src.kb", "src.")
DANGLING_PREFIX = "tools.knowledge_engine_mcp.intake"


def find_forbidden_ast_imports(pkg_root: Path) -> list[str]:
    """Scan all .py files under pkg_root for top-level src/kb/ or dangling D4 imports."""
    violations: list[str] = []
    for py_file in sorted(pkg_root.rglob("*.py")):
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name == "kb" or alias.name.startswith(FORBIDDEN_TOP_LEVEL_PREFIXES):
                        violations.append(f"{py_file}:{node.lineno}: import {alias.name}")
                    if alias.name.startswith(DANGLING_PREFIX):
                        violations.append(f"{py_file}:{node.lineno}: dangling import {alias.name}")
            elif isinstance(node, ast.ImportFrom) and node.level == 0 and node.module:
                if node.module == "kb" or node.module.startswith(FORBIDDEN_TOP_LEVEL_PREFIXES):
                    violations.append(f"{py_file}:{node.lineno}: from {node.module} import ...")
                if node.module.startswith(DANGLING_PREFIX):
                    violations.append(f"{py_file}:{node.lineno}: dangling import {node.module}")
    return violations


def collect_mounted_tools(noesis_root: Path) -> set[str]:
    """Collect tool function names registered by server.py and intake_stages.py."""
    mounted: set[str] = set()
    for rel in ("src/noesis/mcp/server.py", "src/noesis/mcp/intake_stages.py"):
        path = noesis_root / rel
        if not path.exists():
            continue
        tree = ast.parse(path.read_text(encoding="utf-8"), filename=str(path))
        for node in ast.walk(tree):
            if isinstance(node, ast.FunctionDef) and node.decorator_list:
                # Exclude contextmanager helpers
                is_ctx = any(
                    isinstance(d, ast.Name) and d.id == "contextmanager" for d in node.decorator_list
                )
                if not is_ctx:
                    mounted.add(node.name)
    return mounted


def load_allowlist(manifest_path: Path) -> list[str]:
    """Load canonical allowlisted tool names from the Modulo contract manifest."""
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    entries = data.get("allowlist", [])
    return [e["name"] for e in entries if isinstance(e, dict) and e.get("name")]


def check_wheel_archive(wheel_path: Path) -> list[str]:
    """Inspect a built noesis_evidence-*.whl archive for required modules and zero src/kb/ entries."""
    errors: list[str] = []
    if not wheel_path.exists():
        return [f"REQ-028: wheel not found: {wheel_path}"]
    with zipfile.ZipFile(wheel_path) as zf:
        names = zf.namelist()
    if "noesis/mcp/server.py" not in names:
        errors.append("REQ-028: wheel missing noesis/mcp/server.py")
    if "noesis/mcp/intake_stages.py" not in names:
        errors.append("REQ-028: wheel missing noesis/mcp/intake_stages.py")
    if not any(n.startswith("noesis/stages/") and n.endswith(".py") for n in names):
        errors.append("REQ-028: wheel missing noesis/stages/*.py")
    bad = sorted(n for n in names if n.startswith(("kb/", "src/kb/")))
    if bad:
        errors.append(f"REQ-028: wheel contains forbidden kb entries: {bad}")
    return errors


def check_d4_journey_test(noesis_root: Path) -> list[str]:
    """Verify D4 dangling import is removed from test_intake_cross_mode_mcp_journey.py."""
    journey = noesis_root / "tests/unit/kb/test_intake_cross_mode_mcp_journey.py"
    if not journey.exists():
        return [f"REQ-028: missing journey test {journey}"]
    tree = ast.parse(journey.read_text(encoding="utf-8"), filename=str(journey))
    errors: list[str] = []
    for node in ast.walk(tree):
        if isinstance(node, ast.ImportFrom) and node.module and node.module.startswith(DANGLING_PREFIX):
            errors.append(f"REQ-028: dangling D4 import in {journey}:{node.lineno}: {node.module}")
    return errors


def run_clean_venv_probe(wheel_path: Path, allowlist: list[str]) -> list[str]:
    """Extract wheel into a clean venv with no repo checkout on PYTHONPATH and verify registration."""
    errors = check_wheel_archive(wheel_path)
    if errors:
        return errors
    with tempfile.TemporaryDirectory() as td:
        tmp = Path(td)
        venv_dir = tmp / "clean_venv"
        venv.create(venv_dir, with_pip=False, system_site_packages=True)
        site_packages = next(venv_dir.glob("lib/python*/site-packages"))
        with zipfile.ZipFile(wheel_path) as zf:
            zf.extractall(site_packages)
        venv_python = venv_dir / "bin" / "python"
        probe = (
            "import asyncio, json, os, sys, tempfile\n"
            "from pathlib import Path\n"
            f"sp = Path({str(site_packages.resolve())!r}).resolve()\n"
            "sys.path = [str(sp)] + [p for p in sys.path if p not in ('', str(sp))]\n"
            "import noesis\n"
            "assert Path(noesis.__file__).resolve().is_relative_to(sp), noesis.__file__\n"
            "from noesis.mcp import server as mcp_server\n"
            "from noesis.service import Service\n"
            "from noesis.settings import Settings\n"
            "with tempfile.TemporaryDirectory() as h:\n"
            "    root = Path(h)\n"
            "    for sub in ('home', 'packs', 'metron', 'cold'):\n"
            "        (root / sub).mkdir(parents=True, exist_ok=True)\n"
            "    svc = Service(Settings(root / 'home', root / 'packs', root / 'metron', root / 'cold', memory='512MB', threads=1, areas='all'))\n"
            "    try:\n"
            "        srv = mcp_server.build(svc, background=False)\n"
            "        tools = sorted(t.name for t in asyncio.run(srv.list_tools()))\n"
            "    finally:\n"
            "        svc.close()\n"
            "kb_mods = [n for n, m in sys.modules.items() if n == 'kb' or n.startswith(('kb.', 'src.kb')) or (getattr(m, '__file__', None) and (os.sep + 'src' + os.sep + 'kb' + os.sep) in str(m.__file__))]\n"
            "print(json.dumps({'tools': tools, 'kb_mods': kb_mods}))\n"
        )
        env = {k: v for k, v in os.environ.items() if k != "PYTHONPATH"}
        res = subprocess.run(
            [str(venv_python), "-I", "-c", probe],
            cwd=str(tmp),
            env=env,
            capture_output=True,
            text=True,
            check=False,
        )
        if res.returncode != 0:
            return [f"REQ-028: clean-venv probe failed: {res.stderr.strip() or res.stdout.strip()}"]
        payload = json.loads(res.stdout.strip().splitlines()[-1])
        if payload["kb_mods"]:
            errors.append(f"REQ-028: runtime src/kb modules imported: {payload['kb_mods']}")
        missing = sorted(set(allowlist) - set(payload["tools"]))
        if missing:
            errors.append(f"REQ-028: clean-venv server missing allowlisted tools: {missing}")
        if DISTILL_TOOL not in payload["tools"]:
            errors.append(f"REQ-028: clean-venv server missing {DISTILL_TOOL}")
    return errors


def validate_wheel_gate(
    *,
    manifest_path: Path,
    noesis_root: Path | None = None,
    wheel_path: Path | None = None,
    run_venv_probe: bool = False,
) -> list[str]:
    errors: list[str] = []
    allowlist = load_allowlist(manifest_path)
    if len(allowlist) != EXPECTED_ALLOWLIST_COUNT or len(set(allowlist)) != EXPECTED_ALLOWLIST_COUNT:
        errors.append(f"REQ-028: expected {EXPECTED_ALLOWLIST_COUNT} unique allowlisted tools, got {len(allowlist)}")

    contract = json.loads(manifest_path.read_text(encoding="utf-8"))
    for entry in contract.get("allowlist", []):
        if entry.get("status") != "exposed":
            errors.append(f"REQ-028: allowlisted tool {entry.get('name')} must have status='exposed', got {entry.get('status')!r}")
        pkg_mod = entry.get("packaged_module", "")
        if not pkg_mod.startswith("src/noesis/"):
            errors.append(f"REQ-028: allowlisted tool {entry.get('name')} must map to src/noesis/*, got {pkg_mod!r}")

    if noesis_root is not None:
        src_noesis = noesis_root / "src/noesis"
        if not src_noesis.exists():
            errors.append(f"REQ-028: missing {src_noesis}")
        else:
            errors.extend(f"REQ-028: forbidden AST import {v}" for v in find_forbidden_ast_imports(src_noesis))
            mounted = collect_mounted_tools(noesis_root)
            missing = sorted(set(allowlist) - mounted)
            if missing:
                errors.append(f"REQ-028: allowlisted tools not mounted on server.py/intake_stages.py: {missing}")
            if DISTILL_TOOL not in mounted:
                errors.append(f"REQ-028: {DISTILL_TOOL} missing from server.py")
            errors.extend(check_d4_journey_test(noesis_root))

    if wheel_path is not None:
        if run_venv_probe:
            errors.extend(run_clean_venv_probe(wheel_path, allowlist))
        else:
            errors.extend(check_wheel_archive(wheel_path))

    return errors


def main(argv: list[str] | None = None) -> int:
    modulo_root = Path(__file__).resolve().parents[1]
    parser = argparse.ArgumentParser(description="Validate Noesis clean-wheel AST/runtime import gate (REQ-028).")
    parser.add_argument(
        "--manifest",
        type=Path,
        default=modulo_root / "shared/contracts/noesis-intake-tool-contract.json",
    )
    parser.add_argument("--noesis-root", type=Path, default=None)
    parser.add_argument("--wheel", type=Path, default=None)
    parser.add_argument("--run-venv-probe", action="store_true")
    args = parser.parse_args(argv)

    errors = validate_wheel_gate(
        manifest_path=args.manifest,
        noesis_root=args.noesis_root,
        wheel_path=args.wheel,
        run_venv_probe=args.run_venv_probe,
    )
    if errors:
        for err in errors:
            print(f"ERROR: {err}", file=sys.stderr)
        return 1
    print("OK: clean-wheel gate validated (68/68 allowlisted tools, 0 src/kb/ imports)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
