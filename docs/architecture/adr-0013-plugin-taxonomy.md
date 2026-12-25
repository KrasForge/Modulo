---
type: architecture-decision-record
adr: "0013"
title: "Modulo Plugin Taxonomy & Extension Contract (ADR-0013)"
status: Accepted
tags: ["adr", "plugins", "taxonomy", "security", "custody", "kata"]
---

# ADR-0013: Modulo Plugin Taxonomy & Extension Contract

**Status:** Accepted (`ADR-0013`, complementing `ADR 0002`, `ADR 0004`, `ADR 0005`, `ADR 0008`, `ADR 0011`, and `ADR 0012`)  
**Scope:** `shared/plugins/`, `backend/src/main/java/com/modulo/plugin/`, `backend/src/main/java/com/modulo/garden/`, `frontend/src/features/workspace/plugins/`  
**Execution & Isolation Substrate:** `Oikos` Kata micro-VMs (`kata-clh` for untrusted plugins), PostgreSQL 16 RLS (`ADR 0011`), `Praxis` `:8443` transactional outbox (`ADR 0012`)

---

## 1. Context & Core Principle

`Modulo`'s plugin directory grew across UI views, Markdown renderers, Reviewer Inbox handlers, engine connectors, and legacy in-JVM Blueprints. Without a strict structural taxonomy, plugins risk drifting into monolithic "mini-apps" that simultaneously own custom PostgreSQL tables, poll external HTTP endpoints, render bespoke chrome, and bypass `ADR 0002` core primitives (`Note`, `Link`, `Tag`, `User`).

`ADR-0013` eliminates plugin sprawl by separating **how a plugin mounts into `Modulo`** from **which hub it serves**, **what state/custody boundary it touches**, and **what trust tier executes it**. Every plugin in `Modulo` is classified along **four orthogonal axes** declared in a mandatory `plugin.manifest.json` (`modulo.plugin-v1`) validated at build time (`modulo-plugin-lint`) and at backend startup/registration (`PluginTaxonomyValidator`).

---

## 2. The Four-Axis Plugin Taxonomy

### Axis 1: Seven Closed Extension Archetypes (*How* It Plugs In)

Every plugin MUST declare **exactly one** primary `archetype`. A feature requiring both ingestion and a hub UI MUST split into separate auditable plugins communicating through `@modulo/core` or the `Praxis` outbox.

| Archetype | Mount Point in `Modulo` | Allowed Responsibilities | Hard Prohibition |
| :--- | :--- | :--- | :--- |
| **`surface`** | Full workspace view or split pane inside one of the 6 Hubs (`viewkit`) | Presentation, interactive filtering, canvas rendering, triggering outbox actions | Zero direct external HTTP scraping; zero background polling loops; zero `mtls.engine_rpc` or `export.*` |
| **`block`** | Fenced code block or inline widget inside a Markdown note | Pure, deterministic rendering from note body or signed read-only engine receipt | Zero side-effecting writes on render; zero browser network calls; zero `mtls.engine_rpc` or `export.*` |
| **`card`** | Actionable decision card inside **Hub 2: Inbox** (`Alt+2`) | Rendering structured diff/evidence payloads; emitting signed Ed25519 `modulo.approval.decision.v1` receipts | Cannot mutate external engines directly; must emit decision via `Modulo` approval ledger / outbox |
| **`bridge`** | Backend typed client adapter to a sibling Aristoteles engine | Stateless mTLS RPC proxy, read-only projection, and idempotent outbox delivery | Never duplicates an engine's authoritative dataset into `Modulo` PostgreSQL (`storage` must be `stateless_projector`) |
| **`ingest`** | Bounded importer into `@modulo/core` or account-scoped CTI | Validated, idempotent creation of `Note`/`Link`/`Tag`/CTI objects with monotonic TLP enforcement | Cannot lower TLP levels; cannot bypass `ADR 0008` `expectedVersion` / `Idempotency-Key` |
| **`publish`** | Outbound deterministic exporter / compiler | Packaging notes or CTI objects into static bundles, feeds, or encrypted capsules | **Fail-closed** against `TLP:RED`, `engagement_airgap`, `personal_private`, and `owner_private` custody leaks |
| **`hook`** | Declarative event-to-outbox router *(Replaces legacy Blueprints, `ADR 0012`)* | Matching owner-scoped domain events and enqueueing idempotent `Praxis` triggers | **Non-Turing-complete:** zero loops, zero arbitrary JS/WASM scripting, zero `ui.*`, zero `mtls.engine_rpc` |

### Axis 2: Functional Hub Alignment (*Where* It Lives for the Operator)

