---
type: feature
title: "Workspace"
description: "Notes, contexts, planner, canvas, databases and how edits without a connection are kept."
tags: ["workspace", "notes", "offline", "contexts"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-d7fa2244111065be95ca0f82
    resource: repo://.github/workflows/publish-images.yml
  - id: openwiki-source-1140f22e3249408ce84c11c7
    resource: repo://backend/src/main/resources/db/postgresql/V43__Note_search.sql
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Workspace

Everything is at `/app/<view>`. Dashboard, Blueprints, Executions, Approvals, Contexts, Packs, Marketplace and Recovery are always
there. Other views come with their plugin. Press Ctrl or Cmd with K to search and to run a command.

## Notes

- `[[Title]]` links to another note.
- The editor saves 900 ms after the last change. A failed save keeps your text and offers to try again.
- Up to 100 earlier versions are kept. The trash hides a note and does not delete it.
- **Referenced by** shows projects, decisions and other records that name the note.
- **Document text** reads the text of an attached PDF or picture. You check it before it goes into the note. The server needs
  `pdftotext` and `tesseract` for that; its image has both.

### Without a connection

Edits of existing notes wait on the device and are sent later. If someone changed the note meanwhile, both versions are kept and you
choose. New notes, attachments, links and tags need a connection.

## Contexts

A context is a place to come back to: the view, the note, the search, the cursor and text you have not sent.

| Keys | Do |
| --- | --- |
| Alt+Shift+S | Start a context here |
| Alt+Shift+1 … 9 | Save this place and go to that context |
| Alt+Shift+0 | Show all contexts |

They are stored on the server, unsent text included, so they follow you to another device.

## Planner, canvas, databases

| Feature | Good to know |
| --- | --- |
| Planner | A day is the note with the title `2026-07-21`. There is no other storage |
| Canvas | One record for each board |
| Database in a note | The note holds only its ID. Deleting the note keeps the data. Copying the block with the same ID shares it |
| Simulations | Draw a model, run it in the browser and go back and forth through the run. See [Chora](integrations.md#chora-in-the-browser) |
| Properties | Typed fields of notes, with saved queries as tables, lists, cards or boards |
| Universal Inbox | Collects captured items. This is not the inbox for [approvals](inbox.md) |

## Notes over the API

`GET /api/notes?limit=&before=` and `GET /api/note-links?limit=&after=` give pages. The app shows the newest 100 notes first and loads the
rest behind them. Views that need all notes wait for them.
