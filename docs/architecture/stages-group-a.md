# Packaged Stage Facades — Group A (Modes 1–3: Awareness, Exploration, Deep Research)

- **Change:** `stages-group-a`
- **Work Package:** `1.4`
- **Release:** `NOESIS-3205`
- **Stacked Base:** `agent/tool-allowlist-reconcile` (PR #199)
- **Companion Noesis PR:** https://github.com/KrasForge/Noesis/pull/3051

## Cross-Repo Responsibility Split

The packaged Python stage facades live in `KrasForge/Noesis` under `src/noesis/stages/` with zero `src/kb` imports:

- **`src/noesis/stages/_store.py`** (`REQ-017`): Per-enclave DuckDB isolation at `<data_dir>/enclaves/<namespace>/stages.duckdb`, namespace traversal validation, cross-enclave guard, idempotent `stage_commands` table, `noesis.mcp.spill.spill` (2048-byte inline ceiling) on every response, and exit-gate field rollup into `intake_sessions.artifacts` via `IntakeLedger.mutate_stage`.
- **`src/noesis/stages/awareness.py`** (`REQ-018`): Mode 1 facade adapted from `src/kb/intake_inbox.py` and `src/kb/intake_decisions.py`. Sets `watermark_advanced=true`, allows `0..3` promoted items on escalate (rejects a 4th distinct item), and asserts `uncited_summaries==0`.
- **`src/noesis/stages/exploration.py`** (`REQ-019`): Mode 2 facade adapted from `src/kb/intake_exploration.py`. `capture` and `link_feed_item` validate `from_visit_id` against earlier session visits and update `concept_map` (`from_visit_id` graph), `pack_gap_report`, and `open_questions` in `intake_sessions.artifacts`.
- **`src/noesis/stages/deep_research.py`** (`REQ-020`): Mode 3 facade adapted from `src/kb/intake_research_*.py` and `src/kb/research_projects.py`. Enforces `INTAKE_ACTIVE_RESEARCH_LIMIT=3`, counts independent origins via `noesis.origins.canonical`, tracks counter-evidence searches, and rolls `noesis-evidence-bundle-v1` + exit-gate fields validated by `validate_exit_artifact`.

## Modulo Verification

- `backend/src/test/java/com/modulo/integrations/noesis/NoesisStagesGroupATest.java` validates `NoesisIntakeBridge` allowlist coverage, per-enclave credential isolation, 2048-byte spilled `noesis.artifact-v1` handle pass-through, and Group A exit-gate payload pass-through for `REQ-017`..`REQ-020`.
