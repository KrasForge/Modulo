# Modulo

**A self-hosted personal operating system: a small, fixed knowledge core (notes, links, tags, users) with everything else delivered as plugins and packs, and visual automations whose every run is recorded, bounded by explicit capability grants and stoppable at a signed human approval.** You use it from the browser, an Electron desktop app or an Android app, or let an AI assistant read and write the same owner-scoped workspace through an MCP server.

[![CI](https://github.com/Ikey168/Modulo/actions/workflows/ci.yml/badge.svg)](https://github.com/Ikey168/Modulo/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue)](LICENSE)
[![Self-hosted](https://img.shields.io/badge/deploy-self--hosted-informational)](#quick-start)

[See It](#see-it) · [Quick Start](#quick-start) · [Architecture](#architecture) · [Verification](#capabilities--verification) · [Benchmarks](#benchmarks) · [Limits](#limits--non-goals) · [Docs](docs/README.md)

---

## See It

![Security Audit Pack guided journey](docs/reference/images/security-audit-guided-journey.png)

*Installing the Security Audit Pack from **Marketplace → Packs** walks through a guided journey; the pack installs its plugins and Blueprints in one transaction and can be rolled back.*

```text
$ cd backend && mvn test -Dtest=ScriptSandboxContractTest
```

*The sandbox contract test runs hostile scripts (infinite loops, busy spins, deep recursion, memory balloons, prototype pollution, Java and host-global probes, oversized output) against every `ScriptSandbox` implementation and expects each to fail safely. Source: [`ScriptSandboxContractTest.java`](backend/src/test/java/com/modulo/blueprint/sandbox/ScriptSandboxContractTest.java).*

<details>
<summary>Contents</summary>

- [Why This Exists](#why-this-exists)
- [Quick Start](#quick-start)
- [Architecture](#architecture)
- [Capabilities & Verification](#capabilities--verification)
- [Benchmarks](#benchmarks)
- [Limits & Non-Goals](#limits--non-goals)
- [Testing](#testing)
- [Project Structure](#project-structure)
- [Roadmap](#roadmap)
- [Documentation, References & License](#documentation-references--license)

</details>

---

## Why This Exists

Personal software usually splits a life across a notes app, a task manager, a
budgeting spreadsheet, a reading list, a homelab wiki, a folder of automation
scripts and an AI chat window. Each holds its own data under its own rules, and
the automations that connect them run with whatever access their tokens happen
to have. Modulo keeps all of it in one owner-scoped database on a server you
run, models every domain as an installable plugin over a shared note/link
graph, and makes automation accountable: a Blueprint gets only the capabilities
you grant it, every run is recorded step by step, and a run can wait for a
signed human decision. The trade-off is operational: you host and back up the
stack yourself, and the minimum install is four services, not one binary.

| Approach / Tool | Core Mechanism | Strength | Where Modulo Differs |
| :--- | :--- | :--- | :--- |
| **Local-first Markdown vaults** | Files on disk plus client-side plugins | Plain files, huge plugin ecosystem | Server-side, owner-scoped state that syncs to web, desktop and Android; plugins persist through a versioned state API, not the client |
| **Hosted all-in-one workspaces** | Vendor-hosted blocks and databases | Zero ops, real-time collaboration | Runs on your infrastructure; local embeddings by default; untrusted code is sandboxed and third-party backend plugins run out of process |
| **Automation platforms** | Trigger → action graphs with stored credentials | Many integrations | Durable runs with step history, capability grants a Blueprint cannot widen, and signed approval steps with exportable evidence bundles |
| **Modulo** | Fixed knowledge core + plugins/packs + accountable Blueprints | One graph across every domain, self-hosted, auditable automation | You operate PostgreSQL, a sign-in provider and the backend yourself |

---

## Quick Start

### Prerequisites

- **Run it:** Docker with Compose.
- **Develop without Docker:** [mise](https://mise.jdx.dev/), which installs the
  pinned toolchain from [`.mise.toml`](.mise.toml): Temurin Java 21, Node 22,
  Python 3.14. Maven builds the backend.

### Install / Run

```bash
git clone https://github.com/Ikey168/Modulo.git && cd Modulo
docker compose up          # or: npm run start
```

| Service | URL |
| :--- | :--- |
| App (production build) | http://localhost |
| Backend API | http://localhost:8080/api |
| API docs (Swagger UI) | http://localhost:8080/swagger-ui (spec at `/api-docs`) |
| Sign-in (Dex) | http://localhost:8180 |

Sign in and the workspace opens at `/app/dashboard`. Open **Marketplace →
Packs** to install your first pack.

### Primary Interfaces

**Web, desktop and Android.** One React build serves all three clients. The
Vite dev server, running services individually, the desktop app and local
secrets are covered in
[Local development](docs/getting-started/local-development.md).

```bash
npm run start:dev          # dev stack (docker-compose.dev.yml), detached
npm run desktop:dev        # Electron shell against the dev stack
```

**AI assistant access (MCP).** [`tools/modulo_mcp`](tools/modulo_mcp/README.md)
is a stdio MCP server that reads and writes your workspace through the same
owner-scoped, version-checked API the app uses. It never touches PostgreSQL
directly.

```bash
python3 -m pip install -r tools/modulo_mcp/requirements.txt
export MODULO_BASE_URL=http://localhost:8080
export MODULO_API_TOKEN='<access token for your signed-in account>'
python3 tools/modulo_mcp/server.py   # launch from your MCP client's config
```

<details>
<summary>Common scripts and build targets</summary>

| Command | Where | Description |
| :--- | :--- | :--- |
| `docker compose up` / `npm run start` | root | Full stack, production build |
| `npm run start:dev` | root | Dev stack from `docker-compose.dev.yml` |
| `npm run build` | root | Frontend build, then `mvn clean package` for the backend |
| `npm run build:desktop` | root | Frontend build, then the Electron distributables |
| `mise run check` | root | Full acceptance gate (see [Testing](#testing)) |
| `npm run test:load`, `test:load:all` | root | k6 load suites in `k6-tests/` |
| `npm run inventory:android` | `frontend/` | Regenerate the Android parity inventory in `docs/reference/generated/android/` |
| `npm run lint:boundary:ci` | `frontend/` | Strict `@modulo/core` and pack boundary check |

Every backend and frontend configuration key and environment variable is listed in
[Configuration](docs/reference/configuration.md).

</details>

---

## Architecture

```mermaid
flowchart LR
  subgraph Clients
    web[Web app<br/>React + Vite]
    desk[Electron desktop]
    droid[Android<br/>Capacitor]
    mcp[MCP server<br/>tools/modulo_mcp]
  end
  kc[Sign-in provider<br/>OIDC + PKCE]
  api[Backend<br/>Spring Boot 3.5]
  pg[(PostgreSQL<br/>source of truth)]
  sbx[QuickJS-on-WASM<br/>sandbox]
  ext[External plugins<br/>containers, gRPC]
  opt[(IPFS · Ethereum · NATS<br/>optional)]

  web & desk & droid -->|OIDC| kc
  web & desk & droid & mcp -->|REST /api, STOMP /ws| api
  api -->|JWKS| kc
  api --> pg
  api --> sbx
  api <-.->|gRPC| ext
  api -.-> opt
```

* **Ownership:** the backend resolves the JWT's issuer and subject to a `users`
  row, and that ID is the owner in every query predicate. The owner never comes
  from request input, and "not yours" answers exactly like "not found".
* **Plugin state and sync:** plugin data lives in a versioned, server-side state
  API with optimistic version checks, never in browser storage (ESLint forbids
  `localStorage`). Changes fan out through a transactional outbox to the
  owner's STOMP queue; clients keep partitioned offline queues and reconcile by
  versioned reads.
* **Core/experience boundary:** feature and pack code may import only
  `@modulo/core`, and one pack may not import another. ESLint enforces both as
  errors in the `boundary-lint` CI job.
* **Accountable automation:** the Blueprint interpreter runs workflows as durable
  runs with step history, retries, cancellation, restart-safe schedules and dead
  letters. Approval steps suspend a run until a reviewer signs a decision.
* **Containment:** custom code runs in a fresh QuickJS-on-WASM instance per run
  with no host imports, a 32 MiB memory cap, a wall-clock timeout and an output
  cap. Third-party backend plugins never load into the core JVM; each runs as
  its own container behind gRPC. IPFS, Ethereum, NATS and external plugins
  degrade cleanly when absent.

Deep-dive design notes: [`docs/architecture/`](docs/architecture/README.md) and
the binding [decision log](docs/architecture/decisions.md).

---

## Capabilities & Verification

* **Notes and knowledge:** Markdown with `[[wiki links]]`, backlinks, typed
  properties, frontmatter, saved query views, a knowledge graph, local-embedding
  semantic search, accept/reject link suggestions, and Ask Modulo, which answers
  only with cited sentences quoted from your notes.
* **Plugins and packs:** about 130 plugins and 37 domain packs (finance,
  research, career, health, homelab, TTRPG, threat intelligence and more), with
  Pack Manifest v2 transactional install, upgrade and rollback, and Pack Studio
  for authoring. See the [pack catalog](docs/reference/pack-catalog.md).
* **Blueprints and the Execution Center:** a visual trigger → action → logic
  editor with capability grants, autonomy levels (manual, supervised,
  autonomous), webhooks, schedules and custom WASM nodes.
* **Approvals and evidence:** reviewer inbox, resumable approval nodes, signed
  decisions and portable, verifiable evidence bundles.
* **Marketplace Trust Center:** digest-pinned signature, SBOM, scan and publisher
  evidence before install; upgrades that add permissions require consent again.
* **Connected systems:** Noesis information intake (all ten modes), Praxis task
  submission with live progress, Gmail newsletters, optional Ethereum/IPFS
  anchoring. Noesis and Praxis credentials stay on the server.
* **Clients:** web, Electron and Android (phone and tablet) with an offline
  cache, share-to-Modulo and local reminders.

<details>
<summary>Verification matrix (CI gates)</summary>

| Capability / Module | Verified By | Notes |
| :--- | :--- | :--- |
| Backend build, unit and integration tests, coverage | `ci.yml` → `build`; `mise run check-backend` | `mvn -B verify` with the coverage gate |
| `@modulo/core` and pack boundaries | `ci.yml` → `boundary-lint` | ESLint `error`; per-pack overrides generated in `frontend/.eslintrc.boundary.cjs` |
| Frontend types, unit tests, strict production build | `ci.yml` → `frontend`; `mise run check-frontend` | Vitest; `build:strict` |
| WASM node ABI | `ci.yml` → `wasm-node-examples`; `mise run check-wasm` | Rebuilds the AssemblyScript and Rust examples and byte-compares them with the test fixtures |
| Script sandbox containment | `ScriptSandboxContractTest` | Loops, busy spins, deep recursion, memory balloons, host globals, prototype pollution, output limit |
| Praxis client against a real host | `ci.yml` → `praxis-host` | `scripts/praxis-host-it.sh` |
| Android parity and accessibility | `android-debug`, `android-emulator`; `android-release.yml` | Generated evidence in `docs/reference/generated/android/` |
| Approval signatures and accessibility | `approval-signatures.yml`, `approval-accessibility.yml` | |
| Plugin state acceptance | `state-acceptance.yml` | |
| Edge authorization policy | `policy-ci.yml` | Rego policies for the optional Envoy + OPA overlay |
| Pack assets | `pack-assets.yml` | |
| Builds, secrets and scanning | `docker-build.yml`, `multiarch-build.yml`, `secret-scanning.yml`, `owasp-zap.yml` | See [releases and supply chain](docs/operations/releases-and-supply-chain.md) |
| Incident-response docs | `scripts/verify-*.py` | Required headings in `docs/security/incident-response.md` |

A single `Required checks` job in `ci.yml` fails unless every validation job
succeeds.

</details>

---

## Benchmarks

Modulo does not yet publish measured performance numbers. The load suites and
their thresholds exist, but the checked-in baseline
([`k6-tests/baselines/performance-baselines.json`](k6-tests/baselines/performance-baselines.json))
is a placeholder awaiting real data. The thresholds below are the targets the
suites assert, not results.

Run them against a local stack with `npm run test:load:all` (requires
[k6](https://k6.io/)). CI does not run them. It does run a
[latency gate](docs/operations/observability.md#latency-gate) with 100,000 notes and 10,000
inbox cards: p95 below 180 ms for reads and 450 ms for writes.

| Workload / Metric | Threshold | Suite |
| :--- | :--- | :--- |
| Read latency, p95 | < 200 ms SLO (regression suite asserts < 180 ms) | `performance-regression-test.js` |
| Write latency, p95 | < 500 ms SLO (regression suite asserts < 450 ms) | `performance-regression-test.js` |
| Sync latency, p95 | < 1000 ms SLO | `sync-operations.js` |
| WebSocket latency, p95 | < 200 ms SLO | `websocket-operations.js` |
| Authorization overhead (Envoy + OPA vs. direct), p95 | < 20 ms | `k6-tests/authz-performance.js` |
| OAuth login, p95 | < 1000 ms | `k6-tests/authz-performance.js` |

Scenario design and failure-injection cases: [`docs/reference/generated/authz-benchmark.md`](docs/reference/generated/authz-benchmark.md)
and [`k6-tests/README.md`](k6-tests/README.md).

---

## Limits & Non-Goals

* **Not a hosted SaaS:** Modulo is built by its owner for their own use on their
  own infrastructure, whose documentation is private. It supports multiple users
  with strict per-owner isolation, but there is no hosted offering, billing or
  shared-tenant administration.
* **Minimum footprint:** backend, PostgreSQL, an OpenID Connect provider and the web app. There is
  no single-binary or embedded-database mode.
* **Remote AI is opt-in and narrow:** semantic search and Ask Modulo use a local
  embedding provider. Note text reaches a remote model only through the AI
  Summary plugin and the Blueprint summarization node, and only after you
  configure an API key. Ask Modulo is extractive: when no note supports an
  answer it says so instead of generating one.
* **Sandbox limits are hard:** a script that exceeds the 32 MiB memory cap, the
  wall-clock timeout or the output cap fails (output is truncated); it is not
  retried with more resources.
* **Praxis is lightly exercised:** the Praxis client is tested against Praxis's
  `fake` executor only (see [Roadmap](#roadmap)).
* **No real-time co-editing:** sync is versioned and server-authoritative.
  Workspace documents get a record-level three-way merge; a field changed
  differently on both sides is kept as a conflict for review, never resolved by
  clock.

<details>
<summary>Platform and compatibility caveats</summary>

- **Clients:** web, Electron and Android. There is no iOS build.
- **Offline:** an edit is "saved" once committed to the local queue and is
  authoritative only once the server accepts it with a version check.
- **Schema:** Flyway migrations are additive and numbered; shipped migrations
  are never edited.
- **Optional services:** if IPFS, Ethereum anchoring, NATS or an external plugin
  is missing or down, the backend logs it, skips the feature and keeps serving
  notes.

</details>

---

## Testing

```bash
mise run check                                  # full acceptance gate: repository, frontend, backend, WASM fixtures, infrastructure

cd frontend && npx vitest run                   # all frontend unit tests (or a directory: npx vitest run src/core/)
cd frontend && npm run typecheck
cd backend  && mvn -q test -Dtest=ClassName     # named backend test classes
```

CI runs the backend reactor with its coverage gate, strict boundary lint,
frontend type/unit/production-build checks, a byte-exact rebuild of the WASM
example nodes, Android debug and emulator jobs, and a Praxis host integration
test, then fails the build unless every job succeeds.

---

## Project Structure

```text
Modulo/
├── frontend/          # React 18 + TypeScript app (Vite, Vitest, Playwright)
│   └── src/
│       ├── core/      #   @modulo/core — the only API feature code may use
│       ├── features/  #   workspace shell, notes, blueprint, executions, approvals, packs, knowledge, …
│       └── packs/     #   one folder per domain pack; packs may not import each other
├── backend/           # Spring Boot 3.5 / Java 21: REST, STOMP, gRPC, Blueprint interpreter, workflow engine
├── shared/            # pack manifests and approval canonicalization shared by both sides
├── desktop/           # Electron shell (standalone package)
├── mobile/            # Android app (Capacitor) and device testing
├── plugin-contract/   # external-plugin contract
├── services/          # supporting services, e.g. the out-of-process script sandbox plugin
├── examples/          # example WASM Blueprint nodes (AssemblyScript, Rust)
├── tools/             # MCP server for Modulo
├── k6-tests/          # load, stress and authz performance suites
├── smart-contracts/   # Solidity contracts (Hardhat) for optional anchoring
└── docs/              # architecture, features, operations, reference — start at docs/README.md
```

---

## Roadmap

All planned epics are closed. None of the candidates below is scheduled; each
becomes committed work only once it has an issue with acceptance criteria. See
[docs/project/roadmap.md](docs/project/roadmap.md).

* [ ] **Praxis hardening** — exercise real executors, check SSE reconnect and
  cursor durability under failure, and route Praxis approvals into Modulo's own
  approval inbox and Execution Center.
* [ ] **Verifiable revision history** — a per-revision hash chain with diff,
  restore and a verification view, beyond today's single-content anchoring.
* [ ] **Public digital garden** — publish a selected set of notes as an indexed,
  content-addressed site instead of sharing one note at a time.
* [ ] **Content-derived tag suggestions** — accept/reject tag suggestions to match
  the shipped semantic link suggestions.

---

## Documentation, References & License

* **Docs:** [`docs/README.md`](docs/README.md) — start with the
  [overview and glossary](docs/getting-started/overview.md); features
  ([workspace](docs/features/workspace.md), [knowledge](docs/features/knowledge.md),
  [Blueprints](docs/features/blueprints.md),
  [workflows and approvals](docs/features/workflows-and-approvals.md),
  [plugins](docs/features/plugins.md), [packs](docs/features/packs.md),
  [integrations](docs/features/integrations.md),
  [mobile and desktop](docs/features/mobile-and-desktop.md)); and
  [deployment](docs/operations/deployment.md).
* **References / Lineage:** design rationale is recorded in the
  [decision log](docs/architecture/decisions.md). Sibling systems: **Noesis**
  (research and knowledge intake) and **Praxis** (task execution), for which
  Modulo is the user-facing front end.
* **Contributing and security:** read [CONTRIBUTING.md](CONTRIBUTING.md) before
  opening a pull request; report vulnerabilities privately as described in
  [SECURITY.md](SECURITY.md).
* **License:** Licensed under the [MIT License](LICENSE).
