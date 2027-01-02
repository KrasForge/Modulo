"""Unit and regression tests for the Noesis clean-wheel build gate (NOESIS-3205)."""
from __future__ import annotations

import importlib.util
import json
import sys
import tempfile
import unittest
import zipfile
from pathlib import Path

MODULO_ROOT = Path(__file__).resolve().parents[2]
MANIFEST_PATH = MODULO_ROOT / "shared/contracts/noesis-intake-tool-contract.json"
CLASSPATH_PATH = MODULO_ROOT / "backend/src/main/resources/noesis/noesis-intake-tool-contract.json"
GATE_PATH = MODULO_ROOT / "scripts/check-noesis-wheel-gate.py"
VALIDATOR_PATH = MODULO_ROOT / "scripts/validate-noesis-tool-contract.py"


def _load_module(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    assert spec is not None and spec.loader is not None
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


gate = _load_module("check_noesis_wheel_gate", GATE_PATH)
validator = _load_module("validate_noesis_tool_contract", VALIDATOR_PATH)


class TestNoesisWheelGate(unittest.TestCase):
    # mount-stages-wheel-gate/REQ-028
    def test_contract_exposes_all_68_packaged_tools_byte_for_byte(self) -> None:
        self.assertEqual(MANIFEST_PATH.read_bytes(), CLASSPATH_PATH.read_bytes())
        data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
        entries = data["allowlist"]
        self.assertEqual(len(entries), 68)
        self.assertEqual({e["status"] for e in entries}, {"exposed"})
        for entry in entries:
            self.assertTrue(entry["packaged_module"].startswith("src/noesis/"), entry)
            self.assertTrue(entry["packaged_symbol"], entry)
        self.assertEqual(data["reconciliation_discrepancies"]["D4"]["status"], "reconciled")
        self.assertEqual(validator.validate_contract(MANIFEST_PATH, MODULO_ROOT), [])
        self.assertEqual(gate.validate_wheel_gate(manifest_path=MANIFEST_PATH), [])

    # mount-stages-wheel-gate/REQ-028
    def test_rejects_unexposed_tool_or_kb_packaged_module(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            data["allowlist"][0]["status"] = "unexposed_store_backed"
            data["allowlist"][1]["packaged_module"] = "src/kb/intake_modes.py"
            bad = Path(td) / "contract.json"
            bad.write_text(json.dumps(data), encoding="utf-8")
            errs = gate.validate_wheel_gate(manifest_path=bad)
            self.assertTrue(any("unexposed_store_backed" in e for e in errs), errs)
            self.assertTrue(any("src/kb/intake_modes.py" in e for e in errs), errs)

    # mount-stages-wheel-gate/REQ-028
    def test_ast_gate_rejects_forbidden_kb_and_d4_imports(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "clean.py").write_text("from ..kb.text import sha256\n", encoding="utf-8")
            self.assertEqual(gate.find_forbidden_ast_imports(root), [])

            (root / "bad_import.py").write_text("import kb.intake_modes\n", encoding="utf-8")
            (root / "bad_from.py").write_text("from src.kb.intake_modes import IntakeStore\n", encoding="utf-8")
            (root / "bad_src.py").write_text("from src.noesis import service\n", encoding="utf-8")
            (root / "bad_d4.py").write_text("from tools.knowledge_engine_mcp.intake import register\n", encoding="utf-8")
            (root / "bad_top_kb.py").write_text("import kb\n", encoding="utf-8")
            violations = gate.find_forbidden_ast_imports(root)
            self.assertTrue(any("import kb.intake_modes" in v for v in violations), violations)
            self.assertTrue(any("from src.kb.intake_modes" in v for v in violations), violations)
            self.assertTrue(any("from src.noesis" in v for v in violations), violations)
            self.assertTrue(any("dangling import tools.knowledge_engine_mcp.intake" in v for v in violations), violations)
            self.assertTrue(any("import kb" in v for v in violations), violations)

    # mount-stages-wheel-gate/REQ-028
    def test_wheel_archive_gate_checks_required_and_forbidden_entries(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            good_whl = Path(td) / "noesis_evidence-2.1.0-py3-none-any.whl"
            with zipfile.ZipFile(good_whl, "w") as zf:
                zf.writestr("noesis/mcp/server.py", "# server\n")
                zf.writestr("noesis/mcp/intake_stages.py", "# stages\n")
                zf.writestr("noesis/stages/awareness.py", "# awareness\n")
            self.assertEqual(gate.check_wheel_archive(good_whl), [])

            missing_whl = Path(td) / "missing.whl"
            with zipfile.ZipFile(missing_whl, "w") as zf:
                zf.writestr("noesis/mcp/server.py", "# server\n")
            no_server_whl = Path(td) / "no_server.whl"
            with zipfile.ZipFile(no_server_whl, "w") as zf:
                zf.writestr("noesis/mcp/intake_stages.py", "# stages\n")
                zf.writestr("noesis/stages/awareness.py", "# awareness\n")
            no_srv_errs = gate.check_wheel_archive(no_server_whl)
            self.assertTrue(any("noesis/mcp/server.py" in e for e in no_srv_errs), no_srv_errs)
            errs = gate.check_wheel_archive(missing_whl)
            self.assertTrue(any("intake_stages.py" in e for e in errs), errs)
            self.assertTrue(any("noesis/stages/" in e for e in errs), errs)

            tainted_whl = Path(td) / "tainted.whl"
            with zipfile.ZipFile(tainted_whl, "w") as zf:
                zf.writestr("noesis/mcp/server.py", "# server\n")
                zf.writestr("noesis/mcp/intake_stages.py", "# stages\n")
                zf.writestr("noesis/stages/awareness.py", "# awareness\n")
                zf.writestr("kb/intake_modes.py", "# forbidden\n")
                zf.writestr("src/kb/intake_inbox.py", "# forbidden\n")
            errs = gate.check_wheel_archive(tainted_whl)
            self.assertTrue(any("forbidden kb entries" in e for e in errs), errs)

    # mount-stages-wheel-gate/REQ-028
    def test_noesis_root_gate_detects_missing_tool_and_d4_regression(self) -> None:
        allowlist = gate.load_allowlist(MANIFEST_PATH)
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "src/noesis/mcp").mkdir(parents=True)
            (root / "tests/unit/kb").mkdir(parents=True)
            defs = "\n".join(f"@tool()\ndef {name}(): pass" for name in allowlist)
            (root / "src/noesis/mcp/server.py").write_text(
                defs + "\n@tool()\ndef distill_session_artifacts(): pass\n",
                encoding="utf-8",
            )
            (root / "tests/unit/kb/test_intake_cross_mode_mcp_journey.py").write_text(
                "from noesis.mcp.server import build\n",
                encoding="utf-8",
            )
            self.assertEqual(gate.validate_wheel_gate(manifest_path=MANIFEST_PATH, noesis_root=root), [])

            # Drop one allowlisted tool & reintroduce D4 import
            defs_missing = "\n".join(f"@tool()\ndef {name}(): pass" for name in allowlist[:-1])
            (root / "src/noesis/mcp/server.py").write_text(
                defs_missing + "\n@tool()\ndef distill_session_artifacts(): pass\n",
                encoding="utf-8",
            )
            (root / "tests/unit/kb/test_intake_cross_mode_mcp_journey.py").write_text(
                "from tools.knowledge_engine_mcp.intake import register\n",
                encoding="utf-8",
            )
            errs = gate.validate_wheel_gate(manifest_path=MANIFEST_PATH, noesis_root=root)
            self.assertTrue(any(allowlist[-1] in e for e in errs), errs)
            self.assertTrue(any("dangling D4 import" in e for e in errs), errs)

    # mount-stages-wheel-gate/REQ-028
    def test_distill_remains_separate_and_contextmanager_not_counted_as_tool(self) -> None:
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "src/noesis/mcp").mkdir(parents=True)
            (root / "src/noesis/mcp/intake_stages.py").write_text(
                "@contextmanager\ndef _stage_db(): yield\n@tool()\ndef discover_intake_modes(): pass\n",
                encoding="utf-8",
            )
            mounted = gate.collect_mounted_tools(root)
            self.assertIn("discover_intake_modes", mounted)
            self.assertNotIn("_stage_db", mounted)

    # mount-stages-wheel-gate/REQ-028
    def test_rejects_missing_distill_and_duplicate_allowlist(self) -> None:
        allowlist = gate.load_allowlist(MANIFEST_PATH)
        with tempfile.TemporaryDirectory() as td:
            root = Path(td)
            (root / "src/noesis/mcp").mkdir(parents=True)
            (root / "tests/unit/kb").mkdir(parents=True)
            defs = "\n".join(f"@tool()\ndef {name}(): pass" for name in allowlist)
            (root / "src/noesis/mcp/server.py").write_text(defs + "\n", encoding="utf-8")
            (root / "tests/unit/kb/test_intake_cross_mode_mcp_journey.py").write_text(
                "from noesis.mcp.server import build\n",
                encoding="utf-8",
            )
            errs = gate.validate_wheel_gate(manifest_path=MANIFEST_PATH, noesis_root=root)
            self.assertTrue(any("distill_session_artifacts" in e for e in errs), errs)

            data = json.loads(MANIFEST_PATH.read_text(encoding="utf-8"))
            data["allowlist"].append(dict(data["allowlist"][0]))
            dup = root / "dup.json"
            dup.write_text(json.dumps(data), encoding="utf-8")
            errs2 = gate.validate_wheel_gate(manifest_path=dup)
            self.assertTrue(any("expected 68 unique allowlisted tools" in e for e in errs2), errs2)


if __name__ == "__main__":
    unittest.main()
