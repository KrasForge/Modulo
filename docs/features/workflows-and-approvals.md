---
type: feature
title: "Workflows and approvals"
description: "Runs, retries, schedules and human approval, with signed decisions and evidence bundles."
tags: ["workflows", "approvals", "signing", "retention"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-78a1953e0f602bb1fcaaa73e
    resource: repo://backend/src/main/java/com/modulo/blueprint/approval/ApprovalService.java
  - id: openwiki-source-6d9cb7c75f51c40d7ad1b36a
    resource: repo://backend/src/main/java/com/modulo/blueprint/approval/ApprovalSigningService.java
  - id: openwiki-source-5b1af475c9f8912a25d599bb
    resource: repo://backend/src/main/java/com/modulo/blueprint/execution/TracePolicy.java
  - id: openwiki-source-05730417163ab21ca3052ba0
    resource: repo://backend/src/main/java/com/modulo/blueprint/execution/WorkflowOperationsService.java
  - id: openwiki-source-f76743577d4cd62466e80baf
    resource: repo://backend/src/main/java/com/modulo/blueprint/execution/WorkflowScheduler.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Workflows and approvals

Every start of a Blueprint is stored as a run, with one row for each step. Open **Executions** to see them.

## States

```mermaid
stateDiagram-v2
    [*] --> QUEUED
    QUEUED --> RUNNING
    RUNNING --> SUCCEEDED
    RUNNING --> FAILED
    RUNNING --> CANCELLED
    RUNNING --> WAITING: wait or approval
    WAITING --> RUNNING
    RUNNING --> RETRY_WAIT
    RETRY_WAIT --> RUNNING
    RUNNING --> DEAD_LETTER
```

The database itself refuses to leave `SUCCEEDED`, `FAILED`, `CANCELLED` and `DEAD_LETTER`. The same event, schedule time or
`Idempotency-Key` gives the same run, not a second one.

**Traces hold no content.** Steps store counts, types and at most 16 references to notes, never text or secrets. The data for a
repetition is in `workflow_checkpoints`. It is private and never leaves through the trace API.

## Stopping and repeating

- **Cancel** takes effect at the next step. It does not undo anything outside.
- **Retry** makes a new run from a checkpoint. It uses the grants of now, and it refuses if a note has changed since.
- If a step may already have changed something, a retry needs `confirmSideEffects: true`. Nothing promises "exactly once" for other
  systems.

## Schedules

Schedules are in PostgreSQL and survive a restart. One instance at a time runs them.

- Missed times become one run, not many.
- If the instance dies during an action, the run becomes `DEAD_LETTER` with `WORKER_LOST`. It is not repeated, because nobody knows
  what already happened.
- Automatic retries happen only if nothing with an effect was called.
- One owner can keep at most 10,000 jobs.

## Retention and alerts

Finished runs are deleted after 90 days. For each Blueprint you can set 7 to 365 days, how long the private data stays, and an alert after
a number of failures. An alert contains numbers and IDs, never content.

## Approvals

Use three nodes: **Request Approval**, **Wait for Approval** and **Approval Result**. The contract is
[ADR 0009b](../architecture/decisions.md#adr-0009b).

- The reviewer is one other person. Choosing yourself fails with `SEPARATION_OF_DUTY`.
- A request expires after one minute to seven days. The default is one day. Expiry is not an approval.
- A rejection needs a comment.
- When the decision is stored, the server checks again: the reviewer, the run, the Blueprint, the evidence and the time. If something
  changed, the request is replaced and must be asked again.
- The reviewer sees a safe summary and not the run or the notes.

| Call | Does |
| --- | --- |
| `GET /api/approvals` | Requests you may see |
| `POST /api/approvals/{id}/decision` | `expectedRevision`, `idempotencyKey`, `outcome` (`APPROVE` or `REJECT`), `comment` |
| `POST /api/approvals/{id}/cancel` | The owner withdraws it |
| `PUT /api/approvals/grants/{blueprint}/{reviewer}` | Take the right to decide away |

## Signed decisions

With a key pair, the server signs each decision with Ed25519 in the same transaction. Without one, receipts say `UNSIGNED`.

| Setting | Meaning |
| --- | --- |
| `modulo.approvals.signing.private-key-file` | Private key, PKCS#8 DER |
| `modulo.approvals.signing.public-key-file` | Its public key, X.509 DER |
| `modulo.approvals.signing.required` | `true` stops the start without a valid pair |

The signature proves what the server accepted, not that the person holds a key. Check a decision without the server:

```sh
node scripts/verify-approval.mjs approval.json TRUSTED_PUBLIC_KEY_SHA256
```

The exact bytes that are signed are in `shared/approval/canonical.mjs`, with examples in `shared/approval/vectors.json`.

## Evidence bundles

The owner can export a finished run as a ZIP. The same run gives the same bytes. Content that is left out is listed with its hash.

```sh
python3 scripts/verify-evidence-bundle.py workflow.zip EXPECTED_ROOT TRUSTED_SIGNING_KEY
```

`INCOMPLETE_REDACTED` with `integrity: VALID` is the normal result, because private data is always left out.
