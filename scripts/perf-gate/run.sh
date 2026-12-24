#!/usr/bin/env bash
# The latency gate of #46: k6-tests/slo-gate.js against the packaged backend with 100,000 notes and
# 10,000 inbox cards of one owner and 130 plugins with a schema and records of their own (#73), then the same load while hostile plugins are installed (#45).
# Needs Docker, uv, openssl, Java 21 and bubblewrap. SECONDS_MEASURED (60) is the length of each part.
# Usage: scripts/perf-gate/run.sh [report directory]
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
cd "$ROOT"
JAR="$(ls backend/target/backend-*.jar 2>/dev/null | head -1 || true)"
if [ -z "$JAR" ]; then
  ./mvnw -B -q -pl backend -am package -DskipTests -Djacoco.skip=true
  JAR="$(ls backend/target/backend-*.jar | head -1)"
fi
exec uv run -q --no-project --with websockets --with cryptography python scripts/perf-gate/gate.py \
  --jar "$JAR" --report "${1:-$ROOT/k6-tests/results}"
