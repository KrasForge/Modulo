---
type: guide
title: "Modulo quickstart"
description: "What Modulo is, how to start it, the words it uses and where to read on."
tags: ["quickstart", "overview", "glossary"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-c1946204009fe3da323cbbb8
    resource: repo://dev/dex/config.yaml
  - id: openwiki-source-b79fbbd921df689b4bbdc82f
    resource: repo://docker-compose.yml
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Modulo quickstart

Modulo is a self-hosted workspace for notes, plugins and automations. Your data is in your own PostgreSQL. The same app runs in
the browser, as a desktop app and on Android.

```sh
docker compose up --build
```

Open <http://localhost> and sign in as `demo@modulo.local` with the password `demo`. For the faster development loop see
[Local development](getting-started/local-development.md).

## Words

| Word | Meaning |
| --- | --- |
| Workspace plugin | A view, note panel or editor action that a user installs. Runs in the browser |
| Pack | Several plugins, Blueprints and settings that are installed together |
| Blueprint | An automation drawn as a graph of nodes |
| Run | One execution of a Blueprint, stored step by step |
| Capability | A right that the owner grants to a Blueprint, such as `notes:write` |
| Approval | One person's decision about one step of one run |
| Card | One decision that another system waits for, shown in the inbox |
| Plugin state | Versioned JSON documents in which plugins keep their data |

## Where to go

| I want to | Page |
| --- | --- |
| understand the parts | [Architecture](architecture/overview.md), [Frontend](architecture/frontend.md) |
| know why something is as it is | [Decisions](architecture/decisions.md) |
| add a table or a plugin store | [Data and state](architecture/data-and-state.md) |
| change sign-in or data access | [Security model](architecture/security-model.md) |
| build an automation | [Blueprints](features/blueprints.md), [Node reference](reference/blueprint-nodes.md) |
| follow runs and decide | [Workflows and approvals](features/workflows-and-approvals.md), [Inbox](features/inbox.md) |
| write or attach a plugin | [Plugins](features/plugins.md), [Packs](features/packs.md) |
| use notes and search | [Workspace](features/workspace.md), [Knowledge](features/knowledge.md) |
| connect Noesis, Praxis, Metron, Gmail or a bank | [Integrations](features/integrations.md) |
| work with threat intelligence | [Threat intelligence](features/threat-intelligence.md) |
| build the Android or desktop app | [Mobile and desktop](features/mobile-and-desktop.md) |
| run a server | [Deployment](operations/deployment.md), [Database](operations/database.md), [Runbooks](operations/runbooks.md) |
| look up a setting | [Configuration](reference/configuration.md) |

Playbooks for a security incident are in [INCIDENT-RESPONSE.md](../INCIDENT-RESPONSE.md). Planned work is in the
[GitHub issues](https://github.com/KrasForge/Modulo/issues).
