#!/usr/bin/env bash
# Integration test of the reviewer inbox (#42) against the real servers of Noesis and Metron.
#
# Starts both on this machine with tokens and temporary data, then runs InboxUpstreamIntegrationTest:
# cards from their queues, decisions back to them. Nothing is written to the two checkouts.
# Praxis has its own script, praxis-host-it.sh.
#
# Usage: scripts/inbox-upstreams-it.sh <noesis-checkout> <metron-checkout>
# Each checkout needs its .venv. Needs Docker and Maven.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
NOESIS="$(cd "${1:?path of the Noesis checkout}" && pwd)"
METRON="$(cd "${2:?path of the Metron checkout}" && pwd)"
WORK="$(mktemp -d)"
PIDS=()
cleanup() {
  for pid in "${PIDS[@]}"; do kill "$pid" 2>/dev/null || true; wait "$pid" 2>/dev/null || true; done
  rm -rf "$WORK"
}
trap cleanup EXIT
export PYTHONDONTWRITEBYTECODE=1
cd "$WORK"

free_port() { python3 -c 'import socket; s = socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])'; }
NOESIS_PORT="$(free_port)"
METRON_PORT="$(free_port)"
(umask 077 && openssl rand -hex 32 | tr -d '\n' > token
 printf '{"%s": {"client_id": "modulo", "scopes": ["knowledge:read", "knowledge:reviews:write"]}}' "$(cat token)" > noesis.json
 printf '{"%s": {"client_id": "modulo", "scopes": ["metron:read", "metron:approve", "metron:circuit:reset"]}}' "$(cat token)" > metron.json)

# Changes what Noesis or Metron holds, as their own programs do. The test calls it as well.
cat > change_noesis.py <<'PY'
import sys
from noesis.control import Control
from noesis.settings import Settings
control = Control(Settings.load().control)
def pair(n, **more):
    return (n / 100, {"asset": "firms", "left_key": f"L{n}", "right_key": f"R{n}", "score": n / 100, "evidence": {"why": "x" * 300}} | more)
command = sys.argv[1]
if command == "seed":
    control.propose("entity_match", "demo", {f"m:{n}": pair(n) for n in range(1, 13)}, complete="m:")
    control.propose("claim_conflict", None, {"Acme owns Beta.": (1.0, {"claim": "Acme owns Beta.", "sides": {}})})
elif command == "change":  # without an event, which is how Noesis does it
    control.propose("entity_match", "demo", {"m:2": pair(2, score=0.99)})
elif command == "drop":
    control.propose("entity_match", "demo", {f"m:{n}": pair(n) for n in range(1, 12)}, complete="m:")
elif command == "decide":
    item = next(i for i in control.reviews(kind="entity_match", limit=50)["items"] if i["subject"] == "m:" + sys.argv[2])
    control.resolve(item["id"], "rejected", "somebody else")
elif command == "show":
    for item in control.reviews(status=None, limit=50)["items"]:
        print(item["subject"], item["status"], item["decided_by"], item["note"], sep="|")
PY
cat > change_metron.py <<'PY'
import sys
from pathlib import Path
from mcp_lake import lake_at, make
from metron.orchestrator import backfill, circuit
home, command = Path(sys.argv[1]), sys.argv[2]
lake = make(home) if command == "seed" else lake_at(home)
def hold(who):
    return backfill.start(lake.assets, lake.catalog, lake.ledger, "bronze", "..", 1, held_for=who)["backfill"]
if command == "seed":
    hold("agent"), hold("agent"), hold("agent")
    circuit.trip(lake.ledger, "bronze", "run", ["the source has no column amount"])
elif command == "decide":
    lake.ledger.decide(sys.argv[3], "REJECTED", "somebody else", "no")
elif command == "trip":
    circuit.trip(lake.ledger, "bronze", "run", ["the source has no column place"])
elif command == "show":
    for key in lake.ledger.backfills():
        run = backfill.status(lake.ledger, key)
        print(key, run["state"], run["approval"]["decided_by"], run["approval"]["reason"], sep="|")
    print("circuit", *lake.ledger.tripped(), sep="|")
PY
mkdir metron-home
cat > noesis.sh <<SH
#!/bin/sh
cd "$WORK" && NOESIS_HOME="$WORK/noesis-home" PYTHONPATH="$NOESIS/src" exec "$NOESIS/.venv/bin/python" "$WORK/change_noesis.py" "\$@"
SH
cat > metron.sh <<SH
#!/bin/sh
cd "$WORK" && PYTHONPATH="$METRON/src:$METRON/tests/mcp" exec "$METRON/.venv/bin/python" "$WORK/change_metron.py" "$WORK/metron-home" "\$@"
SH
chmod +x noesis.sh metron.sh
mkdir noesis-home packs
./noesis.sh seed && ./metron.sh seed

NOESIS_HOME="$WORK/noesis-home" NOESIS_PACKS_ROOT="$WORK/packs" NOESIS_METRON_ROOT="$WORK/none" NOESIS_COLD_ROOT="$WORK/none" \
  NOESIS_MCP_PORT="$NOESIS_PORT" NOESIS_MCP_AUTH_TOKENS_FILE="$WORK/noesis.json" PYTHONPATH="$NOESIS/src" \
  "$NOESIS/.venv/bin/python" -m noesis serve --transport http > noesis.log 2>&1 &
PIDS+=($!)
PYTHONPATH="$METRON/src" "$METRON/.venv/bin/python" -m metron.cli --assets metron-home/assets --root metron-home/lake \
  serve --http --port "$METRON_PORT" --tokens-file "$WORK/metron.json" > metron.log 2>&1 &
PIDS+=($!)
for port in "$NOESIS_PORT" "$METRON_PORT"; do
  for _ in $(seq 1 60); do (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null && break; sleep 0.5; done
  (exec 3<>"/dev/tcp/127.0.0.1/$port") 2>/dev/null || { tail -n 30 noesis.log metron.log; exit 1; }
done

export INBOX_IT_NOESIS_URL="http://127.0.0.1:$NOESIS_PORT/mcp" INBOX_IT_METRON_URL="http://127.0.0.1:$METRON_PORT/orchestrator/mcp"
export INBOX_IT_TOKEN_FILE="$WORK/token" INBOX_IT_NOESIS="$WORK/noesis.sh" INBOX_IT_METRON="$WORK/metron.sh"
cd "$ROOT/backend"
../mvnw -q -o test -Dtest=InboxUpstreamIntegrationTest -Djacoco.skip=true \
  || { tail -n 40 "$WORK/noesis.log" "$WORK/metron.log"; exit 1; }
