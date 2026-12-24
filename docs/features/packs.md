---
type: feature
title: "Packs"
description: "The three kinds of packs, the manifest, and how an installation can be undone."
tags: ["packs", "manifest", "installation"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-cd2310838305238314924804
    resource: repo://backend/src/main/java/com/modulo/pack/PackService.java
  - id: openwiki-source-fdcc1dede21c7194338525ff
    resource: repo://backend/src/main/java/com/modulo/pack/WorkspacePackService.java
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Packs

| Kind | Where | Installs |
| --- | --- | --- |
| Catalog pack | **Marketplace → Packs** | Plugins and example Blueprints |
| Workspace pack, manifest v2 | **Packs**, written in **Pack Studio** | Plugins, Blueprints, properties, templates, queries, views and more |
| Manifest v1 | Old pack manager | Nodes and Blueprints. Do not use it for new packs |

The catalog packs are in `PACKS` in `frontend/src/features/workspace/plugins/packs.ts`. They cover subjects such as finance, health, research,
homelab, music, electronics and threat intelligence. A pack counts as installed when all its parts are there. You can remove each part
by itself, and its data stays.

## Manifest v2

The schema is `backend/src/main/resources/pack-manifest-v2.schema.json`. Backend and frontend check against it. Start from an example in
`shared/packs/`.

- `id` is like a domain name backwards, and `version` has three numbers.
- `resources` lists the parts. Each has an `id` that must not change, a `kind`, what it `requires`, its `capabilities` and a `spec`.
- `capabilities` lists all of them again at the top. That asks for consent and grants nothing.
- `policies` is always `{"upgrade": "preserve-user-content", "removal": "preserve-user-content", "demoData": "opt-in"}`.
- At most 256 resources and 2 MiB. Unknown fields are refused.

`POST /api/packs/validate` checks a manifest and changes nothing. After a change in `shared/`, run `python3 scripts/sync-pack-assets.py`.
CI compares the copies.

## Installing

1. `POST /api/workspace-packs/plans` makes a plan with all changes and capabilities.
2. `POST /api/workspace-packs/plans/{id}/apply` carries out exactly this plan. You must repeat the list of capabilities.

Everything happens in one transaction: either all of it or nothing. A plan becomes invalid when a dependency changes. A version, once
installed, can never get other content.

Rollback and removal are plans too. What you wrote or changed is kept. A pack that another one needs cannot be removed.

## Shipped examples

| Manifest in `shared/packs` | For |
| --- | --- |
| `knowledge-base.v2.json` | Notes with properties, queries and a dashboard |
| `security-audit.v2.json` | A security audit with an approved report |
| `personal-harness.v2.json` | Capture notes and let Noesis triage them, see `packs/personal-harness/README.md` |