| Hub ID | Desktop Rail Slot | Frontend Mode ID | Scope & Mounted Plugins | Focus Lens (`Off-Hours`) Behavior |
| :--- | :--- | :--- | :--- | :--- |
| **`time_tasks`** | `1. Time & Tasks` (`Alt+1`) | `time-tasks` | Planner daily notes, tasks, habits, reminders, scheduled `Praxis` run windows | Visible (personal tasks only) |
| **`inbox`** | `2. Inbox` (`Alt+2`) | `inbox` | Personal captures + all `card` plugins. **Sole numeric badge.** | Filters strictly to personal captures / off-hours-visible cards |
| **`work_missions`** | `3. Work & Missions` (`Alt+3`) | `work` | Engineering/creative workspaces, `Praxis` launcher, `security.cti_workbench`, `engineering.*` surfaces | Hides engineering/Praxis queues; keeps creative workspaces |
| **`knowledge`** | `4. Knowledge` (`Alt+4`) | `knowledge` | Wiki notes, `noesis-evidence` blocks, `CHORAVP1` Graph Explorer, `Askesis` drills, `Public garden` | Visible |
| **`media`** | `5. Media` (`Alt+5`) | `media` | Pure leisure packs (music, films/TV, fiction, games). Zero FSRS or `Noesis` debt. | Visible |
| **`life`** | `6. Life` (`Alt+6`) | `life` | `health-training`, `finance` + `Metron` `personal_ledger` view, `home-inventory`, `Recovery` | Visible |
| **`platform`** | *(Headless / System)* | `platform` | `bridge` and `hook` plugins with no top-level navigation slot | Always active (background/outbox) |

### Axis 3: State & Custody Contract (*What* Data It Touches)

1. **`storage`:**
   - `stateless_projector` (preferred default): owns zero PostgreSQL tables; renders live through a registered `bridge`.
   - `core_typed`: reads/writes exclusively via `@modulo/core` typed primitives respecting `expectedVersion` (`409`).
   - `plugin_state_v1`: bounded versioned JSON documents in RLS-protected `plugin_state` (`ADR 0008`).
   - `isolated_schema` (restricted — requires ADR & `owner_isolation_verified: true`; forbidden for `sandboxed_kata`).
2. **`max_exposure`:**
   - `public_eligible`: safe for `Public garden` (`site.zip`) or `TLP:CLEAR` exports if the individual note is marked public.
   - `personal_private`: owner-only; **structurally barred** from `Public garden` export.
   - `tlp_restricted`: enforces monotonic TLP ceilings (`CLEAR < GREEN < AMBER < AMBER+STRICT < RED`) and blocks unredacted export of `engagement_airgap` or `TLP:RED` records.

### Axis 4: Trust & Execution Tier (*How* It Is Isolated)

- **`core`** is **not a plugin** runtime and is rejected in `plugin.manifest.json`.
- **`first_party`**: signed KrasForge module inside Modulo JVM / frontend bundle; uses scoped `bridge` mTLS tokens or `@modulo/core`.
- **`sandboxed_kata`**: third-party or experimental plugin inside an `Oikos` Kata micro-VM (`kata-clh`) requiring digest-pinned signed OCI images (`@sha256:...` + signature attestation), zero host mounts, zero direct PostgreSQL credentials (`isolated_schema` forbidden), zero `mtls.engine_rpc`, and zero raw egress (allowlisted `oikos_egress_fetch` FQDNs only if explicitly granted).

---

## 3. Archetype-to-Capability Matrix (Fail-Closed)

| Capability | `surface` | `block` | `card` | `bridge` | `ingest` | `publish` | `hook` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `ui.hub_panel` / `ui.viewkit_canvas` | Allow | Deny | Deny | Deny | Deny | Deny | Deny |
| `ui.markdown_fence` | Deny | Allow | Deny | Deny | Deny | Deny | Deny |
| `inbox.emit_signed_decision` | Deny | Deny | Allow | Deny | Deny | Deny | Deny |
| `inbox.enqueue_card` | Allow | Deny | Deny | Allow | Allow | Deny | Allow |
| `core.note.read` / `core.note.open` | Allow | Allow | Allow | Deny | Allow | Allow | Deny |
| `core.note.stage_draft` | Allow | Deny | Deny | Deny | Allow | Deny | Deny |
| `outbox.enqueue_praxis_trigger` | Allow | Deny | Allow | Allow | Deny | Deny | Allow |
| `mtls.engine_rpc` | Deny | Deny | Deny | Allow | Deny | Deny | Deny |
| `export.static_bundle` / `export.tlp_feed` | Deny | Deny | Deny | Deny | Deny | Allow | Deny |
| `oikos_egress_fetch` | Deny | Deny | Deny | Deny | Allow | Allow | Deny |

---

## 4. Enforcement & Verification Gates

1. **`shared/plugins/modulo.plugin-v1.json`** — Canonical JSON Schema enforcing all four axes and the fail-closed capability matrix.
2. **`modulo-plugin-lint`** (`frontend/scripts/modulo-plugin-lint.mjs` + `PluginTaxonomyValidator.java`) — Validates all `shared/plugins/**/plugin.manifest.json` manifests at CI and startup and builds the 6-Hub Navigation & Off-Hours Focus Lens registry.
3. **`EngineBridgePolicy`** — Enforces that only registered `archetype = bridge` (`platform.bridge_*`) first-party plugins may hold `mtls.engine_rpc` or invoke sibling engines (`noesis`, `chora`, `praxis`, `metron`, `basanos`, `morphe`).
4. **`PublicGardenCustodyTest`** — Sabotage gate verifying notes and `plugin_state` owned by `personal_private` or `tlp_restricted` plugins fail closed and 100% are omitted from `GET /api/garden/site.zip`, and TLP downgrades are rejected.
5. **`SandboxedKataAdmissionGuard`** — Admits `sandboxed_kata` workloads only with pinned signed OCI digests, zero host mounts, zero PostgreSQL credentials, zero `mtls.engine_rpc`, and zero raw egress.
