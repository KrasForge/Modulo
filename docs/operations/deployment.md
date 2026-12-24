---
type: operations
title: "Deployment"
description: "Where Modulo runs, how images are published, how a release goes live, and how to go back."
tags: ["deployment", "images", "release", "rollback"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-d7fa2244111065be95ca0f82
    resource: repo://.github/workflows/publish-images.yml
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Deployment

This repository holds the Dockerfiles and the local stack. Everything for a server is in
[KrasForge/Oikos](https://github.com/KrasForge/Oikos). Paths below that begin with `Oikos/` are there.

| Target | Folder |
| --- | --- |
| Server with Docker Compose | `Oikos/clusters/netcup-compose/` |
| Raspberry Pi 5 | `Oikos/clusters/pi-compose/` |
| Cluster, with external plugins | `Oikos/apps/modulo/` |

## Images

`publish-images.yml` builds `modulo-backend`, `modulo-frontend` and `modulo-script-sandbox` and starts each one once. On `main`, a workflow
of Oikos also pushes, signs and describes them. The backend image is only published after the [latency gate](observability.md#latency-gate).

Use an image by its digest and never by `latest`. The backend runs without root rights.

## First installation

In `Oikos/clusters/netcup-compose`:

```sh
./init-env.sh https://modulo.example.com
../../infrastructure/30-identity-gateway/authelia/init.sh generated/sign-in USER EMAIL "FULL NAME"
docker compose -f compose.yml up -d --build
MODULO_URL=https://modulo.example.com ./status.sh
```

The address must be `https://`. Only Caddy is open to the internet. The backend gets `SERVER_SERVLET_CONTEXT_PATH=/`, as in every Compose
file.

## Release

```sh
./release.sh deploy FRONTEND@sha256:DIGEST BACKEND@sha256:DIGEST
```

The script makes a backup, tries the new migrations on a restored copy, replaces the two containers and checks sign-in and one note. If
that fails, it goes back to the previous images.

`./release.sh rollback` changes only the images and never the database. That is why each migration must work with the previous release.

## Backend needs

- PostgreSQL 16 with the extensions `vector` and `pg_trgm`.
- A lasting volume for `MODULO_UPLOAD_DIR`.
- User namespaces, if JAR plugins are to run. See [Plugins](../features/plugins.md#jar-plugins).
- Only one instance runs schedules. Others wait.
- Never open the ports `8081` (management) and `9090` (plugins) to the internet.

Attached external plugins are described in [Plugins](../features/plugins.md#deploying-external-plugins).
