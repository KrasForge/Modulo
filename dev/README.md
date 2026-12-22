# Configuration of the local stack

Mounted by [`docker-compose.yml`](../docker-compose.yml); development only.

- `otel/`: OpenTelemetry collector
- `monitoring/`: Prometheus, Loki and Grafana data sources
- `opa/`: OPA with decision logging

Alert rules, dashboards and every deployment live in [KrasForge/Oikos](https://github.com/KrasForge/Oikos).
The local sign-in provider and its demo account are in [`dex/config.yaml`](dex/config.yaml).
