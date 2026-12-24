---
type: architecture
title: "Data and state"
description: "Where data is kept, who owns it, how plugin state works and how clients synchronize."
tags: ["data", "postgresql", "plugin-state", "sync"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-855eee8a8d18bdd7c69452fa
    resource: repo://backend/src/main/java/com/modulo/attachment/AttachmentService.java
  - id: openwiki-source-a4e01a687738102ef0b6b3bd
    resource: repo://backend/src/main/java/com/modulo/state/PluginStateStore.java
  - id: openwiki-source-97ae9adf7f31e5151e176dc2
    resource: repo://backend/src/main/resources/application.properties
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Data and state

| Store | Holds | Authoritative |
| --- | --- | --- |
| PostgreSQL | Everything except attachment files | Yes |
| `modulo.upload.dir` | Files attached to notes | Yes. Needs a lasting volume and a backup |
| IndexedDB, or SQLite on Android | Edits that wait for a connection, caches | No |
| IPFS | Notes a user published there | No. Public |

## Ownership

Every record has one owner. The owner comes from the token and never from the request body or a header. A record of someone else and a
missing record give the same `404`. Old rows without an owner are kept but not shown until an operator assigns them.

## Tables

Flyway owns the PostgreSQL schema, and Hibernate only checks it. Migrations are in `backend/src/main/resources/db/postgresql`.

- Never change a migration that was shipped. Add a new one.
- Only add. The previous release must still work with the new schema, because a rollback changes only the program.
- A table with an owner needs a policy. See [Row-level security](security-model.md#row-level-security).

Without a profile, the backend uses H2 in memory and Hibernate makes the tables. That is for quick local runs only.

## Files

| Kind | Where | Limit |
| --- | --- | --- |
| Attachment of a note | Directory | 10 MB, and a list of allowed types |
| Workspace file, such as an archived page | Table `workspace_files` | 25 MiB for one file, 1 GiB for an owner |

## Plugin state

Plugins keep small JSON documents on the server. The reasons are in [ADR 0008](decisions.md#adr-0008).

| Call on `/api/workspaces/personal/plugin-state/{namespace}` | Does |
| --- | --- |
| `GET /{key}` | One record |
| `GET ?cursor=&limit=` | A page of records |
| `GET ?changesAfter=&limit=` | Changes since a position, deletions included |
| `GET ?generation` | The storage generation |
| `PUT /{key}` | Write, with `expectedVersion`, `schemaId`, `schemaVersion` and `value`. Version `0` means "only create" |
| `DELETE /{key}?expectedVersion=` | Delete, and leave a mark |

| Answer | Meaning |
| --- | --- |
| `409 STATE_VERSION_CONFLICT` | Someone wrote in between. The answer has the current record |
| `412 STATE_STORAGE_GENERATION_CHANGED` | The database was restored. Compare before you write |
| `428 STATE_STORAGE_GENERATION_REQUIRED` | The header `X-Modulo-State-Generation` is missing |
| `429 STATE_QUOTA_EXCEEDED` | A limit is reached |

Limits: 1 MiB for one record, 500,000 records and 1 GiB for one namespace, 4 GiB for one owner. The schemas `modulo.*` are built in.
An owner can register other schemas, but cannot change one afterwards.

### Access for external plugins

A plugin outside the browser never uses the user's session. It needs two things: its own token, and a grant of the owner that lasts at
most one hour. The server stores only the hash of both. It calls `/api/plugin-state/callback/…` with the headers
`X-Modulo-Plugin-Token` and `X-Modulo-State-Grant`.

### Delivery

Each change is written together with an event that has no content. `PluginStateOutbox` sends it to the owner's queue
`/user/queue/state`. An event can arrive twice, so clients compare its ID.

## Synchronizing

Web, desktop and Android use the same protocol.

- Edits without a connection wait in the queue of the device.
- Changes to different fields are merged for `modulo.workspace.*` documents. If both sides changed the same field, the user chooses.
- After a restore, waiting edits are not written blindly. They are shown with the local value.
