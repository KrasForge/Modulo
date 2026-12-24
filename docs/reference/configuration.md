---
type: reference
title: "Configuration"
description: "The settings that the backend and the frontend read, with defaults."
tags: ["configuration", "environment", "reference"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-5b1af475c9f8912a25d599bb
    resource: repo://backend/src/main/java/com/modulo/blueprint/execution/TracePolicy.java
  - id: openwiki-source-44e3829ea1c25050b2b3e5d5
    resource: repo://backend/src/main/java/com/modulo/config/OpenTelemetryConfig.java
  - id: openwiki-source-97ae9adf7f31e5151e176dc2
    resource: repo://backend/src/main/resources/application.properties
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Configuration

Every setting can be an environment variable: write it in capitals and turn `.` and `-` into `_`. So
`modulo.security.rate-limit.enabled` is `MODULO_SECURITY_RATE_LIMIT_ENABLED`. A few have shorter names, which are listed below. Order: `application.properties`, then the profile, then the environment.

## Profiles

| Profile | For |
| --- | --- |
| none | Quick runs with H2 in memory. Address prefix `/api` |
| `docker` | Every server. PostgreSQL and Flyway |
| `dev` | Backend on your computer with the database from `docker-compose.dev.yml` |
| `test` | Tests |

## Required on a server

| Variable | Meaning |
| --- | --- |
| `SPRING_DATASOURCE_URL`, `_USERNAME`, `_PASSWORD` | Database |
| `SERVER_SERVLET_CONTEXT_PATH` | `/` |
| `MODULO_SECURITY_JWT_SECRET`, `MODULO_SECURITY_API_KEY`, `MODULO_SECURITY_ENCRYPTION_KEY` | Secrets. The defaults are public |
| `MODULO_SECURITY_OIDC_ISSUER_URI` | Address of the sign-in provider as the browser sees it |
| `MODULO_SECURITY_OIDC_JWK_SET_URI` | Where the backend fetches its keys |
| `MODULO_SECURITY_OIDC_AUDIENCE` | `modulo-api` |
| `MODULO_UPLOAD_DIR` | A lasting directory for attachments |

## Limits and work in the background

| Setting | Default |
| --- | --- |
| `modulo.security.rate-limit.requests-per-minute`, `.burst-capacity` | `300`, `100` |
| `modulo.attachments.max-file-size` | `10485760` |
| `modulo.attachments.allowed-content-types` | Pictures, PDF, text, Word |
| `modulo.workflow.scheduler.poll-ms` | `1000` |
| `modulo.workflow.retention.enabled` | `true` |
| `modulo.workflow.trace.redact-patterns` | Empty. Up to 16 plain texts, separated by `;`, that traces must not show |
| `modulo.blueprint.sandbox` | `wasm`, the only value |
| `modulo.plugins.isolation.memory-mb`, `.call-timeout-seconds`, `.start-timeout-seconds` | `384`, `10`, `30` |
| `modulo.plugins.broker.enabled` | `false` |
| `modulo.plugins.first-party-origins` | `https://github.com/Ikey168/Modulo` |
| `modulo.marketplace.trust.identity-regexp` | `.*`. Narrow it on a server |
| `modulo.state.delivery.enabled` | `true` |
| `modulo.features.enable-grpc` | `true`. Port `9090`, for plugins only |
| `management.server.port` | `8081`. Never make it public |

## Integrations

| Variable | For |
| --- | --- |
| `MODULO_INBOX_REVIEWER_SUBJECT` | Account that decides for Noesis and Metron, and sees alerts |
| `MODULO_INBOX_NOESIS_URL`, `MODULO_INBOX_METRON_URL` | Their MCP addresses |
| `MODULO_INBOX_ALERTMANAGER_URL` | For example `http://alertmanager:9093`. It has no login, so use it only on an internal network |
| `MODULO_LEDGER_OWNER_SUBJECT`, `MODULO_LEDGER_URL` | Bank ledger |
| `MODULO_PRAXIS_ENABLED`, `MODULO_PRAXIS_URL` | Praxis |
| `…_TOKEN_FILE`, `…_CA_FILE`, `…_CLIENT_CERT_FILE`, `…_CLIENT_KEY_FILE` | Token and mutual TLS for each of the four above |
| `NOESIS_INTAKE_MCP_URL`, `NOESIS_INTAKE_CREDENTIALS_FILE` | Information Intake |
| `MODULO_GMAIL_CLIENT_ID`, `MODULO_GMAIL_CLIENT_SECRET`, `MODULO_GMAIL_REDIRECT_URI` | Gmail |
| `MODULO_ENABLEBANKING_APP_ID`, `…_PRIVATE_KEY_FILE`, `…_REDIRECT_URL` | Banks |
| `MODULO_REMOTE_CREDENTIAL_KEY` | 32 bytes in Base64. Without it no tokens for other services can be stored |
| `MODULO_REMOTE_ALLOW_PRIVATE_NETWORKS` | `false` |
| `BLOCKCHAIN_PRIVATE_KEY` | Replace the public test key on a real network |
| `MODULO_INTEGRATIONS_IPFS_ENABLED` | `true` |
| `OPENAI_API_KEY` | AI summaries. Notes are sent to that service |
| `OTEL_EXPORTER_OTLP_ENDPOINT` | Traces. Empty means that none are sent |

## Frontend

A container reads `MODULO_OIDC_ISSUER` and its siblings when it starts, checks their characters and writes `/runtime-config.js` and
`/runtime-config.json`. The second is for Android and the MCP client.

| Variable at build time | Meaning |
| --- | --- |
| `VITE_OIDC_ISSUER`, `VITE_OIDC_CLIENT_ID`, `VITE_OIDC_AUDIENCE` | Used when there is no runtime file |
| `VITE_DEV_BYPASS_AUTH` | `true` signs in a made-up user. Only in the development server |
| `VITE_NOTE_WORKBENCH_ENABLED` | `false` starts without the workspace |

To add a setting, bind it in one class, give it a safe default, and add it here.
