---
type: operations
title: "Observability"
description: "Health, metrics, traces, logs, audit records and the response-time gate."
tags: ["monitoring", "metrics", "tracing", "performance"]
verified:
  - by: openwiki/0.11.0
    at: 2026-12-24T02:14:58.060Z
sources:
  - id: openwiki-source-8d9fc3b0539e1b7d2e560786
    resource: repo://backend/src/main/java/com/modulo/observability/HttpTracing.java
  - id: openwiki-source-54e46bd307f3ae0250ebe255
    resource: repo://k6-tests/slo-gate.js
  - id: openwiki-source-461f7d51e77aacc71c0eb490
    resource: repo://scripts/perf-gate/gate.py
generated: { by: "claude-code", at: "2026-12-24T02:14:58.060Z" }
---

# Observability

## Health

| Address | Says |
| --- | --- |
| `GET /api/health` | The backend runs |
| `GET /api/health/ready` | The database answers |
| `GET /api/health/detailed` | Database and memory |
| `:8081/actuator/health/liveness`, `/readiness` | For a cluster |
| `GET /health` of the frontend | nginx runs |

If the backend is alive but not ready, look at the database. Do not make the time limits longer to hide it.

## Metrics

`:8081/actuator/prometheus` has request times, memory, the database pool and these numbers about Blueprints:

| Metric | Meaning |
| --- | --- |
| `modulo_workflow_runs`, `modulo_workflow_run_rate` | Runs by state |
| `modulo_workflow_run_latency_seconds` | Duration, waiting included |
| `modulo_workflow_queue_depth` | Waiting starts |
| `modulo_workflow_schedule_lag_seconds` | How late schedules are |

They cover the whole database, so take `max` over several instances and not `sum`. They carry no names of owners or Blueprints. Keep it that
way. Alert rules and dashboards are in `Oikos/infrastructure/60-observability-dr/monitoring/`. Under the profile `docker`, set
`MANAGEMENT_ENDPOINTS_WEB_EXPOSURE_INCLUDE` to include `prometheus`.

## Traces

Set `OTEL_EXPORTER_OTLP_ENDPOINT` to an address for OTLP over gRPC. Without it nothing is sent. Every request is traced, and the answer
carries `X-Trace-ID`. Requests to Praxis and Noesis pass the trace on. Others do not get it.

Traces never contain tokens, notes, search words or complete addresses. Keep it that way.

## Logs and audit

The backend logs to standard output. `SECURITY_AUDIT` holds sign-ins, refusals and limits.

`audit_events` records each access to a single note, and decisions about Praxis effects. `GET /api/audit` shows you your own. Lists are
not recorded.

## Latency gate

`scripts/perf-gate/run.sh` measures the packaged backend with 100,000 notes and 10,000 cards of one owner. It needs Docker, `uv`, `openssl`,
Java 21 and bubblewrap.

| Operation | 95 of 100 requests must be faster than |
| --- | --- |
| Reading | 180 ms |
| Writing | 450 ms |
| Searching for one or two letters that no note has | 1,000 ms |

- Requests come at a fixed rate, so a slow answer does not slow down the next ones.
- The same load runs again while hostile plugins use up memory or crash.
- More than one wrong answer in a thousand fails too.

No backend image is published if this gate fails. The other suites in `k6-tests/` are for use by hand.
