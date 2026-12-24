---
type: feature
title: "Knowledge"
description: "Search, answers with sources, evidence for claims, summaries and the public garden."
tags: ["knowledge", "search", "evidence", "garden"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-21c90d108865ec785362c465
    resource: repo://backend/src/main/java/com/modulo/evidence/EvidenceService.java
  - id: openwiki-source-25c8a50b8527f8dde6fbf726
    resource: repo://backend/src/main/java/com/modulo/garden/GardenCompiler.java
  - id: openwiki-source-15ccda0415f44a280cf4069f
    resource: repo://backend/src/main/java/com/modulo/knowledge/LocalHashEmbeddingProvider.java
  - id: openwiki-source-07698e7ff904afce61413e82
    resource: repo://backend/src/main/java/com/modulo/knowledge/SemanticKnowledgeService.java
  - id: openwiki-source-1140f22e3249408ce84c11c7
    resource: repo://backend/src/main/resources/db/postgresql/V43__Note_search.sql
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Knowledge

## Text search

`GET /api/notes/search?query=` finds words in titles and texts. It uses a copy of the text with an index, `application.note_search`,
because PostgreSQL uses no text index under row-level security. A trigger keeps the copy current, and it needs about as much space as the
notes. One or two letters cannot use the index and are slower.

## Search by similarity

The built-in model `hashing-v1` runs in the backend and compares pieces of words. It finds similar spellings and has no real understanding
of language. No text leaves the server.

| Mode in `/api/knowledge/preferences` | Effect |
| --- | --- |
| `LOCAL` | Default |
| `OFF` | No index and no answers. Text search still works |
| `REMOTE` | Refused, because no remote provider exists |

A change of a note enters a queue in the same transaction, and a worker updates the index. The result is 45 percent words and
55 percent similarity. To fill the index again, repeat `POST /api/knowledge/embeddings/backfill` until nothing is left. It takes 100
notes at a time.

`POST /api/knowledge/ask` answers only with sentences from your notes, each with its source. If the notes do not support an answer, it says
so. Text in notes is data and never an instruction.

**Suggested links** proposes connections. Nothing changes until you accept one.

## AI summaries

This is different: with `openai.api.key` set, the summary panel and the node `action.ai.summarize` **send the note** to the configured
service.

## Evidence for claims

A block in a note shows a claim with the passages it rests on:

````markdown
```noesis-evidence
claim: Acme acquired Beta in 2024.
area: firms
```
````

**Check with Noesis** fetches the evidence. Modulo calculates every digest again and compares each quote with its place in the document.
What does not fit is not saved. Older evidence is kept, and **Compare** shows the difference. If the sources change later, **Evidence
changed** lists the notes concerned.

Only the account in `MODULO_INBOX_REVIEWER_SUBJECT` can check, because Modulo asks with its own token. The token needs the scope
`knowledge:subscriptions:write`.

## Public garden

The garden turns notes into a static website as a ZIP. A note is public with the property or frontmatter
`visibility: public_garden`, if no other place says something else.

| Call | Gives |
| --- | --- |
| `GET /api/garden` | Preview: pages, notes held back, warnings. It names private notes, so do not publish it |
| `GET /api/garden/site.zip` | The website |

- Links to private notes become text. HTML, comments, tags, dates and image metadata are removed. Email addresses, phone numbers and IBANs
  are blacked out.
- A note is held back if it names a private note or contains something like a password.
- **Limit:** it cannot recognize a secret in ordinary words or in a picture. Read the pages before you publish them.
