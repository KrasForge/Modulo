# Integrations

This page covers Modulo's connections to external systems: the Noesis
Information Intake bridge and record links, the Praxis control plane, the
Gmail newsletter connector, bank connections, the bank ledger from Metron,
blockchain anchoring and IPFS, attachment storage
for attachments, and the gRPC plugin service. Each section says what the
integration does, how an administrator configures it, and what it deliberately
does not do.

Configuration keys are collected in [Configuration](../reference/configuration.md);
secrets handling and identity are described in the
[security model](../architecture/security-model.md). Server-side service
adapters used by Android and the browser (`/api/remote`) are covered in
[Mobile and desktop](mobile-and-desktop.md#server-side-service-adapters).

## Noesis Information Intake

The **Information Intake** plugin (`information-intake`) runs the ten
information-intake modes against a Noesis Knowledge Engine. The browser calls
Modulo's facade `/api/integrations/noesis/intake` (`GET /preflight`,
`POST /call`); the backend opens a new authenticated Noesis Streamable HTTP MCP
session per request. **The browser and the phone never receive a Noesis
token.** Code:
[`NoesisIntakeBridge`](../../backend/src/main/java/com/modulo/integrations/noesis/NoesisIntakeBridge.java),
[`noesisIntakeApi.ts`](../../frontend/src/features/workspace/plugins/builtins/noesisIntakeApi.ts),
and the `Noesis*View.tsx` views in
[`plugins/builtins/`](../../frontend/src/features/workspace/plugins/builtins/).
The separate Noesis Daily Brief Blueprint plugin is an unrelated, read-only
input.

### Configure the bridge

| Setting | Meaning |
| --- | --- |
| `NOESIS_INTAKE_MCP_URL` (`noesis.intake.mcp-url`) | The Noesis `/mcp` endpoint. HTTPS is required except for loopback HTTP |
| `NOESIS_INTAKE_CREDENTIALS_FILE` (`noesis.intake.credentials-file`) | Server-only JSON file mapping Modulo user IDs to Noesis bearer tokens |

```json
{"1":{"token":"the-per-user-noesis-bearer-token"}}
```

- Keys are Modulo's authenticated numeric user IDs. Give the file owner-only
  permissions (`chmod 600`); a file readable by others is refused
  (`NOESIS_CREDENTIALS_INSECURE`). It is limited to 256 KiB.
- Modulo picks the token only from the authenticated user ID, never from a
  request argument.
- The bridge does not follow redirects or use environment proxies. Responses
  are capped at 8 MiB. Only an allowlisted set of intake and decision tools can
  be called (`NoesisIntakeBridge.TOOLS`); anything else is
  `NOESIS_TOOL_UNSUPPORTED`.
- Errors are explicit: `NOESIS_NOT_CONFIGURED`, `NOESIS_CONFIG_INVALID`,
  `NOESIS_CREDENTIALS_UNAVAILABLE`, `NOESIS_USER_NOT_MAPPED`.

On the Noesis side, configure `NOESIS_MCP_AUTH_TOKENS_FILE` with the same
token mapped to one unique `client_id` and these scopes:

| Capability | Scopes |
| --- | --- |
| All intake use | `knowledge:intake:*`, `namespace:<name>:*` |
| Feed refresh and live Exploration page capture | `knowledge:intake:fetch` |
| Deep Research topic start | `knowledge:projects:write` (and `knowledge:projects:read` to inspect) |
| Decision Support | `knowledge:decisions:read`, `knowledge:decisions:write` |

The Noesis `client_id` owns the intake sessions, feed items and decisions.
Modulo authenticates the user; Noesis authorizes every object and namespace
on every call.

### Preflight

Preflight calls Noesis `preflight_intake_mode` for the selected namespace. A
missing user mapping or namespace scope reports the connector unavailable. A
successful call returns a caller-scoped readiness matrix (missing mutation
scopes, known start blockers, unverified live-source/model/execution state)
that the plugin shows on demand. "Available" means the authenticated
transport and namespace read worked; it is not a claim that a mode is complete.

### Who owns what

| Modulo | Noesis | Authority |
| --- | --- | --- |
| Signed-in user and plugin installation | Per-user MCP token, intake owner | Modulo authenticates; Noesis authorizes |
| Plugin preferences `namespace`, `lastSessionId` | Session namespace and ID | Modulo stores navigation; Noesis stores run state |
| Pending request payloads and keys | The created session, project, decision, playbook, pack | Noesis |
| Plugin-state `item.<feed-hash>` link records | Feed item ID/version, `workspace_links` | Modulo owns the link; Noesis owns source and history |
| User notes, tasks, calendar blocks | Optional versioned `workspace_links` | Modulo edits; Noesis stores references only |
| Acquired source text, corrections, citations | Versioned feed or Exploration source | Noesis |

Modulo does not cache Noesis source content in plugin state.

### What each mode does in Modulo

