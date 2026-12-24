#!/usr/bin/env bash
# Phase 3 exit gate (KrasForge/praxis-harness#9) against real processes; see gate.py.
# Usage: scripts/phase3-gate/run.sh [--desktop] [path-to-praxis-checkout]
# --desktop approves in the Electron app; it needs a display, the frontend built (frontend/dist), and
# `npm ci` done in the root and in desktop/ (there also `node node_modules/electron/install.js`).
# Without a path, krasforge/praxis is fetched at PRAXIS_REF. Needs Docker, uv, openssl, Java 21, Maven.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
PRAXIS_REF="${PRAXIS_REF:-67300de7d835fd252e8d5adb549ebb5f29319979}"
DESKTOP=()
if [ "${1:-}" = "--desktop" ]; then DESKTOP=(--desktop); shift; fi
PRAXIS="${1:-}"
if [ -z "$PRAXIS" ]; then
  PRAXIS="$(mktemp -d)/praxis"
  git init -q "$PRAXIS"
  git -C "$PRAXIS" fetch -q --depth 1 https://github.com/krasforge/praxis "$PRAXIS_REF"
  git -C "$PRAXIS" checkout -q FETCH_HEAD
fi
cd "$ROOT"
JAR="$(ls backend/target/backend-*.jar 2>/dev/null | head -1 || true)"
if [ -z "$JAR" ]; then
  mvn -B -q -pl backend -am package -DskipTests -Djacoco.skip=true
  JAR="$(ls backend/target/backend-*.jar | head -1)"
fi
exec uv run -q --no-project --with websockets --with cryptography python scripts/phase3-gate/gate.py \
  --praxis "$PRAXIS" --jar "$JAR" "${DESKTOP[@]}"
