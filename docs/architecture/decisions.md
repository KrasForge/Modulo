---
type: decision log
title: "Architecture decisions"
description: "The binding decisions with their original numbers, the reason for each, and what follows for a change."
tags: ["decisions", "adr", "boundary", "sandbox"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-855eee8a8d18bdd7c69452fa
    resource: repo://backend/src/main/java/com/modulo/attachment/AttachmentService.java
  - id: openwiki-source-78a1953e0f602bb1fcaaa73e
    resource: repo://backend/src/main/java/com/modulo/blueprint/approval/ApprovalService.java
  - id: openwiki-source-982b90301edf92d10ddd3837
    resource: repo://backend/src/main/java/com/modulo/blueprint/wasm/WasmModuleValidator.java
  - id: openwiki-source-52db418c0856e3b0b115b4e2
    resource: repo://backend/src/main/java/com/modulo/plugin/event/PluginEventBridge.java
  - id: openwiki-source-40756337da3b09f3e0b310ab
    resource: repo://frontend/.eslintrc.cjs
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Architecture decisions

These decisions are binding until a new one replaces them. To reverse one, add an entry that names it. Do not rewrite the old one.
Numbers stay as they are, and code comments link to them. Number 0009 was given twice, so there is a 0009a and a 0009b. The
complete original texts are in Git, before the commit "docs: remove the old documentation".

## ADR 0001

**Keys for encrypted sharing come from a wallet signature.** The user signs a fixed message. Its hash is the secret key
(X25519) that opens shared notes.

- Reason: MetaMask's own encryption calls are deprecated and work in no other wallet.
- The message has a version. Changing it changes the keys of every user.
- A wallet that signs the same message differently each time cannot open old shares.
- Code: `frontend/src/features/workspace/crypto/recipientKeys.ts`, `keyRotation.ts`

## ADR 0002

**Notes, links, tags and users stay types of the core.** They are not registered by plugins, and the core does not become a graph
without types.

- Reason: nodes such as `trigger.note.saved` and the capability checks mean something only because the core knows these types.
- A change that moves these types into plugins is refused. It needs a new decision and a second real user of the generalization.
- Code: `frontend/src/core/types.ts`, `frontend/src/features/blueprint/nodeCatalog.ts`

## Core experience boundary

**Decision B2: feature code reaches notes, links, tags and the graph only through `@modulo/core`.** These imports are blocked:
`features/workspace/workspaceApi`, `features/workspace/types` and `features/workspace/useWorkspaceData`.

- Reason: otherwise nobody can tell the contract of the core from the details of one screen.
- `src/core` itself is exempt. Marketplace code is not covered.
- Checked by ESLint and the CI job `boundary-lint`. See [Frontend](frontend.md#core-boundary).

## ADR 0003

**Compiled modules in Blueprints are raw WebAssembly without imports.** Exports: `memory`, `alloc` and `execute`. Limits: 512 KiB
of module, 32 MiB of memory, two seconds.

- Reason: every common compiler can produce this, and it can be checked by a machine. A module has no rights, so it needs no
  signature.
- If a real module needs more than 512 KiB, store modules by digest. Do not raise the limit.
- Contract: [WASM modules and scripts](../reference/wasm-node-abi.md)

## ADR 0004

**Third-party plugins run as workloads of their own, never in the process of the core.** The pod is the boundary: its own account,
no network except to the core and the broker, limits, read-only disk.

- Reason: a scan of a JAR is a guess, and one escape inside the process would own everything.
- The contract is gRPC and only grows. Events may go over NATS, which is off by default. Delivery is at most once.
- The core never waits for a plugin that is down.
- Since issue #45, uploaded first-party JARs do not run in the core process either.
- Guide: [Plugins](../features/plugins.md)

## ADR 0005

**Screens are built from the view kit.** `features/workspace/viewkit` is one layer between the basic components in `@/ui` and the
screens.

- Reason: the same parts had been written many times, with different behaviour. Deletions happened without a question.
- `ConfirmDelete` needs the name of the item. `Field` needs a visible label. Records open for reading, and editing is a separate step.
- `houseStyle.test.ts` enforces it. Its list of exceptions may only get shorter.

## ADR 0006

**Dates, editing and keyboard work the same everywhere.** Its part about storage in the browser is replaced by 0008 and 0009a.

- A day is the user's local day. Points in time are complete UTC timestamps.
- A failed save is not an edit: the editor stays open with the draft.
- New records are drafts until saved. Ctrl or Cmd with Enter saves.

## ADR 0007

**Edits of a note are not lost.** The recovery journal of the original decision is retired.

- The editor saves 900 ms after the last change, with one queue for each note.
- Up to 100 earlier versions of a note are kept. The trash hides a note and does not delete it.
- Restoring checks all references first. It fills gaps, and replacing is a separate choice.

## ADR 0008

**Plugins keep their data in PostgreSQL as versioned documents.** One record belongs to an owner, a workspace, a namespace and a key.

- Every write names the version it expects. A stale write gets `409` with the current record. No clock decides.
- Versions continue after a deletion, so an old writer cannot overwrite a new record.
- The namespace is the plugin's ID. In the browser this is a rule of the API and no isolation, because all plugins share the page.
- Not for signed approvals, traces, notes or identities. Those have tables of their own.
- Reference: [Plugin state](data-and-state.md#plugin-state)

## ADR 0009a

**Android uses the same frontend, packaged with Capacitor.** All plugins are in the package. Nothing is loaded from the server at start.

- Sign-in opens in the system browser. The refresh token is encrypted with a key of the Android Keystore.
- Each client has a queue for edits without a connection: IndexedDB, or SQLite on Android.
- `localStorage` is only read by the migration of old data. ESLint enforces that.
- Guide: [Mobile and desktop](../features/mobile-and-desktop.md)

## ADR 0009b

**An approval is a decision about one request in one attempt of one run.** It gives no general rights.

- Reason: a simple "approved" mark can be reused, given by the requester, or applied to a Blueprint that changed since.
- The reviewer must be another person than the requester. This cannot be switched off.
- When a decision is written, everything is checked again. Expiry is a result of its own and never an approval.
- Guide: [Workflows and approvals](../features/workflows-and-approvals.md)

## ADR 0010

**Java 21, virtual threads, and attachments as files.**

- Scheduled work keeps ordinary threads. Otherwise one slow task would stop the others.
- No `synchronized` around input or output. Use a `ReentrantLock`.
- There is no SDK of a cloud vendor in this repository. An attachment that is still in Azure answers `410 Gone`.
- The database pool, not a thread pool, now limits how many requests run at once.

## ADR 0011

**PostgreSQL checks the owner as well.** The filters in Java stay.

- Reason: one forgotten filter would show one person's rows to another, and nobody would notice.
- The owner is set on the connection when it leaves the pool. A setting for each transaction would miss statements outside of one.
- A new table with an owner needs a policy in its migration, or a reason in `OwnerIsolationTest`.
- Details: [Row-level security](security-model.md#row-level-security)

## ADR 0012

**Legacy in-app Blueprint execution is retired; workflows run in Praxis (`ProcessGraph` v2) and Techne profiles via the transactional `domain_events` outbox.** Supersedes **ADR 0003** and updates the trigger justification in **ADR 0002** (while keeping notes, links, tags and users as core types of `@modulo/core`).

- Reason: running arbitrary graphs, QuickJS-on-WASM scripts (`quickjs4j`), and raw WebAssembly modules (`chicory`) inside Modulo duplicated the sandboxed orchestration, lease fencing, and receipt verification that **Praxis** and **Techne** already provide across the KrasForge system (`MODULO-203`, issue #64).
- **ADR 0002 update:** Notes, links, tags and users remain core types of `@modulo/core` because the owner-scoped PostgreSQL `domain_events` outbox (`V46__Domain_events.sql`, `DomainEvents`) emits signed `praxis.event.v1` envelopes (`modulo.note.saved`, `modulo.link.created`, `modulo.capture.created`, `modulo.ledger.imported`, `modulo.gate.resolved`) and enforces typed core capabilities, replacing in-JVM `trigger.note.saved` Blueprint handlers.
- **ADR 0003 superseded:** `backend/src/main/java/com/modulo/blueprint/`, `services/script-sandbox-plugin/`, `quickjs4j`, `chicory`, and `frontend/src/features/blueprint/editor/` are removed. `NoLegacyExecutionTest` enforces that no Blueprint runtime, script evaluator, or direct model call remains in `backend/src/main/`.
- **Continuity and archival:** Applied Flyway migrations and historical `workflow_runs` / `approval_*` tables stay intact and read-only queryable (`/api/workflow-runs`). Ed25519 approval receipts (`ADR 0009b`, `ReportReviews`), offline evidence bundle verification (`scripts/verify-evidence-bundle.py`), and migration/archive tools (`tools/blueprint_migrator/`, `tools/legacy_runs/`) remain supported.
- **Code:** `backend/src/main/java/com/modulo/events/DomainEvents.java`, `backend/src/main/java/com/modulo/integrations/praxis/PraxisEventDeliveries.java`, `backend/src/test/java/com/modulo/NoLegacyExecutionTest.java`

## ADR 0013

**Every Modulo plugin is classified along four orthogonal axes (`archetype`, `hub`, `storage`/`max_exposure`, and `runtime`) declared in a mandatory `modulo.plugin-v1` manifest (`plugin.manifest.json`) and enforced fail-closed at build time and startup.** Complements **ADR 0002**, **ADR 0004**, **ADR 0005**, **ADR 0008**, **ADR 0011**, and **ADR 0012**.

- **Seven closed archetypes:** Every plugin declares exactly one `archetype` (`surface`, `block`, `card`, `bridge`, `ingest`, `publish`, `hook`). Capabilities are checked against a closed fail-closed Archetype-to-Capability matrix: only `bridge` may declare `mtls.engine_rpc`, only `publish` may declare `export.static_bundle` / `export.tlp_feed`, only `card` may declare `inbox.emit_signed_decision`, only `block` may declare `ui.markdown_fence`, only `surface` may declare `ui.hub_panel` / `ui.viewkit_canvas`, and `hook` plugins remain non-Turing-complete event-to-outbox routers.
- **6-Hub Desktop Rail alignment:** UI-facing plugins mount strictly into one of the six canonical hubs (`time_tasks`, `inbox`, `work_missions`, `knowledge`, `media`, `life`), while headless `bridge` and `hook` plugins declare `hub: "platform"`. Navigation and Off-Hours Focus Lens visibility are generated deterministically from manifests.
- **State and custody ceilings:** Every plugin declares `storage` (`stateless_projector`, `core_typed`, `plugin_state_v1`, or ADR-gated `isolated_schema`) and `max_exposure` (`public_eligible`, `personal_private`, or `tlp_restricted`). Notes and `plugin_state` owned by `personal_private` or `tlp_restricted` plugins are structurally barred from `GET /api/garden/site.zip`, and TLP levels are strictly monotonic (`CLEAR < GREEN < AMBER < AMBER+STRICT < RED`).
- **Trust & execution tier:** `core` is never a plugin runtime. Plugins run as `first_party` or `sandboxed_kata` (`Oikos` Kata micro-VM `kata-clh`). `sandboxed_kata` workloads require digest-pinned signed OCI images, zero host mounts, zero direct PostgreSQL credentials (`isolated_schema` forbidden), zero `mtls.engine_rpc`, and zero raw egress beyond explicitly allowlisted `oikos_egress_fetch` domains.
- **Specification & code:** [ADR 0013 full specification](adr-0013-plugin-taxonomy.md), `shared/plugins/modulo.plugin-v1.json`, `backend/src/main/java/com/modulo/plugin/manifest/PluginTaxonomyValidator.java`, `frontend/src/features/workspace/plugins/pluginTaxonomy.ts`, `frontend/scripts/modulo-plugin-lint.mjs`
