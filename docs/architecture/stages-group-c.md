# Packaged Stage Facades — Group C (Modes 8–10)

- **Work package:** 1.6 (`stages-group-c`)
- **Release:** `NOESIS-3205`
- **Stack branch:** `agent/stack-krasforge-modulo-wave-2-stages-group-c` (based on `agent/tool-allowlist-reconcile`)
- **Companion Noesis PR:** https://github.com/KrasForge/Noesis/pull/3050

## Cross-Repository Split

Because `src/kb/intake_practice*.py`, `src/kb/intake_skills.py`, `src/kb/intake_iteration.py`,
`src/kb/intake_maintenance*.py`, and the packaged `src/noesis/stages/` package live in
`KrasForge/Noesis`, the pure-packaged Python stage facades and their unit/regression tests are
implemented in the companion Noesis PR (`https://github.com/KrasForge/Noesis/pull/3050`):

- `src/noesis/stages/__init__.py`
- `src/noesis/stages/_common.py`
- `src/noesis/stages/internalization.py` (Mode 8)
- `src/noesis/stages/iteration.py` (Mode 9)
- `src/noesis/stages/maintenance.py` (Mode 10)
- `tests/engine/test_stages_group_c.py`

In `KrasForge/Modulo`, this change records the cross-repo contract traceability without modifying
the 68-tool allowlist contract (`shared/contracts/noesis-intake-tool-contract.json`) or conflicting
with Wave 1 (`agent/stack-krasforge-modulo-wave-1-intake-ledger-wal`).

## Requirement Traceability

| Requirement | Mode | Noesis Packaged Module & Tests | Modulo Integration Surface |
| --- | --- | --- | --- |
| `stages-group-c/REQ-025` | 8 — Internalization | `src/noesis/stages/internalization.py` (`PracticeStore`, `PracticeDraftBuilder`, `SkillStore`, `InternalizationStage`, `verify_practice_export`); masks `answer`/`answer_status` while in `active`/`attempted` phase (including idempotent replay) until `attempt -> reveal -> assess`; requires non-empty `source_id` or `bundle_sha256` on every exported and verified `fsrs_card` | `NoesisPracticeView.tsx`, `NoesisIntakeBridge.java` (`create_practice_pack`, `start_practice_review`, `command_practice_review`, `inspect_practice_review`, `export_practice_pack`, `verify_practice_export`) |
| `stages-group-c/REQ-026` | 9 — Iteration | `src/noesis/stages/iteration.py` (`IterationStore`, `IterationStage`, `compute_semantic_diff`, `refresh_citations_lock`, `count_unresolved_drift`); both `accept` and `review_stability` compute `semantic_diff`, refresh `citations_lock_refreshed`/`citations_lock_sha256`, and update `unresolved_drift_count` | `NoesisIterationView.tsx`, `NoesisIntakeBridge.java` (`start_intake_iteration`, `propose_intake_playbook_revision`, `accept_intake_playbook_revision`, `review_intake_iteration_stability`) |
| `stages-group-c/REQ-027` | 10 — Maintenance | `src/noesis/stages/maintenance.py` (`MaintenanceStore`, `MaintenanceStage`, `preview_hash`, `compute_doctor_status`); requires matching live `preview_hash` (`impact_changed` on mismatch) before `repair`/`archive`/`delete`/`refresh`, updates `remaining_queue_items`/`inbox_queue_cleared`, and records `doctor_exit_code` from both `noesis_doctor` and `metron_doctor` | `NoesisMaintenanceView.tsx`, `NoesisIntakeBridge.java` (`start_intake_maintenance`, `scan_intake_maintenance`, `record_maintenance_finding`, `assess_maintenance_health`) |

## Verification

- `python3 repo/Modulo/scripts/validate-noesis-tool-contract.py --modulo-root repo/Modulo --noesis-root repo/Noesis`: passed (68 allowlist tools + `separate_endpoint`).
- Companion Noesis suite (`tests/engine/test_stages_group_c.py`): 10/10 passed against SQLite 3.54.1 WAL (default and autocommit connections).
- Companion Noesis targeted mutation testing across REQ-025/026/027 invariants: 15/15 killed (100.0%).
