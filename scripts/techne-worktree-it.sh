#!/usr/bin/env bash
# Integration test of parked work (#70) against `techne worktree serve` and a git working copy of its own.
#
# Usage: scripts/techne-worktree-it.sh <techne-checkout>
# The checkout needs its .venv. Needs Maven. Nothing is written to the checkout.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TECHNE="$(cd "${1:?path of the Techne checkout}" && pwd)"
WORK="$(mktemp -d)"
PID=""
cleanup() { [ -z "$PID" ] || { kill "$PID" 2>/dev/null || true; wait "$PID" 2>/dev/null || true; }; rm -rf "$WORK"; }
trap cleanup EXIT
export PYTHONDONTWRITEBYTECODE=1

git -c init.defaultBranch=main init -q "$WORK/lamp"
echo one > "$WORK/lamp/a.txt"
git -C "$WORK/lamp" add a.txt
git -C "$WORK/lamp" -c user.name=test -c user.email=test@example.test commit -q -m first
echo two > "$WORK/lamp/a.txt"
printf '[repositories]\nlamp = "%s"\n' "$WORK/lamp" > "$WORK/repositories.toml"
(umask 077 && openssl rand -hex 32 | tr -d '\n' > "$WORK/token")
PORT="$(python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
TECHNE_WORKTREE_TOKEN="$(cat "$WORK/token")" "$TECHNE/.venv/bin/techne" worktree serve --config "$WORK/repositories.toml" --port "$PORT" > "$WORK/log" 2>&1 &
PID=$!
for _ in $(seq 1 60); do (exec 3<>"/dev/tcp/127.0.0.1/$PORT") 2>/dev/null && break; sleep 0.25; done

export WORKTREE_IT_URL="http://127.0.0.1:$PORT/mcp" WORKTREE_IT_TOKEN_FILE="$WORK/token" WORKTREE_IT_COPY="$WORK/lamp"
cd "$ROOT/backend"
../mvnw -q -o test -Dtest=CapsuleUpstreamIntegrationTest -Djacoco.skip=true || { tail -n 40 "$WORK/log"; exit 1; }