| Mode | In the plugin |
| --- | --- |
| Awareness | Up to 50 feed items, RSS/Atom and newsletter-feed subscriptions, explicit refresh, read state, daily triage, keyword signal-rule previews, promotion to Exploration |
| Exploration | Time-boxed sessions (60/90/120 min) with or without a feed item; capture public page URLs and readable text, visited trail, source-version notes, related-source suggestions |
| Deep Research | From a saved trail source: question, reviewable Definition of Done and request/token/spend budgets; `start_intake_research_topic` atomically creates the Noesis project and session. Shows the project revision, budget and recorded spend |
| Decision Support | Standalone decision (question, alternatives, stakes, confidence, stop condition, choice, rationale) stored in Noesis as `noesis-decision-v2`; **Compare options** with author-supplied weights and a version-pinned sensitivity receipt |
| Problem-Solving | Session from symptom, environment, urgency and success check; hypotheses, fixes, reported attempts and checks. **Resolve verified problem** is enabled only after Noesis reports the checks met |
| Playbooks | Promote a verified problem to a versioned **draft** playbook; **Start guided run** pins a revision; each step records a reported pass/fail |
| Retrieval practice | Author one-card retrieval packs from versioned sources; reviews hide the answer until you record yours and whether you used help |
| Creation | Project with audience, purpose, artifact type and acceptance criteria; attach an existing Noesis report revision, review every criterion, export accepted Markdown and a digest |
| Maintenance | Scan the namespace for overdue practice, old drafts, outdated reports and health; record dispositions (it does not execute them) |
| Iteration | Measure a playbook revision against an expected outcome and propose a new revision with a receipt |

Throughout, Modulo does not run fixes, execute playbook actions, infer
utilities, or verify outcomes on its own; reported results are labelled as
reported. Export digests check integrity but do not authenticate the exporter.
Direct email newsletter ingestion into Noesis is not supported; use the
[Gmail connector](#gmail-newsletter-connection) for Modulo's own Newsletter
Inbox.

### Retries and failures

Every mutating call follows the same rule: the request key **and the exact
payload** are saved in durable plugin state before Noesis is called, and a
retry after a lost response reuses both, so a successful remote write is never
duplicated or changed. Commands carry the expected session revision; after an
error the view reloads Noesis state to detect a committed result or conflict.

- A pending request that Noesis rejected can be abandoned after checking its
  outcome. Abandoning a request whose outcome is uncertain may leave an
  unlinked Noesis record.
- Offline preference edits use the normal plugin-state queue. Noesis
  mutations need a live connection and are not queued.

### Migrating old browser intake records

The retired local research surfaces stored records in the browser key
`modulo-information-intake-v1`. Open **Knowledge · Research Workflow data** in
the Information Intake plugin, in the same browser profile and origin:

1. **Preview local intake** counts all twelve version-1 collections, compares
   per-record IDs and content hashes with plugin state, flags duplicate URLs
   and dangling references, and blocks unknown collections, malformed IDs,
   oversized records or conflicting remote versions. Budget: 20 MB and 5,000
   records.
2. **Import into plugin state** writes one record per original ID
   (`legacy.<collection>.<id-hash>`) plus a `migration.<source-hash>` report.
   Repeating it skips matching records; a changed record needs conflict
   resolution and a fresh preview. **The browser store is never deleted.**
3. **Undo unchanged import** re-hashes every imported record and refuses if
   any was edited since. **Load saved records** shows the imported inventory
   on another device.

Noesis objects are not created from these records just because they share a
URL; linking them needs the native workflows and an explicit decision.

## Noesis record links

Record plugins can start a Noesis mode from one of their own records, without
going through an intake item. Code:
[`noesisRecordLinks.ts`](../../frontend/src/features/workspace/noesisRecordLinks.ts),
[`NoesisRecordPanel.tsx`](../../frontend/src/features/workspace/NoesisRecordPanel.tsx).

A link is stored per record and mode in the account's `noesis-links`
namespace (schema `modulo.noesis.record-link`, version 1):

| Part | Fields | Authority |
| --- | --- | --- |
| Modulo record | issuer, subject, workspace, plugin ID, collection, record ID | The plugin record stays authoritative for its content |
| Noesis object | kind (`intake-session`), ID, revision | Noesis |
| Link | mode, request key, status, timestamps | Modulo |

The request key is written before Noesis is called and reused on every retry,
so an interrupted start never creates a second session. Opening a record
refreshes each linked session's status. The panel lists the modes assigned to
the plugin (the `MODE_PLUGINS` map in `noesisRecordLinks.ts`) and offers **Start**
only for modes Noesis preflight reports as startable. When Noesis is not
configured or unreachable, the reason is shown and existing links stay
visible.

The panel appears on the shared record page, so plugins with their own
editors (for example Universal Inbox, Notes, Canvas, Todo, Executable
Runbooks, Living Documents, Personal SOPs) do not show it yet. Noesis does not
yet accept a back-reference to the Modulo record in `start_intake_mode`, so
the link is kept on the Modulo side only.

## Praxis

Praxis is a process control plane that runs tasks on executors. The **Praxis
Tasks** view (`praxis-tasks` plugin, Work & Missions → Live Runs) submits and monitors
tasks. Contract: the Praxis repository's `docs/host.md` and `docs/api.md`.
Code: [`integrations/praxis/`](../../backend/src/main/java/com/modulo/integrations/praxis/),
[`features/praxis/`](../../frontend/src/features/praxis/).

```
Browser / Android --Modulo session--> Modulo backend --mTLS + bearer token + X-Praxis-On-Behalf-Of--> Praxis host
```

Modulo's backend is one **delegating client** in Praxis. The browser never
sees a Praxis credential and never names a user.

### Configure Praxis

For signed decisions, list Modulo's approval public key (the base64 DER of
`modulo.approvals.signing.public-key-file`) in Praxis and let Modulo's users
approve:

