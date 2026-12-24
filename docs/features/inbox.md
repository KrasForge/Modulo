---
type: feature
title: "Inbox"
description: "Which decisions arrive in the Approvals inbox, how a decision is signed, and how agents propose changes."
tags: ["inbox", "review", "agents", "receipts"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-c693076b653f6341e915d127
    resource: repo://backend/src/main/java/com/modulo/inbox/InboxCards.java
  - id: openwiki-source-27d318fc6de17b8a2da18c6b
    resource: repo://backend/src/main/java/com/modulo/inbox/InboxController.java
  - id: openwiki-source-a65f263eaa61628bd5db31fe
    resource: repo://backend/src/main/java/com/modulo/inbox/InboxService.java
  - id: openwiki-source-3305781cc06fb7c45cca44e0
    resource: repo://tools/modulo_mcp/server.py
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Inbox

**Approvals** collects everything that waits for your decision:

| Row | From |
| --- | --- |
| Workflow approval | A Blueprint, see [Approvals](workflows-and-approvals.md#approvals) |
| Praxis task approval | An effect that a Praxis task wants to have |
| Card | Another system |
| Agent proposal | An agent that wants to change your data |
| Layout review | Two versions of a building layout, sent by `tools/modulo_mcp/send_layout_review.py` |
| Simulation | A run of Chora that failed, sent by `tools/modulo_mcp/send_simulation_cards.py` |

## Cards

| Source | Cards | Arrive by | The decision goes |
| --- | --- | --- | --- |
| Praxis | `effect_release` | Its event stream | To Praxis, signed |
| Noesis | `entity_match`, `claim_conflict` | The changes of its review queue | To Noesis |
| Metron | `large_backfill`, `circuit_tripped` | A comparison every 15 seconds | To Metron |
| audit-core | `security_finding_triage` | `POST /api/inbox/audit-core` | It fetches the receipts |
| Morphe | `fab_release`, `protocol_promotion` | `PUT /api/inbox/cards` | It fetches the receipts |
| Alertmanager | `operational_alert` | A comparison every 15 seconds, without the severities `info` and `none` | Nowhere. Waiving says that somebody has seen it, until it fires again |

Users cannot create cards of Praxis, Noesis or Metron: Modulo carries out those decisions with its own access rights. The answer is
`403 CardSourceReserved`.

The queues of Noesis, Metron and Alertmanager belong to the whole installation. So exactly one account gets their cards, the one in
`MODULO_INBOX_REVIEWER_SUBJECT`.

## What a decision is bound to

A card carries the SHA-256 of what is decided. You need a reason of at most 2,000 characters. Before Modulo signs, it asks the source
again.

| Answer | Meaning |
| --- | --- |
| `409 ArtifactDrift` | It changed since you looked. The card stays open and shows the new state |
| `503 ArtifactUnverifiable` | The source cannot be asked now |
| `503 SigningNotConfigured` | The server has no [signing key](workflows-and-approvals.md#signed-decisions) |

audit-core and Morphe cannot be asked. Their receipts say so with `artifact-checked:card` instead of `artifact-checked:upstream`.

A decision is stored together with its delivery. The delivery is repeated until the source answers, also after a restart. If the source
refuses, the card opens again. `scripts/verify-approval.mjs` checks the receipts.

| Call | Does |
| --- | --- |
| `GET /api/inbox/cards?state=OPEN` | Your cards |
| `POST /api/inbox/cards/{id}/resolution` | `outcome`, `artifactSha256`, `rationale` |
| `GET /api/inbox/cards/{id}/receipts` | Signed receipts of a card |
| `GET /api/inbox/receipts?source=morphe` | Receipts for the system that fetches them |

## Failed simulations

Chora leaves a card after a failure: `.chora/cards` for runs of an agent, `.praxis/quarantine` for changes that did not pass the check of
Praxis. The script sends each card once, so it can run on a timer:

```sh
python tools/modulo_mcp/send_simulation_cards.py /work/.chora/cards /work/.praxis/quarantine
```

The row shows what broke, when, and what would have prevented it. **Repeat and rewind the run** runs the same model with the same seed in
the browser and says whether the state has the digest of the receipt. **Accept the risk** and **Reject the change** need a reason. The
decision is only kept: Praxis does not let the change pass because of it.

## Agent proposals

An agent connected through `tools/modulo_mcp` may by default only read and propose (`read,stage_draft`). It cannot change notes, records
or tasks. A proposal is stored with the version of its target.

- **Apply** writes the change only if the target still has that version. Otherwise the proposal becomes a `conflict`, and nothing is
  written.
- **Reject** closes it.
- The scope `write` in `MODULO_MCP_SCOPES` lets an agent write directly. Give it only on purpose.
