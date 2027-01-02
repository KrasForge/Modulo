# Canonical Tool-Allowlist & Schema Contract Reconciliation

- **Change:** `tool-allowlist-reconcile`
- **Work Package:** `1.1`
- **Release:** `NOESIS-3205`
- **Machine-checked manifest:** [`shared/contracts/noesis-intake-tool-contract.json`](../../shared/contracts/noesis-intake-tool-contract.json)
- **Classpath mirror:** `backend/src/main/resources/noesis/noesis-intake-tool-contract.json`
- **Validators:** `NoesisToolContractValidator.java` (run in Modulo Maven CI via `NoesisIntakeToolContractTest`) and `scripts/validate-noesis-tool-contract.py` (cross-repo `--noesis-root` check)

## Discrepancy Reconciliation (D1–D4)

| ID | Status | Summary |
| --- | --- | --- |
| **D1** | Reconciled | `NoesisIntakeBridge.TOOLS` defines **68 unique** intake tools; the stale `67` figure is retired. |
| **D2** | Reconciled | `distill_session_artifacts` is exposed in `Noesis/src/noesis/mcp/server.py` as a separate non-intake endpoint routed via **`POST /api/integrations/noesis/distill`** (rejected on `/api/integrations/noesis/intake/call`). |
| **D3** | Blocked pending external artifacts | Silent aliasing is prohibited (`silent_aliasing_allowed: false`). Neither repo contains `NOESIS-3205` / Spec Section 2.2 (the 14 mismatches), the `ADR-0020` markdown file, or `Noesis/src/noesis/stages/`. Any absent tool reference requires a canonical replacement or signed `ADR-0020` amendment prior to WBS 1.4. |
| **D4** | Pending Noesis wiring | `tools/knowledge_engine_mcp/intake.py` and `intake_migration.py` were removed in `Noesis`. The 63 unexposed store-backed tools live in `src/kb/*.py` and remain to be wired into `src/noesis/mcp/server.py` so `test_intake_cross_mode_mcp_journey.py`, `test_intake_mcp_resources.py`, and `test_intake_modulo_migration.py` pass without legacy imports (REQ-009). |

## Dedicated Endpoint (`distill_session_artifacts`)

- **Modulo route:** `POST /api/integrations/noesis/distill` (`NoesisDistillController.java` -> `NoesisIntakeBridge.distill(...)`)
- **Forbidden route:** `/api/integrations/noesis/intake/call` (returns `400 NOESIS_TOOL_UNSUPPORTED`)
- **Noesis handler:** `src/noesis/kg/distill_session.py:distill_session_artifacts` via `src/noesis/service.py`
- **Required MCP scope:** `knowledge:read`
- **Custody & TLP invariants:** preserves source `custody_tier` verbatim, refuses monotonic TLP downgrades, blocks `allow_cloud_llm=true` and cloud model profiles on `engagement_airgap`, `pdk_nda_airgap`, and `personal_vault` with `403 CUSTODY_EGRESS_DENIED`, and emits no remote OTLP span (`OBS-INV-02`).

## Credentials Schema & Enclave Isolation (REQ-006, REQ-007)

- `NOESIS_INTAKE_CREDENTIALS_FILE` must have exact POSIX permissions `0600` (`OWNER_READ` + `OWNER_WRITE` only; any other mode or non-POSIX FS fails closed with `503 NOESIS_CREDENTIALS_INSECURE`).
- Required JSON schema: nested `{userId: {enclave: {token}}}`.
- Legacy flat `{userId: {token}}` entries anywhere in the file are rejected fail-closed with `403 NOESIS_LEGACY_CREDENTIALS_REJECTED`.
- Missing `(userId, enclave)` pairs fail closed with `403 NOESIS_ENCLAVE_NOT_MAPPED` without falling back to another enclave's token.
- `enclave` is derived strictly from trusted server-side JWT context (`enclave` / `modulo_enclave` claim) or server-configured `noesis.intake.default-enclave` (`internal_eng`).

## Canonical Four-Enclave Custody & OTLP Mapping (REQ-010)

| Enclave | Default TLP | Custody Class | Publishable | LLM Egress | Cloud LLM | Remote OTLP (`OBS-INV-02`) |
| --- | --- | --- | --- | --- | --- | --- |
| `engagement_airgap` | `TLP:RED` | `engagement_airgap` | `False` | `blocked` | `False` | `False` |
| `pdk_nda_airgap` | `TLP:RED` | `engagement_airgap` | `False` | `blocked` | `False` | `False` |
| `personal_vault` | `TLP:RED` | `owner_private` | `False` | `local_weights_only` | `False` | `False` |
| `internal_eng` | `TLP:AMBER` | `topical_corpus` | `True` | `zero_retention_api_or_local` | `True` | `True` |

