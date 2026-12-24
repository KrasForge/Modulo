---
type: architecture
title: "Architecture"
description: "The parts of Modulo, which process they run in, and the path of a request."
tags: ["architecture", "backend", "request-flow"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-f76743577d4cd62466e80baf
    resource: repo://backend/src/main/java/com/modulo/blueprint/execution/WorkflowScheduler.java
  - id: openwiki-source-8dc4f96fa6eba19dc86372a2
    resource: repo://backend/src/main/java/com/modulo/config/SecurityConfig.java
  - id: openwiki-source-97ae9adf7f31e5151e176dc2
    resource: repo://backend/src/main/resources/application.properties
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Architecture

```mermaid
flowchart LR
  C["Browser, Electron, Android"] -- "REST, STOMP" --> B["Backend (Spring Boot)"]
  C -- "sign-in" --> O["OpenID Connect provider"]
  B --> P[("PostgreSQL")]
  B --> F["Attachment directory"]
  B -- "gRPC" --> X["External plugins"]
  B -- "Unix socket" --> W["JAR plugins in a sandbox"]
  B -. "optional" .-> S["Noesis, Praxis, Metron, IPFS, blockchain"]
```

There is one backend and one database. Everything on the dotted line can be missing.

| Part | Technology | Folder |
| --- | --- | --- |
| Backend | Java 21, Spring Boot 3.5, Hibernate 6, Flyway | `backend/` |
| Frontend | React 18, TypeScript, Vite 6 | `frontend/` |
| Desktop | Electron around the same frontend | `desktop/` |
| Android | Capacitor around the same frontend | `mobile/app/` |
| Plugin contract | gRPC definitions as a Maven module of its own | `plugin-contract/` |
| Script sandbox | The first external plugin | `services/script-sandbox-plugin/` |
| MCP server for agents | Python | `tools/modulo_mcp/` |
| Contracts | Solidity, only for anchoring | `smart-contracts/` |

## Backend packages

One package holds one feature: its controller, service, storage and types.

| Package | Does |
| --- | --- |
| `note`, `tag`, `link`, `attachment`, `task`, `user` | The core data |
| `state` | [Plugin state](data-and-state.md#plugin-state), its grants and delivery, the Gmail connection |
| `blueprint` | Interpreter, runs, schedules, sandbox, approvals |
| `inbox`, `evidence`, `agents` | Cards of other systems, evidence for claims, proposals of agents |
| `plugin`, `pack` | Plugin tiers, submissions, Trust Center, packs |
| `integrations`, `banking`, `remote` | Clients of other systems |
| `knowledge`, `garden`, `cti` | Search and answers, public website, threat intelligence |
| `security`, `config`, `filter`, `aspect` | Identity, limits, headers, tracing |

## A request

1. `DatabaseOwnerFilter` runs before everything that could open a database connection. It notes who asks.
2. The security chain checks the token. There is no session.
3. The controller finds the account of the token through `AuthenticatedUserService`.
4. The service filters by that owner. PostgreSQL checks the owner a second time.
5. Changes to notes and plugin state are sent to the owner's other clients over STOMP.

Requests run on virtual threads. So code that waits for a disk or the network must not hold a `synchronized` block meanwhile.
See [ADR 0010](decisions.md#adr-0010).

## Limits of the design

- One person owns each record. There are no organizations, and `personal` is the only workspace.
- The backend is one unit. The caches are in memory and belong to one instance.
- Only one instance runs the schedules at a time. Another takes over if it stops.
