---
type: reference
title: "Blueprint nodes"
description: "Every node type with its inputs, its capability and the plugin that adds it."
tags: ["blueprints", "nodes", "reference"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-a07a941c4ed678d4dc4765e8
    resource: repo://backend/src/main/java/com/modulo/blueprint/BlueprintNodeRegistry.java
  - id: openwiki-source-87f963f06cdbe370367a9e10
    resource: repo://backend/src/main/java/com/modulo/blueprint/interpreter/BuiltInNodeExecutor.java
  - id: openwiki-source-0514364159686dcaf2acc133
    resource: repo://frontend/src/features/blueprint/noesisNodes.ts
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Blueprint nodes

"Core" nodes are always there. The others appear while their plugin is installed. Saved Blueprints keep running without it.

## Triggers

| Type | Starts when | Settings |
| --- | --- | --- |
| `trigger.manual` | You start it | |
| `trigger.schedule` | A time is reached | `cron` with six fields, `zone`, `retryMaxAttempts` 1–5, `retryBackoffSeconds` 5–3600 |
| `trigger.note.saved` | A note is created or changed | |
| `trigger.link.created` | Two notes are linked | |
| `trigger.webhook` | `POST /api/public/blueprints/webhook/{blueprint}/{node}` with the header `X-Webhook-Secret` | `secret`, required |

## Actions

| Type | Does | Capability | From |
| --- | --- | --- | --- |
| `action.code.execute` | Runs JavaScript on a note | `code:execute` | Core |
| `action.wasm.execute` | Runs a compiled module on a note | `wasm:execute` | Core |
| `action.approval.request` | Asks another person | `approval:request` | Core |
| `action.note.create` | Creates a note | `notes:write` | `notes-editor` |
| `action.tag.add` | Adds a tag | `notes:write` | `notes-editor` |
| `action.note.anchor` | Writes the hash of a note to the chain | `blockchain:anchor` | `notes-editor` |
| `action.ai.summarize` | Sends a note to the configured AI service | `ai:invoke` | `notes-editor` |
| `action.audit.reaudit`, `action.audit.digest` | Notes for a security audit | `notes:write` | `webhook-trigger`, `scheduled-digest` |
| `action.tax.deadline.reminder`, `action.invoice.chase` | Reminders and drafts | `notes:write` | `tax-automation` |
| `action.vies.check` | Checks a VAT number | `network:vies` | `tax-automation` |
| `action.noesis.brief` | Fetches the daily brief of Noesis | `network:noesis` | `noesis-brief` |
| `action.harness.triage` | Asks Noesis or Praxis about a captured note and writes a brief with sources | `network:noesis` | Personal Harness |
| `action.harness.followup` | Proposes up to three notes in the inbox | `notes:write` | Personal Harness |

## Logic

| Type | Does |
| --- | --- |
| `logic.branch` | Goes to `true` or `false` |
| `logic.notes.filter` | Keeps the notes with a tag |
| `logic.wait` | Pauses for 1 to 86,400 seconds. Survives a restart |
| `logic.approval.wait` | Pauses until the request is decided |
| `logic.approval.result` | Goes to `approved`, `rejected` or `expired` |

## Adding a node

1. Describe it in `nodeCatalog.ts`, and its capability in `capabilities.ts`.
2. For a core node, add the capability to `BlueprintNodeRegistry.CORE_CAPABILITIES`. Write the code in the class of its family, such as
   `NoteNodes`, and add the type to `BuiltInNodeExecutor`. A plugin registers a `BlueprintNodeRegistration` instead.
3. Change the numbers in `nodeModel.test.ts`.
4. Add it to this page.