Matches `Noesis/src/noesis/kg/distill_session.py` (`CUSTODY_TIER_POLICIES`) and `Modulo/backend/src/main/java/com/modulo/governance/HostProfileAndCockpitService.java` (`NON_PUBLISHABLE_ENCLAVES`).

## RBAC Scopes (`Noesis/src/noesis/mcp/auth.py`)

| Constant | Scope String |
| --- | --- |
| `READ` | `knowledge:read` |
| `REVIEW` | `knowledge:reviews:write` |
| `MONITOR` | `knowledge:subscriptions:write` |
| `INTAKE_WRITE` | `knowledge:intake:write` |
| `EMBEDDINGS` | `embeddings:create` |
| `KB_ADMIN` | `noesis:kb:admin` |
| `KB_PUBLIC_WILDCARD` | `noesis:kb:public_*` |
| `KB_READ_LEGACY` | `noesis:read` |

## Routing Priority Contract (REQ-008)

- `MODES` / `MODE_SLUGS` registry order keeps `decision_support` before `problem_solving`.
- `route_intake_mode` evaluates `_SIGNAL_PRIORITY` with `problem_solving` strictly ahead of `decision_support`.

## Canonical 68-Tool Allowlist Mapping (REQ-001)

| # | Tool | Noesis Handler Module | Symbol | Status | Scope |
| --- | --- | --- | --- | --- | --- |
| 1 | `accept_intake_playbook_revision` | `src/kb/intake_iteration.py` | `IntakeIterationStore.accept` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 2 | `annotate_exploration_source` | `src/kb/intake_exploration.py` | `IntakeExplorationStore.annotate_source` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 3 | `annotate_intake_feed_item` | `src/kb/intake_inbox.py` | `IntakeInboxStore.annotate` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 4 | `assess_maintenance_health` | `src/kb/intake_maintenance.py` | `IntakeMaintenanceStore.assess_health` | `unexposed_store_backed` | `knowledge:read` |
| 5 | `calculate_decision_sensitivity` | `src/kb/decisions.py` | `DecisionStore.sensitivity` | `unexposed_store_backed` | `knowledge:read` |
| 6 | `capture_exploration_page` | `src/kb/intake_exploration.py` | `IntakeExplorationStore.capture` | `unexposed_store_backed` | `knowledge:intake:write` |
| 7 | `command_guided_playbook_run` | `src/kb/intake_playbooks.py` | `IntakePlaybookStore.command_run` | `unexposed_store_backed` | `knowledge:intake:write` |
| 8 | `command_intake_creation` | `src/kb/intake_creation.py` | `IntakeCreationStore.command` | `unexposed_store_backed` | `knowledge:intake:write` |
| 9 | `command_intake_mode` | `src/noesis/control/intake.py` | `command_intake_mode` | `exposed` | `knowledge:intake:write` (or `knowledge:reviews:write`) |
| 10 | `command_practice_review` | `src/kb/intake_practice.py` | `IntakePracticeStore.command_review` | `unexposed_store_backed` | `knowledge:intake:write` |
| 11 | `create_practice_pack` | `src/kb/intake_practice.py` | `IntakePracticeStore.create_pack` | `unexposed_store_backed` | `knowledge:intake:write` |
| 12 | `create_research_decision` | `src/kb/decisions.py` | `DecisionStore.create` | `unexposed_store_backed` | `knowledge:intake:write` |
| 13 | `decide_exploration_suggestion` | `src/kb/intake_exploration.py` | `IntakeExplorationStore.decide_related_source` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 14 | `decide_intake_feed_item` | `src/kb/intake_inbox.py` | `IntakeInboxStore.decide` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 15 | `discover_intake_modes` | `src/kb/intake_modes.py` | `discover_modes` | `unexposed_store_backed` | `knowledge:read` |
| 16 | `export_intake_creation` | `src/kb/intake_creation.py` | `IntakeCreationStore.export` | `unexposed_store_backed` | `knowledge:read` |
| 17 | `export_intake_mode` | `src/kb/intake_modes.py` | `IntakeStore.export` | `unexposed_store_backed` | `knowledge:read` |
| 18 | `export_modulo_intake_handoff` | `src/noesis/control/intake.py` | `export_modulo_intake_handoff` | `exposed` | `knowledge:read` |
| 19 | `export_practice_pack` | `src/kb/intake_practice.py` | `IntakePracticeStore.export_pack` | `unexposed_store_backed` | `knowledge:read` |
| 20 | `inspect_exploration_source` | `src/kb/intake_exploration.py` | `IntakeExplorationStore.inspect_source` | `unexposed_store_backed` | `knowledge:read` |
| 21 | `inspect_guided_playbook_run` | `src/kb/intake_playbooks.py` | `IntakePlaybookStore.inspect_run` | `unexposed_store_backed` | `knowledge:read` |
| 22 | `inspect_intake_creation` | `src/kb/intake_creation.py` | `IntakeCreationStore.inspect` | `unexposed_store_backed` | `knowledge:read` |
| 23 | `inspect_intake_feed_item` | `src/kb/intake_inbox.py` | `IntakeInboxStore.inspect` | `unexposed_store_backed` | `knowledge:read` |
| 24 | `inspect_intake_mode` | `src/kb/intake_modes.py` | `IntakeStore.inspect` | `unexposed_store_backed` | `knowledge:read` |
| 25 | `inspect_intake_playbook` | `src/kb/intake_playbooks.py` | `IntakePlaybookStore.inspect` | `unexposed_store_backed` | `knowledge:read` |
| 26 | `inspect_practice_pack` | `src/kb/intake_practice.py` | `IntakePracticeStore.inspect_pack` | `unexposed_store_backed` | `knowledge:read` |
| 27 | `inspect_practice_review` | `src/kb/intake_practice.py` | `IntakePracticeStore.inspect_review` | `unexposed_store_backed` | `knowledge:read` |
| 28 | `inspect_research_decision` | `src/kb/decisions.py` | `DecisionStore.inspect` | `unexposed_store_backed` | `knowledge:read` |
| 29 | `inspect_research_project` | `src/kb/research_projects.py` | `ResearchProjectStore.inspect` | `unexposed_store_backed` | `knowledge:read` |
| 30 | `list_due_practice` | `src/kb/intake_practice.py` | `IntakePracticeStore.due` | `unexposed_store_backed` | `knowledge:read` |
| 31 | `list_intake_feed_inbox` | `src/kb/intake_inbox.py` | `IntakeInboxStore.list` | `unexposed_store_backed` | `knowledge:read` |
| 32 | `list_intake_feed_signal_rules` | `src/kb/intake_inbox.py` | `IntakeInboxStore.signal_rules` | `unexposed_store_backed` | `knowledge:read` |
| 33 | `list_intake_feed_subscriptions` | `src/kb/intake_inbox.py` | `IntakeInboxStore.subscriptions` | `unexposed_store_backed` | `knowledge:read` |
| 34 | `list_intake_modes` | `src/kb/intake_modes.py` | `IntakeStore.list` | `unexposed_store_backed` | `knowledge:read` |
| 35 | `mark_intake_feed_read` | `src/kb/intake_inbox.py` | `IntakeInboxStore.mark_read` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 36 | `preflight_intake_mode` | `src/noesis/control/intake.py` | `preflight_intake_mode` | `exposed` | `knowledge:read` |
| 37 | `preview_intake_feed_signal_rule` | `src/kb/intake_inbox.py` | `IntakeInboxStore.preview_signal_rule` | `unexposed_store_backed` | `knowledge:read` |
| 38 | `preview_intake_feed_signals` | `src/kb/intake_inbox.py` | `IntakeInboxStore.signal_preview` | `unexposed_store_backed` | `knowledge:read` |
| 39 | `promote_awareness_item` | `src/kb/intake_inbox.py` | `IntakeInboxStore.promote_awareness_item` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 40 | `promote_problem_playbook` | `src/kb/intake_playbooks.py` | `IntakePlaybookStore.promote_problem` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 41 | `propose_intake_playbook_revision` | `src/kb/intake_iteration.py` | `IntakeIterationStore.propose` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 42 | `record_intake_iteration_outcome` | `src/kb/intake_iteration.py` | `IntakeIterationStore.record_outcome` | `unexposed_store_backed` | `knowledge:intake:write` |
| 43 | `record_maintenance_finding` | `src/kb/intake_maintenance.py` | `IntakeMaintenanceStore.record_finding` | `unexposed_store_backed` | `knowledge:intake:write` |
| 44 | `record_problem_step` | `src/kb/intake_problem.py` | `IntakeProblemStore.record_step` | `unexposed_store_backed` | `knowledge:intake:write` |
| 45 | `refresh_intake_feed_inbox` | `src/kb/intake_inbox.py` | `IntakeInboxStore.refresh` | `unexposed_store_backed` | `knowledge:subscriptions:write` |
| 46 | `review_intake_iteration_stability` | `src/kb/intake_iteration.py` | `IntakeIterationStore.review_stability` | `unexposed_store_backed` | `knowledge:read` |
| 47 | `revise_intake_playbook` | `src/kb/intake_playbooks.py` | `IntakePlaybookStore.revise` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 48 | `revise_practice_pack` | `src/kb/intake_practice.py` | `IntakePracticeStore.revise_pack` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 49 | `revise_research_decision` | `src/kb/decisions.py` | `DecisionStore.revise` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 50 | `route_intake_mode` | `src/noesis/control/intake.py` | `route_intake_mode` | `exposed` | `knowledge:read` |
| 51 | `save_intake_feed_signal_rule` | `src/kb/intake_inbox.py` | `IntakeInboxStore.save_signal_rule` | `unexposed_store_backed` | `knowledge:subscriptions:write` |
| 52 | `scan_intake_maintenance` | `src/kb/intake_maintenance.py` | `IntakeMaintenanceStore.scan` | `unexposed_store_backed` | `knowledge:read` |
| 53 | `start_awareness_from_inbox` | `src/kb/intake_inbox.py` | `IntakeInboxStore.start_awareness` | `unexposed_store_backed` | `knowledge:intake:write` |
| 54 | `start_guided_playbook_run` | `src/kb/intake_playbooks.py` | `IntakePlaybookStore.start_run` | `unexposed_store_backed` | `knowledge:intake:write` |
| 55 | `start_intake_creation` | `src/kb/intake_creation.py` | `IntakeCreationStore.create` | `unexposed_store_backed` | `knowledge:intake:write` |
| 56 | `start_intake_iteration` | `src/kb/intake_iteration.py` | `IntakeIterationStore.start` | `unexposed_store_backed` | `knowledge:intake:write` |
| 57 | `start_intake_maintenance` | `src/kb/intake_maintenance.py` | `IntakeMaintenanceStore.start` | `unexposed_store_backed` | `knowledge:intake:write` |
| 58 | `start_intake_mode` | `src/noesis/control/intake.py` | `start_intake_mode` | `exposed` | `knowledge:intake:write` (or `knowledge:reviews:write`) |
| 59 | `start_intake_research_topic` | `src/kb/intake_research_topic.py` | `start_research_topic` | `unexposed_store_backed` | `knowledge:intake:write` |
| 60 | `start_practice_review` | `src/kb/intake_practice.py` | `IntakePracticeStore.start_review` | `unexposed_store_backed` | `knowledge:intake:write` |
| 61 | `start_problem_session` | `src/kb/intake_problem.py` | `IntakeProblemStore.start` | `unexposed_store_backed` | `knowledge:intake:write` |
| 62 | `subscribe_intake_feed` | `src/kb/intake_inbox.py` | `IntakeInboxStore.subscribe` | `unexposed_store_backed` | `knowledge:subscriptions:write` |
| 63 | `suggest_exploration_sources` | `src/kb/intake_exploration.py` | `IntakeExplorationStore.related_sources` | `unexposed_store_backed` | `knowledge:read` |
| 64 | `triage_awareness_batch` | `src/kb/intake_inbox.py` | `IntakeInboxStore.triage_awareness_batch` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 65 | `triage_awareness_item` | `src/kb/intake_inbox.py` | `IntakeInboxStore.triage_awareness` | `unexposed_store_backed` | `knowledge:reviews:write` |
| 66 | `verify_intake_mode_export` | `src/kb/intake_modes.py` | `verify_export` | `unexposed_store_backed` | `knowledge:read` |
| 67 | `verify_practice_export` | `src/kb/intake_practice.py` | `verify_practice_export` | `unexposed_store_backed` | `knowledge:read` |
| 68 | `visit_exploration_feed_item` | `src/kb/intake_exploration.py` | `IntakeExplorationStore.link_feed_item` | `unexposed_store_backed` | `knowledge:intake:write` |

## Cross-Repo Follow-Ups Outside `KrasForge/Modulo`

- **REQ-009 (`KrasForge/Noesis`):** Wire the 63 `unexposed_store_backed` tools from `src/kb/*.py` into `src/noesis/mcp/server.py` and migrate `test_intake_cross_mode_mcp_journey.py`, `test_intake_mcp_resources.py`, and `test_intake_modulo_migration.py` off `tools.knowledge_engine_mcp.intake*`.
- **REQ-010 (`KrasForge/Noesis`):** Update `Noesis/docs/subsystems/intake-modes.md` with the exact RBAC scopes from `src/noesis/mcp/auth.py` and the canonical four-enclave custody/OTLP table above.
- **Blocked artifacts:** Provide `NOESIS-3205` / Spec Section 2.2 (14 mismatches), the `ADR-0020` markdown file, and confirm whether `Noesis/src/noesis/stages/` is superseded by `src/kb/*.py` prior to WBS 1.4.
