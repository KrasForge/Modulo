# control_state.sqlite WAL Migration, Idempotency & Revision Locking

- **Change:** `intake-ledger-wal`
- **Work Package:** `1.2`
- **Release:** `NOESIS-3205`
- **Stacked Base:** `agent/tool-allowlist-reconcile` (PR #199)
- **Companion Noesis PR:** https://github.com/KrasForge/Noesis/pull/3049 (commit `31394f1`)

## Cross-Repo Responsibility Split

The SQLite `IntakeLedger` lives in `KrasForge/Noesis` (`src/noesis/control/intake.py`, `src/noesis/control/__init__.py`, `src/noesis/service.py`). Modulo interacts with it over mTLS MCP via `NoesisIntakeBridge.java`.

| Req | Enforced in `KrasForge/Noesis#3049` | Enforced in `KrasForge/Modulo` |
| --- | --- | --- |
| **REQ-003** | `migrate_intake_schema` adds `namespace` (default `internal_eng`), `request_key`, `payload_sha256`, `response_snapshot`, `references_json` (<=1000), `workspace_links_json` (<=20), `plugin_links_json` (<=20); reuses `artifacts` for `artifacts.exit_gate` | `NoesisIntakeBridge` defaults missing/blank `namespace` to `internal_eng` and rejects `references` > 1000, `workspace_links` > 20, `plugin_links` > 20 with `400` |
| **REQ-004** | Partial unique index `(namespace, owner, request_key) WHERE request_key IS NOT NULL`; identical `payload_sha256` returns frozen snapshot with `idempotent=true` | Passes `idempotent=true` frozen snapshot response through unchanged |
| **REQ-005** | Differing `payload_sha256` raises `ValueError("idempotency_conflict")` without mutating state | Maps `idempotency_conflict` tool errors to `409 Conflict` |
| **REQ-006** | `expected_revision` CAS update (`WHERE session_id=? AND revision=?`) inserts immutable `intake_commands` and `intake_session_revisions` rows | Validates `expected_revision` is a positive integer (`>= 1`) before calling Noesis |
| **REQ-007** | Mismatched `expected_revision` raises `ValueError("revision_conflict")` without creating event/command/revision rows | Maps `revision_conflict` tool errors to `409 Conflict` |
| **REQ-008** | SQLite `BEFORE UPDATE` / `BEFORE DELETE` abort triggers on `intake_events`, `intake_session_revisions`, and `intake_commands` | Documented and verified in `KrasForge/Noesis#3049` |
| **REQ-009** | Atomic `command_intake_mode(action=promote)` pauses parent without mutating `mode` or `time_budget_min` and spawns child with `origin_session_id` | Passes `promote` response (`session` + `child_session`) through unchanged |
| **REQ-010** | Rejects `extend` on `awareness` (15m cap) or exceeding `mode_spec.max_minutes` with `budget_cap_exceeded` | Maps `budget_cap_exceeded` tool errors to `422 Unprocessable Entity` |
| **REQ-011** | `complete` with unmet `validate_exit_artifact` checks leaves session non-terminal, updates `artifacts.exit_gate`, returns `exit_gate_passed=false` + structured `unmet_checks` | Passes non-terminal `exit_gate_passed=false` + `unmet_checks` JSON through as `200 OK` |

## Verification

- `KrasForge/Noesis#3049`: `tests/engine/test_intake_ledger_wal.py` passed 9/9 locally against SQLite 3.54.1 WAL; mutant kill rate 11/12 (91.7%; surviving mutant is the Python pre-check masked by the equivalent SQLite `WHERE revision = ?` CAS clause).
- `KrasForge/Modulo`: `NoesisIntakeLedgerWalTest` validates bridge boundaries, error status mapping, and response pass-through for `REQ-003`..`REQ-011`.