```toml
[[decision_signers]]
id = "modulo"
client = "modulo"
public_key = "MCowBQYDK2VwAyEA..."

[[effect_policy]]
kind = "message_send"
target = "ops"
policy = "human"
approvers = ["modulo/*"]
```

For triggers, list the same key as an event signer:

```toml
[[event_signers]]
id = "modulo-outbox"
client = "modulo"
public_key = "MCowBQYDK2VwAyEA..."
types = ["modulo.capture.created", "modulo.ledger.imported", "modulo.gate.resolved"]
```

In Praxis, add Modulo as a client with `delegate = true`:

```sh
python -m praxis.host token --client modulo   # [[clients]] block on stdout, the token once on stderr
```

Give the client `roles = ["submit", "read", "control", "approve", "publish"]`.
Praxis stores only the token's SHA-256 digest.

In Modulo, mount the secrets and set:

| Variable | Meaning |
| --- | --- |
| `MODULO_PRAXIS_ENABLED` | `true` to turn the integration on (off by default) |
| `MODULO_PRAXIS_URL` | Praxis origin, e.g. `https://praxis.internal:8443`. `https` is required unless the host is loopback |
| `MODULO_PRAXIS_CA_FILE` | PEM of the internal CA that issued the Praxis server certificate; the only trust anchor for this connection |
| `MODULO_PRAXIS_CLIENT_CERT_FILE` | Modulo's client certificate chain, issued by the CA Praxis trusts in `server.tls_client_ca` |
| `MODULO_PRAXIS_CLIENT_KEY_FILE` | Its key as unencrypted PKCS#8 (`BEGIN PRIVATE KEY`). Convert with `openssl pkcs8 -topk8 -nocrypt -in modulo.key -out modulo.pk8.key` |
| `MODULO_PRAXIS_TOKEN_FILE` | File holding the bearer token. Without it, the token is read from `PRAXIS_MODULO_TOKEN` |

Only paths go into configuration; the certificate, key and token stay in the
secret store. With the integration enabled, a missing or invalid file stops
the server at startup instead of failing on the first user request.
`GET /api/praxis/status` tells the UI whether Praxis is configured.

**Rotation.** The token file is re-read when it changes, so Praxis token
rotation (list both digests, `SIGHUP`, switch Modulo's file, drop the old
digest, `SIGHUP`) needs no Modulo restart. A new client certificate or CA
does need a restart.

**Contracts.** A task names the files its result must contain (`requiredOutputs` in
`POST /api/praxis/processes`, "Files the result must contain" in the form). Modulo
sends them as the task's `contract.required_outputs`, and Praxis verifies them.
From version 2 on Praxis refuses effects and publication for a task without a contract that can
fail, so Modulo refuses `publish` without files (`contract_required`). A capture
that is triaged through Praxis must deliver `triage.md`.

**Executors.** Modulo's client has no `health` role, so it cannot ask Praxis
which features an executor supports. Defaults mirror each adapter's
`ExecutorFeatures`
([`PraxisProperties`](../../backend/src/main/java/com/modulo/integrations/praxis/PraxisProperties.java)):

| Executor | Features |
| --- | --- |
| `fake` | cancel |
| `local` | cancel, signal, suspend |
| `codex` | cancel, streaming |
| `claude`, `deepseek` | none |
| `remote` | streaming |

Override or add with `modulo.praxis.executor-features.<name>=cancel,suspend`.
Only listed executors can be chosen when submitting.

### Identity

`X-Praxis-On-Behalf-Of` is always `user-<Modulo account id>`, taken from the
verified session by `AuthenticatedUserService`. No body, parameter or header
can change it, because Praxis trusts this header from Modulo. Praxis audits
actions as `modulo/user-<id>`, and a user reaches only the processes they
submitted. The account ID is used rather than a username or email because
Praxis ties process ownership to it and accounts can be renamed.

### Routes

| UI | Modulo | Praxis |
| --- | --- | --- |
| Start task | `POST /api/praxis/processes` with `Idempotency-Key` | `POST /v1/processes` |
| Task list | `GET /api/praxis/processes` | none; Modulo records its submissions in `praxis_submissions` |
| Status and result | `GET /api/praxis/processes/{id}` | `GET /v1/processes/{id}` |
| Subtasks | `GET /api/praxis/processes/{id}/tree` | `GET /v1/processes/{id}/tree` |
| Live progress | `GET /api/praxis/processes/{id}/events` (SSE, `Last-Event-ID` or `after`) | `GET /v1/processes/{id}/events` |
| Durable events, all tasks | `/user/queue/praxis` (STOMP) and `GET /api/praxis/stream?after=<id>` | `GET /v1/processes/{id}/events?after=last_cursor`, read by the backend |
| Cancel / suspend / resume / retry | `POST /api/praxis/processes/{id}/control` with `attemptId` | `POST /v1/processes/{id}/control` |
| Approvals | `GET`/`POST /api/praxis/processes/{id}/approvals` | same path |
| Pending approvals for the inbox | `GET /api/praxis/approvals` | `GET /v1/processes/{id}/approvals` for each process in `praxis_submissions` |
| Publish to knowledge base | `POST /api/praxis/processes/{id}/publication` | same path |
| Signed decision (when signing is configured) | `POST /api/praxis/processes/{id}/approvals` | `POST /v1/effects/{effect_id}/decision` |
| Decision evidence | `GET /api/praxis/processes/{id}/decisions` | none; stored in `praxis_effect_decisions` |
| Triggers, their switch and their runs | `/api/praxis/triggers`, `/{id}`, `/{id}/enabled` | `/v1/triggers`, `GET /v1/graphs/{id}` |
| Workflow files | `GET`/`POST /api/praxis/workflows` | `/v1/workflows` |
| Events on their way | `GET /api/praxis/events`, `POST /{id}/resend` | `POST /v1/events`, sent by the backend |
| Scheduled runs and ends of missions | `GET /api/praxis/upcoming` | `next_due` of `/v1/triggers` |

