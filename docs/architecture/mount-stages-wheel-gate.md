# Mount All Stage & Ledger Tools on `server.py` + Clean Wheel Build Gate

- **Change:** `mount-stages-wheel-gate`
- **Work Package:** `1.7`
- **Release:** `NOESIS-3205`
- **Stacked Base:** `agent/stack-krasforge-modulo-wave-2-enclave-scopes-verifier` (PR #205)
- **Companion Noesis PR:** https://github.com/KrasForge/Noesis/pull/3054

## Cross-Repo Responsibility Split

Noesis owns the FastMCP server (`src/noesis/mcp/server.py`, `src/noesis/mcp/intake_stages.py`), wheel build config (`pyproject.toml`), stage facades (`src/noesis/stages/*.py`), and clean-wheel CI gate (`tests/engine/test_intake_stages_mcp.py`). Modulo owns the canonical 68-tool allowlist contract, contract validator, wheel-gate checker script, and bridge contract tests.

| Req | Enforced in `KrasForge/Noesis#3054` | Enforced in `KrasForge/Modulo` |
| --- | --- | --- |
| **REQ-028** | Mounts all 68 WBS 1.1 allowlisted tools (5 core + 63 via `intake_stages.py`) backed purely by `noesis.control.intake` and `noesis.stages.*` with 0 `src/kb/` imports; sets `exclude = ["kb", "kb.*"]` in `pyproject.toml`; fixes dangling `tools.knowledge_engine_mcp.intake` import in `tests/unit/kb/test_intake_cross_mode_mcp_journey.py` (D4); verifies freshly built `dist/noesis_evidence-*.whl` inside a clean virtualenv with no repo checkout on `PYTHONPATH` in `tests/engine/test_intake_stages_mcp.py` | Upgrades all 68 entries in `shared/contracts/noesis-intake-tool-contract.json` (and classpath mirror) to `status: "exposed"` with `packaged_module` / `packaged_symbol` under `src/noesis/`; reconciles `D4`; extends `scripts/validate-noesis-tool-contract.py`; adds `scripts/check-noesis-wheel-gate.py`, `scripts/tests/test_noesis_wheel_gate.py`, and `NoesisMountStagesWheelGateTest.java` |

## Verification

- `python3 scripts/validate-noesis-tool-contract.py --noesis-root ../Noesis`
- `python3 scripts/check-noesis-wheel-gate.py --noesis-root ../Noesis`
- `python3 -m unittest scripts/tests/test_noesis_wheel_gate.py`
- `KrasForge/Noesis#3054` GitHub Actions `check (3.12)` and `check (3.13)` execute `ruff`, `mypy --strict src/noesis`, `pytest`, and the clean-wheel isolated-venv import gate (`tests/engine/test_intake_stages_mcp.py`).
