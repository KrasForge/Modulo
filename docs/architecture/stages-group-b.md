# Packaged Stage Facades — Group B (Modes 4–7)

- **Work package:** `1.5`
- **Change:** `stages-group-b`
- **Release:** `NOESIS-3205`
- **Companion Noesis PR:** https://github.com/KrasForge/Noesis/pull/3052 (`src/noesis/stages/{problem_solving,decision_support,creation,externalization}.py`)

## Requirements

- **REQ-021 (`problem_solving`)**: Restricts step entries to `hypothesis | proposal | reported_attempt | verification`, enforces kind-specific observation/passed/evidence constraints, populates `diagnostic_span` or `discriminating_experiment`, and tracks `blocker_resolved`.
- **REQ-022 (`decision_support`)**: Validates explicit Decimal-exact inputs and persists sensitivity receipts (`prec=450`, `ROUND_HALF_EVEN`), `tradeoff_matrix`, `selected_option` or `pareto_frontier`, and `invalidation_triggers` on sensitivity and revision operations.
- **REQ-023 (`creation`)**: Enforces typed `composition.blocks` (`cited_fact`, `quote`, `derived_figure`, `author_thesis`, `open_question`) with provenance on evidence blocks and always emits `publication_authorized=false`.
- **REQ-024 (`externalization`)**: Emits `release_bundle` and `artifact_hash` with reproducible double-build `build_hashes` or `pii_scrubbed=true` on playbook promotion and run recording while keeping `publication_authorized=false`.

## Modulo Bridge Enforcement

`NoesisIntakeBridge` enforces Group B invariants fail-closed before and after MCP calls:

- Rejects invalid `record_problem_step` kinds/fields (`NOESIS_INVALID_PROBLEM_STEP_KIND`, `NOESIS_INVALID_PROBLEM_STEP_FIELDS`).
- Rejects non-decimal/boolean/non-finite/out-of-bounds weights on `calculate_decision_sensitivity` and `revise_research_decision` (`NOESIS_INVALID_DECIMAL_INPUT`).
- Rejects unknown or uncited `composition.blocks` on creation calls (`NOESIS_INVALID_COMPOSITION_BLOCK_KIND`, `NOESIS_UNCITED_EVIDENCE_BLOCK`).
- Rejects caller attempts to set `publication_authorized=true` (`NOESIS_PUBLICATION_FORBIDDEN`), rejects upstream `publication_authorized=true` responses (`NOESIS_PUBLICATION_UNAUTHORIZED_RESPONSE`), and defaults omitted `publication_authorized` flags to `false` on creation and externalization responses.
