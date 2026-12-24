---
type: architecture
title: "Frontend"
description: "How the React app is divided, the core API, the two plugin layers, and the import rules that CI checks."
tags: ["frontend", "core-api", "packs", "lint"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-40756337da3b09f3e0b310ab
    resource: repo://frontend/.eslintrc.cjs
  - id: openwiki-source-f89c485fbe5fe69c27592f06
    resource: repo://frontend/src/appEntry.tsx
  - id: openwiki-source-2281d0dbd95077b8afad0d35
    resource: repo://frontend/src/core/index.ts
  - id: openwiki-source-03dd345a8f379a76a4b0d2a7
    resource: repo://frontend/src/features/workspace/plugins/types.ts
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Frontend

| Path in `frontend/src` | Contents |
| --- | --- |
| `core/` | `@modulo/core`, the only way to notes, links, tags and the graph |
| `features/workspace/` | The shell, the core views, shared models and stores |
| `features/workspace/plugins/` | Plugin runtime, `catalog.ts`, built-in plugins |
| `features/workspace/viewkit/` | The parts that screens are built from |
| `packs/<pack>/` | Views and plugins of one subject |
| `platform/` | What differs between web, Electron and Android |
| `services/` | REST, STOMP, plugin state, offline queues, reading of old data |
| `ui/` | Basic components |

## Start

`appEntry.tsx` mounts the boot-time feature packs and then renders the app. The workspace is one of them. With
`VITE_NOTE_WORKBENCH_ENABLED=false` the app starts without it, which some tests use.

A container writes its settings to `/runtime-config.js` at start. So one build can move between servers.

## The core API

```ts
import { createCoreAPI, type CoreNote } from '@modulo/core';
const api = createCoreAPI();
await api.requestCapabilities(['notes:write']);
const notes: CoreNote[] = await api.notes();
```

It has calls for notes, tags, links, the graph and Blueprints, and events such as `note.saved`. Capabilities asked for here are only
a wish of the interface. The server decides.

## Two plugin layers

| | Feature pack | Workspace plugin |
| --- | --- | --- |
| Mounted | When the app starts | When the user installs it |
| Adds | Routes and whole experiences | Views, panels, fences, editor actions, Blueprint nodes |
| Gets | The core API | A context with its own plugin state |

A plugin that is not installed is never loaded. If one fails, the others and the shell go on. See
[Plugins](../features/plugins.md#workspace-plugins).

## Domain pack folders

Each folder in `src/packs/` holds the views, helpers, plugin entry files and tests of one subject, such as `health-training` or
`electronics`. What several packs or the shell need stays in `features/workspace/`, for example the data models. The planner, the
search and the backup read the records of every pack.

## Core boundary

Feature code must not import `workspaceApi`, `types` or `useWorkspaceData` from `features/workspace`. The reason is
[decision B2](decisions.md#core-experience-boundary).

```sh
cd frontend
npm run lint:boundary:ci      # what CI runs
```

This check uses a configuration of its own, so other lint findings cannot hide a violation.

## Pack boundary

Code in `src/packs/a/` must not import from `src/packs/b/`. Move shared code to `features/workspace/`. The same job checks it.

## Other rules

- No `localStorage` and no `sessionStorage`. Use plugin state, or `services/deviceDocuments` for data of one device.
- Screens use the view kit. `houseStyle.test.ts` fails on a raw `<select>` or raw colour classes.
- A changed plugin can make the Android inventory stale. Run `npm run inventory:android`; it writes to `evidence/android/`.