- **Triggers.** Work & Missions → Live Runs → Triggers starts a workflow when something is
  captured, bookings are imported or an inbox card is decided, or at fixed times. How the
  events are written and why none is lost: [ADR 0015](../architecture/decisions.md#adr-0015).
  An event that Praxis cannot take yet is sent again after 2, 4 … up to 300 seconds. One that it
  refuses (`4xx`) is kept for 90 days and can be sent again by hand.
- **Results of triggers.** `PraxisTriggerRuns` asks for the runs of each user with triggers
  every 10 seconds. A step is followed once it runs. A gate (`workflow_gate`) and a failed run
  (`run_failed`) become inbox cards; the decision about a gate goes back with its digest.

- **Submission.** One idempotency key per task form; a retry after a lost
  response returns the same process (`duplicate: true`). The browser can set
  objective, executor, inputs, context and the publish flag, but not
  capabilities or environment, which grant authority.
- **Automatic publication.** "Publish the verified result when it finishes"
  sets `metadata.praxis_host.publish = true`; it takes effect only when the
  host runs `noesis.publication = "auto"`.
- **Status.** Responses add a `summary` that keeps the executor outcome
  (`execution`) apart from `verification` (approved, failed checks, missing
  outputs). The UI shows them as two panels: a run can finish and still not be
  approved.
- **Controls.** Each response lists `controls`; a control is disabled with a
  reason when the executor lacks the feature or the state does not allow it.
  Retry is offered only for failed tasks. Every control sends the current
  `attempt_id`; a stale one returns `409 stale_process_attempt` and the UI
  refreshes.
- **Live progress.** Events keep Praxis' cursor as the SSE id. The UI reads the
  stream with `fetch` (because `EventSource` cannot send the session token),
  advances its cursor only after handling an event, and reconnects with
  `Last-Event-ID`.
- **Durable event bridge.** Every submitted task is also followed by the
  backend (`PraxisStreamBridge`), so events reach the user even with no page
  open. A consumer leases the task's row in `praxis_stream_cursors`, reads
  Praxis from `last_cursor`, and for each event writes a
  `praxis_stream_events` row and advances `last_cursor` in one transaction. A
  killed backend therefore resumes after the last committed event once the
  30-second lease expires; nothing is skipped, and the
  `(owner, process, cursor)` key stores no event twice. A refused or
  unreachable host is retried after 1, 2, 4 … up to 300 seconds; `403`/`404`
  stops following the task; Praxis closing the stream marks it finished.
  Delivered events and settled cursors are deleted after 7 days.
- **Delivery to clients.** The outbox is pushed to `/user/queue/praxis` at
  least once. Each message carries its outbox `id`, `processId`, Praxis
  `cursor`, `type` and `event`. Web, Electron and Android share
  `PraxisEventFeed`: after every (re)connect it replays
  `GET /api/praxis/stream?after=<next>`, holds live messages until the replay
  is done, and hands each id to listeners once. `next` advances only past rows
  older than 5 seconds, so a row that committed after a higher id is fetched
  again, never skipped. The feed keeps nothing in `localStorage`.
- **Pending approvals.** `GET /api/praxis/approvals` asks Praxis for the
  pending approvals of each process the user submitted through Modulo (the
  newest 200 in `praxis_submissions`), with the user's delegated identity, and
  returns `{configured, complete, approvals}`. Each approval carries `source:
  "praxis"`, `processId` (the submitted process, used for the decision),
  `effectProcessId`, `effectId`, `version`, `attemptId`, `kind`, `target`,
  `reversible`, `title`, `summary` (the task objective), `requestedAt` (when
  Praxis reports it, otherwise `null`) and `submittedAt`. Processes Praxis
  answers `403`/`404` for are skipped; other failures set `complete: false`
  and keep the approvals that did load. With Praxis not configured the route
  answers `200` with `configured: false` and an empty list.
- **Unified inbox.** The workspace **Approvals** inbox merges these with
  workflow approvals, each row labeled with its source, and decides a Praxis
  approval in place through `POST /api/praxis/processes/{id}/approvals` with
  `effectId`, `version`, `attemptId`, `approved` and a required `reason`. A
  `409 stale_process_attempt` is shown as an alert and the inbox reloads. The
  Approvals panel in Praxis Tasks shows a count and links to the inbox instead
  of keeping its own list. A decision Praxis accepts through either route is
  recorded in Modulo's audit trail as `PRAXIS_APPROVAL_DECISION` (owner,
  source, process, effect, version, attempt, decision, reason, time); a refused
  or stale one is not. See
  [Praxis approvals in the inbox](workflows-and-approvals.md#praxis-approvals-in-the-inbox).
- **Signed decisions.** With `modulo.approvals.signing.*` configured, a
  decision on a Praxis effect is signed with Modulo's approval key as a
  `modulo.approval.decision.v1` statement, the same format as workflow
  decisions (`shared/approval/canonical.mjs`). `requestId` is the effect id,
  `requestRevision` its version, `runId`/`runAttempt` the proposing process
  and attempt, `actor` the delegated identity (`user-<id>`), and
  `evidenceDigest` the SHA-256 of the effect content the reviewer saw,
  computed exactly as Praxis does (`PraxisEvidence`, including Python's
  float formatting; only non-finite numbers cannot be signed). The envelope is stored in
  `praxis_effect_decisions` before it is sent, so a retry after a lost
  response re-sends the same statement and Praxis returns its stored
  receipt. A different decision on the same effect version answers
  `409 decision_already_signed`. Praxis' answer is stored with the envelope;
  together they are the evidence listed by
  `GET /api/praxis/processes/{id}/decisions`. Without signing configured, the
  unsigned route above is used.
- **Inbox details.** Each Praxis approval also carries `capability` (the one
  effect kind and target approving grants, and whether it is irreversible),
  `payloadPreview` (pretty JSON, cut at 4000 characters), `verification`
  (Praxis' verification of the task result) and `signed`.
- **Owner isolation.** Every decision and evidence request is checked against
  the signed-in user's `praxis_submissions` first. Another user's task and a
  task that does not exist both answer `404 process_not_found`, and Praxis is
  not asked.
- **Errors.** Praxis codes pass through (`404`, `409`, `422`, `429` with
  `Retry-After`, `503`). A Praxis `401` means Modulo's own credentials are
  wrong, so it becomes `502 praxis_authentication_failed` and never signs the
  user out. With publication disabled on the host, the publication route
  answers `404 route_not_found`.

### Missions of Techne

`GET /api/missions` lists the playbooks that the Techne worker offers and
`POST /api/missions` (`mission`, `depth`, `inputs`, header `Idempotency-Key`) starts one as a
Praxis process with the executor `harness`. Executor, permissions and playbook version are
taken from the catalogue on the server. `scripts/techne-worktree-it.sh <techne-checkout>`
tests parked work against a real Techne.

### Testing Praxis

- `PraxisClientTest`, `PraxisCredentialsTest`, `PraxisControllerTest` cover the
  wire contract, TLS material, token handling, identity forwarding, controls
  and error mapping.
- `PraxisApprovalsTest` runs against a loopback Praxis stand-in and covers the
  inbox listing (only submitted processes, delegated identity, not configured)
  and decision auditing (accepted decisions audited, refused and stale ones
  not).
- `PraxisStreamBridgeTest` (Testcontainers PostgreSQL, loopback Praxis) kills
  the bridge mid-stream and checks that a restarted bridge resumes from
  `last_cursor` with each event stored and pushed once; it also covers push
  retries, backoff, a gone process, stale leases and cleanup.
- `scripts/phase3-gate/run.sh` is the Phase 3 exit gate against real processes
  (CI: **Phase 3 exit gate**): PostgreSQL, a `praxis.host` with a remote worker,
  and the packaged backend, signed in with tokens from a local JWK set. A STOMP
  client like the apps subscribes to `/user/queue/praxis` and replays after every
  connect. The backend is killed with SIGKILL while a task streams and restarted;
  the gate requires the client's events to equal Praxis' journal with none twice
  and live STOMP delivery, then approves the staged effect and requires exactly
  one delivery, also on a retried decision. In CI (`--desktop`) the approval is a
  click in the inbox of the Electron app, signed in with the authorization code
  flow; without the flag it is a call of the inbox API.
- `PraxisEvidenceTest` checks the evidence digest against a value computed by
  Praxis itself; `PraxisSignedDecisionTest` (Testcontainers) covers the signed
  statement and its binding, the retry with the stored statement, a stale
  version, a recorded refusal, and identical `404`s for another owner.
  `PraxisSignedDecisionHostIntegrationTest` runs the whole path against a real
  host: a `local` process stages a `message_send`, the inbox lists it, the
  signed approval is verified by Praxis and delivered once to a loopback
  receiver, and a replay delivers nothing more.
- `PraxisHostIntegrationTest` runs against a real Praxis host with the `fake`
  executor; `PraxisStreamHostIntegrationTest` kills the bridge while a `local`
  executor process runs, and again for a process placed on a remote worker
  (`python -m praxis.host worker`, registered at the host over mutual TLS), and
  compares the outbox with the host's own event sequence. [`scripts/praxis-host-it.sh`](../../scripts/praxis-host-it.sh)
  `[praxis-checkout]` generates an internal CA, server and client
  certificates, a certificate from an unrelated CA and Modulo's token, starts
  `praxis.host serve` with mutual TLS and runs the test. CI runs it as
  **Praxis host integration**, with Praxis pinned by `PRAXIS_REF`.
- `frontend/src/features/praxis/__tests__` covers SSE parsing and resume,
  submission keys, the separate execution and verification panels and the
  link from a task's Approvals panel to the inbox.
- `frontend/src/features/approvals/__tests__/ApprovalInbox.test.tsx` covers the
  merged inbox, both Praxis decision paths, the `409` handling and the inbox
  without Praxis.

## Chora in the browser

The **Simulations** plugin (`chora-simulations`) runs [Chora](https://github.com/KrasForge/Chora), a deterministic
simulator, inside the page. Nothing is sent to a server.

- **Model:** draw stocks, flows and parameters, or add them with the form. Chora says what it read and what it had to
  guess. The model can be corrected as text, and its parameters have sliders. The drawing is saved with the workspace.
- **Recordings:** open a Chora buffer (`chora.viewport-v1`), the writes of a Laplace recording
  (`{"writes": [{"addr", "len", "answer"}]}`, where `answer` is what `watch_last_write` said), or Praxis events as JSON
  lines. A Praxis task can also be followed live by its process id.

Every picture has a table with the same data and works with the keyboard. If the browser has no WebGL2, the table is
shown.

The engine is in `frontend/src/vendor/chora`, with the commit and the SHA-256 digest of each file in `pin.json`. To
update it, build `web/chora.wasm` in a Chora checkout and run `node scripts/vendorChora.mjs <checkout>` in `frontend`.

WebAssembly needs `'wasm-unsafe-eval'` in `script-src`. That permits compiling WebAssembly, not running JavaScript from
text. The app sets no cross-origin isolation headers, because they would block sign-in frames and images from other
sites. The engine then hands over its buffers instead of sharing memory.

## Gmail newsletter connection

Each user can connect one Gmail or Google Workspace mailbox, read-only, to
feed the Newsletter Inbox (see [Knowledge](knowledge.md#awareness-plugins)).
This is separate from signing in to Modulo. Code:
[`state/Gmail*.java`](../../backend/src/main/java/com/modulo/state/GmailMailboxService.java).

### Google Cloud setup

1. Enable the Gmail API in the OAuth client's Google Cloud project.
2. Add the scope `https://www.googleapis.com/auth/gmail.readonly` to the
   consent configuration. While the app is in testing, add the connecting
   account as a test user; Workspace administrators may need to allow the app.
3. Add the authorized redirect URI `<MODULO_URL>/api/public/gmail/callback` to a
   **Web application** OAuth client.
4. Set `MODULO_GMAIL_CLIENT_ID` and `MODULO_GMAIL_CLIENT_SECRET`
   (`modulo.gmail.client-id`/`client-secret`). The OCI compose file sets
   `MODULO_GMAIL_REDIRECT_URI` from `MODULO_URL`. Stored refresh tokens are
   protected by `MODULO_SECURITY_ENCRYPTION_KEY`.
5. Recreate the backend after changing these values.

Google may limit or expire authorizations for apps in testing; the UI reports
when reconnection is needed. Gmail read access is a restricted scope, so
public distribution may require Google's verification.

### Use it

In the web app, open **Knowledge → Awareness → Newsletter Inbox → Connect
Google account**, complete consent in the popup, then enter a Gmail search and
choose **Save search and sync**, for example `label:newsletters newer_than:30d`,
`category:promotions newer_than:7d` or `from:newsletter@example.com newer_than:30d`.

- A new or reconnected account starts paused; saving the search enables sync.
- The server checks roughly every 15 minutes (sooner while paging through a
  large result set) and imports readable text as separate Newsletter Inbox
  records, which sync to phones too. Initial consent is done on the website.
- Saving or archiving in Modulo does not change Gmail. Imported Gmail IDs are
  stable per mailbox and existing records are preserved.
- Pausing stops polling. Disconnecting deletes the stored credentials and
  tries to revoke Google's grant; imported newsletters remain.

| Endpoint | Purpose |
| --- | --- |
| `GET`/`PUT`/`DELETE /api/newsletters/gmail` | Status, save search, disconnect |
| `POST /api/newsletters/gmail/connect` | Start consent |
| `POST /api/newsletters/gmail/sync` | Sync now |
| `GET /api/public/gmail/callback` | OAuth redirect target |

Security: OAuth state is single-use, expires after ten minutes, and is bound
to an HttpOnly cookie and the initiating owner. Authorization uses PKCE.
Refresh tokens are encrypted with AES-GCM using owner-bound authenticated
data and never reach plugin state or the frontend. Requests use fixed Google
endpoints with bounded response sizes and timeouts.

## Bank connections (Enable Banking)

The Money section can sync balances and booked transactions from banks through
[Enable Banking](https://enablebanking.com), a licensed PSD2 account-information
provider (ING, Revolut and most EU banks). Statement import (CSV, CAMT.053) keeps
working without it.

### What is stored where

- **Never stored:** bank logins. The user approves read-only access in the bank's
  own app; Modulo only receives an approval code.
- **Server (`bank_auth_requests`, `bank_sessions`, `bank_session_accounts`, V34):**
  which Enable Banking session and account ids belong to which user, and when the
  consent expires. Balances and transactions are relayed, not stored.
- **Client (finance plugin state):** the link from a Modulo account to a bank
  account, and the synced transactions. Sync runs through the statement importer,
  so overlapping syncs never duplicate and the encrypted finance vault still works.

### Configure

1. Create an RSA key and a certificate for it:

   ```sh
   openssl genrsa -out enablebanking.pem 4096
   openssl req -new -x509 -days 3650 -key enablebanking.pem -out enablebanking.crt -subj "/CN=Modulo"
   ```

2. In the [Enable Banking control panel](https://enablebanking.com/cp/applications),
   register a **production** application, upload `enablebanking.crt`, and add the
   redirect URL: the Net worth view of this deployment, for example
   `http://modulo.localhost:8080/app/wealth-balance-sheet`. If the panel refuses that
   URL, register any URL you control; the user can paste the address the bank
   returns to into **Bank connections → Came back to a page that did not finish?**.
3. Use **Activate by linking accounts** and link every account you want to sync.
   In this free, restricted mode (personal, non-commercial use) only linked accounts
   are returned.
4. Give the backend the application id, the key file and the same redirect URL:

   | Variable | Value |
   |---|---|
   | `MODULO_ENABLEBANKING_APP_ID` | Application id from the control panel (the JWT `kid`) |
   | `MODULO_ENABLEBANKING_PRIVATE_KEY_FILE` | Path to `enablebanking.pem` inside the container (PKCS#8 or PKCS#1 PEM), readable only by the backend user |
   | `MODULO_ENABLEBANKING_REDIRECT_URL` | Exactly the redirect URL registered in step 2 |
   | `MODULO_ENABLEBANKING_API_URL` | Optional; defaults to `https://api.enablebanking.com` |

   Keep the private key in the secret store and mount it as a file; never bake it
   into an image or send it to a client.
5. Restart the backend. **Net worth → Bank connections** stops saying "not set up"
   and offers **Connect bank**.

### Use it

- **Connect bank:** pick the country and bank, approve in the bank's app, and link
  each returned account to a Modulo account (proposed by IBAN ending) or create one.
  The first sync reads a year back; later syncs overlap by a week.
- **Sync:** per bank on Net worth, or **Sync banks** on Transactions. Pending
  bookings are counted but only imported once booked.
- **Renew access:** consent lasts up to the bank's maximum (usually 180 days). The
  connection shows **Renew soon** two weeks before it ends.
- **Disconnect:** closes the consent at the bank; synced data stays.

### API

All routes require a signed-in user and only return that user's connections.

| Route | Purpose |
|---|---|
| `GET /api/banking/status` | Whether it is configured, and which variables are missing |
| `GET /api/banking/aspsps?country=DE` | Banks offering account information |
| `POST /api/banking/auth` | Start an approval: `{aspspName, aspspCountry, days?}` → `{url, state, validUntil}` |
| `POST /api/banking/sessions` | Redeem the returned `{code, state}` (one-time, one hour, same user) |
| `GET /api/banking/sessions`, `DELETE /api/banking/sessions/{id}` | List or disconnect |
| `GET /api/banking/accounts/{uid}/transactions?dateFrom=` | Booked transactions, all pages |
| `GET /api/banking/accounts/{uid}/balance` | Booked balance (closing booked preferred) |

Errors are stable codes such as `BANKING_NOT_CONFIGURED`,
`BANK_AUTH_STATE_UNKNOWN_OR_EXPIRED` or `BANK_EXPIRED_SESSION`.

## Bank ledger from Metron

Metron can keep the bank statement of one person as the published dataset
`personal_ledger` (its domain `personal_ledgers`). The **Bank ledger** tab of the
Cash Flow plugin shows it: the last twelve months with bookings, the fifteen names that
got the most money in them, and the latest fifty bookings.

- **Read only.** Modulo has no route that writes to the ledger, and it stores
  nothing of it. Every view is a query of one published snapshot; its time is
  shown, and its number is the tooltip.
- **One account.** Metron keeps one lakehouse for each owner and has no users.
  So its address belongs to exactly one account of the installation,
  `modulo.ledger.owner-subject`. Every other account gets `404`, the same as with no ledger.
- **Sums are queries.** Metron publishes the bookings as one table. The sums per
  month and per name are SQL that Modulo sends to it, not datasets of their own.
- This is separate from [Bank connections](#bank-connections-enable-banking),
  which fetch from the bank and write to Modulo's cash flow.

| Variable | Value |
| --- | --- |
| `MODULO_LEDGER_OWNER_SUBJECT` | OIDC subject of the owner. Modulo does not start with an address but no owner. |
| `MODULO_LEDGER_URL` | MCP address of that owner's Metron. HTTPS, unless it is this computer |
| `MODULO_LEDGER_TOKEN_FILE` | Token with `metron:read` and nothing else |
| `MODULO_LEDGER_CA_FILE`, `…_CLIENT_CERT_FILE`, `…_CLIENT_KEY_FILE` | Private CA and mutual TLS |

`GET /api/ledger` answers with the ledger, `404 LedgerNotConfigured` or
`503 LedgerUnavailable`. `scripts/inbox-upstreams-it.sh` tests it with invented
bookings against a real Metron.

## Blockchain anchoring and IPFS

Modulo can register a note's content hash in the `NoteRegistry` smart contract
and store note content on IPFS. This anchors single note contents; it is not a
per-revision history.

| Piece | Location |
| --- | --- |
| Contracts (`NoteRegistry`, `NoteRegistryWithAccessControl`, `ModuloToken`, `NoteMonetization`, optimized variants) | [`smart-contracts/contracts/`](../../smart-contracts/contracts/) |
| Backend | [`BlockchainService`](../../backend/src/main/java/com/modulo/blockchain/BlockchainService.java) (web3j), [`BlockchainConfig`](../../backend/src/main/java/com/modulo/config/BlockchainConfig.java), [`IpfsService`](../../backend/src/main/java/com/modulo/blockchain/IpfsService.java) |
| Frontend | the **On-Chain** section of a note, the `timestamp-proofs` and `ipfs-attach` note panels, the `web3-id` view (MetaMask) |

| Endpoint | Purpose |
| --- | --- |
| `POST /api/blockchain/notes/register` | Register a note hash |
| `POST /api/blockchain/notes/verify`, `/verify-integrity` | Verify a hash or a note's current content |
| `GET /api/blockchain/notes/{id}`, `/my-notes`, `/count`; `PUT /api/blockchain/notes/{id}` | Read and update registrations |
| `POST /api/blockchain/hash`, `GET /api/blockchain/status` | Hash helper, network status |
| `POST /api/ipfs/notes/{noteId}/upload`, `POST /api/ipfs/notes/{noteId}/verify` | Store and verify a note on IPFS |
| `GET /api/ipfs/content/{cid}`, `POST`/`GET /api/ipfs/encrypted[/{cid}]` | Plain and encrypted content |
| `GET /api/ipfs/status`, `GET /api/ipfs/notes` | Node status, stored notes |

Configuration:

| Property | Default |
| --- | --- |
| `blockchain.network.rpc-url` | `http://localhost:8545` (`application.properties`) |
| `blockchain.contract.note-registry-address`, `.modulo-token-address`, `.note-monetization-address` | Hardhat local deployment addresses |
| `blockchain.private-key` / `BLOCKCHAIN_PRIVATE_KEY` | Hardhat's well-known development key |
| `modulo.integrations.ipfs.node-url` / `.gateway-url` / `.enabled` | `http://localhost:5001`, `http://localhost:8080`, `true` |

The default private key is the public Hardhat test account key. **Always set
`BLOCKCHAIN_PRIVATE_KEY` and the contract addresses for any non-local
network.** The OCI deployment disables IPFS
(`MODULO_INTEGRATIONS_IPFS_ENABLED=false`); `docker-compose.yml` runs an IPFS
node.

For a local chain, from `smart-contracts/`: `npm run node` starts Hardhat,
`npm run deploy:local` deploys, and `npm run config:backend` /
`npm run config:frontend` write the deployed addresses into the app
configuration. `npm test` runs the contract tests. Deployment scripts exist
for Sepolia, Mumbai and Polygon (`deploy:*`), reading `PRIVATE_KEY` and the
network URL from the environment.

## Attachment storage

Note attachments are files under `modulo.upload.dir`, one directory per note,
with metadata in the `attachments` table. Code:
[`AttachmentStore`](../../backend/src/main/java/com/modulo/attachment/AttachmentStore.java),
[`AttachmentService`](../../backend/src/main/java/com/modulo/attachment/AttachmentService.java),
[`AttachmentController`](../../backend/src/main/java/com/modulo/attachment/AttachmentController.java).

| Endpoint | Purpose |
| --- | --- |
| `POST /api/attachments/upload` | Multipart `file` + `noteId` |
| `GET /api/attachments/note/{noteId}` | A note's attachments |
| `GET /api/attachments/{id}`, `GET /api/attachments/{id}/download-url` | Details, path of the owner-checked download |
| `GET /api/files/{noteId}/{name}` | The bytes, only for the note's owner |
| `DELETE /api/attachments/{id}` | Soft delete (marks inactive) |
| `DELETE /api/attachments/{id}/hard` | Delete the file and the record |

`MODULO_UPLOAD_DIR` must be a persistent directory and belongs in the backup next
to the database. `docker-compose.yml` mounts the `attachment_data` volume there.
Size and type limits are in the
[configuration reference](../reference/configuration.md#files-and-attachments).
The default content-type list is narrower than the capture tools produce
(Markdown, `.eml`, WebP and audio are not in it); set
`MODULO_ATTACHMENTS_ALLOWED_CONTENT_TYPES` if users capture those formats.

Versions before this one could keep attachments in Azure Blob Storage. That
support is removed. A record that still points there answers its download with
`410 Gone`. To keep such files, download them with the older version and upload
them again before upgrading.

Workspace files that are not note attachments (for example web-archive
captures made through `/api/remote`) use the separate
`/api/workspaces/{workspace}/files` store.

## gRPC plugin service

The backend runs a gRPC server for plugins on port 9090 with reflection
enabled (`grpc.server.port`). Services are registered only when
`modulo.features.enable-grpc=true`, which `application.properties` sets. Protos are in [`backend/src/main/proto/`](../../backend/src/main/proto/)
(package `com.modulo.plugin.grpc`); generated classes are excluded from
coverage.

| Service | Implemented by | Purpose |
| --- | --- | --- |
| `PluginService` | [`PluginServiceImpl`](../../backend/src/main/java/com/modulo/grpc/service/PluginServiceImpl.java) | Operator lifecycle: initialize, start, stop, shutdown, status, health, info, capabilities, configure, execute (and `ExecuteStream`) |
| `PluginHostService` | [`PluginHostServiceImpl`](../../backend/src/main/java/com/modulo/grpc/service/PluginHostServiceImpl.java) | Callbacks for external plugins: get/save/delete/search notes, add metadata, publish and subscribe to events |
| `NotePluginService`, `UserPluginService` | none (proto definitions only) | |

`PluginHostService` calls must carry `plugin-id` and `plugin-token` metadata
(the token is issued by `PluginSecurityManager` at registration);
[`PluginAuthInterceptor`](../../backend/src/main/java/com/modulo/grpc/PluginAuthInterceptor.java)
rejects missing or invalid credentials with `UNAUTHENTICATED`. Each method then
checks a permission: `notes.read`, `notes.write`, `notes.delete`,
`system.events.publish` or `system.events.subscribe`. `PluginService` is not
guarded by the interceptor; treat port 9090 as an internal, operator-only
port. External plugin deployment is described in [Plugins](plugins.md).
