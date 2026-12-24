---
type: guide
title: "Local development"
description: "Tools, the two ways to run Modulo, the tests, and what CI checks."
tags: ["development", "testing", "docker", "ci"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-164e2da859b5277df81c7d94
    resource: repo://.github/workflows/ci.yml
  - id: openwiki-source-9c06bd9d7d25770709e07c7c
    resource: repo://.mise.toml
  - id: openwiki-source-97ae9adf7f31e5151e176dc2
    resource: repo://backend/src/main/resources/application.properties
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Local development

`mise install` installs Java 21, Node 22 and Python in the versions of `.mise.toml`. You also need Docker. Maven comes as `./mvnw`.
Then run `npm ci` once in the root folder.

## The complete stack

```sh
docker compose up --build
```

| Service | Address |
| --- | --- |
| App | <http://localhost> |
| Backend | <http://localhost:8080> |
| Sign-in (Dex) | <http://localhost:8180>, `demo@modulo.local` with `demo` |
| Traces, metrics, dashboards | Jaeger `:16686`, Prometheus `:9090`, Grafana `:3000` |

The secrets in this file are examples for a laptop.

## The fast way

```sh
docker compose -f docker-compose.dev.yml up -d                    # database and sign-in
cd backend && SPRING_PROFILES_ACTIVE=dev ../mvnw spring-boot:run  # port 8080
npm run dev --workspace=frontend                                  # http://localhost:3000
```

Both stacks use the same ports, so run only one. With `VITE_API_PROXY_TARGET` the frontend uses another backend.

If you start the backend without a profile, set `SERVER_SERVLET_CONTEXT_PATH=/`. Otherwise every address begins with `/api/api`.

## Tests

| Command | Runs |
| --- | --- |
| `mise run check` | Everything below that CI needs |
| `npm run test:run --workspace=frontend` | Frontend tests |
| `npm run typecheck --workspace=frontend` | Types |
| `./mvnw -B verify` | Backend tests and coverage. Needs Docker and bubblewrap |
| `./mvnw -pl backend test -Dtest=OwnerIsolationTest` | One class |
| `mise run check-wasm` | Builds the example modules and compares them |

The backend suite takes 20 to 25 minutes in CI. There it runs without internet, so a test must not need any.

## CI

`Required checks` in `ci.yml` stands for the jobs in that file. Others start only when their files change:

| Workflow | Checks |
| --- | --- |
| `perf-gate.yml` | [Response times](../operations/observability.md#latency-gate) |
| `phase3-gate.yml` | A task through Praxis, with the backend killed in between |
| `state-acceptance.yml` | Plugin state with two accounts, backup and restore |
| `policy-ci.yml` | The OPA rules in `policy/` |
| `approval-signatures.yml` | The examples for signed decisions |
| `pack-assets.yml` | Copies of `shared/` are current |
| `publish-images.yml` | The images. On `main` it also publishes them |

## Local secrets

`scripts/setup-local-secrets.sh` can keep secrets encrypted with SOPS. Never commit `.env` files. For the commit rules see
[CONTRIBUTING.md](../../CONTRIBUTING.md).

## Common problems

| Problem | Reason |
| --- | --- |
| Every route gives `404` | The path is doubled. Set `SERVER_SERVLET_CONTEXT_PATH=/` |
| `401` after sign-in | Issuer, key address or audience do not fit. See [Sign-in problems](../operations/runbooks.md#sign-in-problems) |
| JAR plugins do not start | The system forbids user namespaces |
| `android-inventory.json is stale` | Run `npm run inventory:android --workspace=frontend` |
