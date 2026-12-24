#!/usr/bin/env bash
# Integration test of Modulo's Praxis client (#525) against a real Praxis host.
#
# Builds an internal CA, the Praxis server certificate, Modulo's client certificate and a
# certificate from an unrelated CA; generates Modulo's bearer token with
# `python -m praxis.host token --client modulo`; starts `praxis.host serve` with the fake
# and local executors, mutual TLS and a delegating Modulo client; then runs
# PraxisHostIntegrationTest, PraxisStreamHostIntegrationTest (MODULO-01) and
# PraxisSignedDecisionHostIntegrationTest (MODULO-02: an Ed25519 decision signer, a human
# effect policy and a loopback message_send receiver) and PraxisTriggerHostIntegrationTest
# (#68: signed events start workflows; the host is killed and started again; skipped by a host
# without triggers). All but the first need Docker.
#
# Usage: scripts/praxis-host-it.sh [path-to-praxis-checkout]
# Without a path, krasforge/praxis is cloned at PRAXIS_REF. Needs uv, openssl and Maven.
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
PRAXIS_REF="${PRAXIS_REF:-67300de7d835fd252e8d5adb549ebb5f29319979}"
PORT="${PRAXIS_IT_PORT:-18443}"
HOOK_PORT="${PRAXIS_IT_HOOK_PORT:-18444}"
WORKER_PORT="${PRAXIS_IT_WORKER_PORT:-18445}"
REGISTRY_PORT="${PRAXIS_IT_REGISTRY_PORT:-18446}"
WORK="$(mktemp -d)"
HOOK_PID=""
WORKER_PID=""
cleanup() {
  if [ -n "$WORKER_PID" ]; then kill "$WORKER_PID" 2>/dev/null || true; wait "$WORKER_PID" 2>/dev/null || true; fi
  if [ -f "$WORK/host.sh" ]; then bash "$WORK/host.sh" stop; fi
  if [ -n "$HOOK_PID" ]; then kill "$HOOK_PID" 2>/dev/null || true; wait "$HOOK_PID" 2>/dev/null || true; fi
  rm -rf "$WORK"
}
trap cleanup EXIT

PRAXIS="${1:-}"
if [ -z "$PRAXIS" ]; then
  PRAXIS="$WORK/praxis"
  git init -q "$PRAXIS"
  git -C "$PRAXIS" fetch -q --depth 1 https://github.com/krasforge/praxis "$PRAXIS_REF"
  git -C "$PRAXIS" checkout -q FETCH_HEAD
fi

cd "$WORK"
mkdir -p data
cert() { # name, CN, CA key, CA cert, extensions
  openssl req -newkey rsa:2048 -nodes -keyout "$1.key" -out "$1.csr" -subj "/CN=$2" 2>/dev/null
  openssl x509 -req -in "$1.csr" -CA "$4" -CAkey "$3" -CAcreateserial -out "$1.pem" -days 2 ${5:+-extfile "$5"} 2>/dev/null
}
openssl req -x509 -newkey rsa:2048 -nodes -keyout ca.key -out ca.pem -days 2 -subj "/CN=praxis-it internal CA" \
  -addext "basicConstraints=critical,CA:TRUE" -addext "keyUsage=critical,keyCertSign,cRLSign" 2>/dev/null
openssl req -x509 -newkey rsa:2048 -nodes -keyout rogue-ca.key -out rogue-ca.pem -days 2 -subj "/CN=unrelated CA" 2>/dev/null
printf 'subjectAltName=DNS:localhost,IP:127.0.0.1\nauthorityKeyIdentifier=keyid,issuer\nbasicConstraints=CA:FALSE\n' > server.ext
cert server localhost ca.key ca.pem server.ext
cert modulo modulo ca.key ca.pem
cert worker praxis-worker ca.key ca.pem
cert rogue modulo rogue-ca.key rogue-ca.pem

# The token goes to stderr once; the [[clients]] block with its digest to stdout.
(cd "$PRAXIS" && uv run -q --with uvicorn python -m praxis.host token --client modulo) 2> token.out > client.toml
grep -o 'praxis_[A-Za-z0-9_-]*' token.out > token
chmod 600 token ./*.key
DIGEST="$(sed -n 's/^token_sha256 = "\(.*\)"$/\1/p' client.toml)"
export PRAXIS_WORKER_TOKEN="$(openssl rand -hex 32)" PRAXIS_DISPATCH_TOKEN="$(openssl rand -hex 32)"
REGISTRATION_DIGEST="$(printf '%s' "$PRAXIS_WORKER_TOKEN" | sha256sum | cut -d' ' -f1)"
DISPATCH_DIGEST="$(printf '%s' "$PRAXIS_DISPATCH_TOKEN" | sha256sum | cut -d' ' -f1)"

# Modulo's approval signing key (MODULO-02): Praxis trusts only the public half in host.toml.
openssl genpkey -algorithm ed25519 -outform DER -out sign.key.der 2>/dev/null
openssl pkey -inform DER -in sign.key.der -pubout -outform DER -out sign.pub.der 2>/dev/null
SIGN_PUB="$(base64 -w0 sign.pub.der)"
chmod 600 sign.key.der

# A message_send receiver: deduplicates by idempotency key and answers status lookups.
cat > hook.py <<'PY'
import json, sys
from http.server import BaseHTTPRequestHandler, HTTPServer
sent = {}
class Hook(BaseHTTPRequestHandler):
    def log_message(self, *args): pass
    def reply(self, status, body):
        raw = json.dumps(body).encode()
        self.send_response(status); self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw))); self.end_headers(); self.wfile.write(raw)
    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        sent.setdefault(body["idempotency_key"], {"count": 0, "text": body["text"]})["count"] += 1
        self.reply(200, {"id": body["idempotency_key"]})
    def do_GET(self):
        key = self.path.rsplit("/", 1)[-1]
        if key in sent: self.reply(200, {"delivered": True, "id": key, "count": sent[key]["count"]})
        else: self.reply(404, {"error": "not_found"})
HTTPServer(("127.0.0.1", int(sys.argv[1])), Hook).serve_forever()
PY
python3 hook.py "$HOOK_PORT" &
HOOK_PID=$!

cat > host.toml <<EOF
data_dir = "$WORK/data"
executors = ["fake", "local"]

[server]
host = "127.0.0.1"
port = $PORT
tls_certfile = "$WORK/server.pem"
tls_keyfile = "$WORK/server.key"
tls_client_ca = "$WORK/ca.pem"

[worker_server]
host = "127.0.0.1"
port = $REGISTRY_PORT
tls_certfile = "$WORK/server.pem"
tls_keyfile = "$WORK/server.key"
tls_client_ca = "$WORK/ca.pem"

[[clients]]
id = "modulo"
token_sha256 = "$DIGEST"
roles = ["submit", "read", "control", "approve", "publish"]
delegate = true

[[decision_signers]]
id = "modulo-it"
client = "modulo"
public_key = "$SIGN_PUB"

[[effect_policy]]
kind = "message_send"
target = "ops"
policy = "human"
approvers = ["modulo/*"]

[[effect_policy]]
kind = "message_send"
target = "modulo/commands"
policy = "human"
approvers = ["modulo/*"]

[[effects]]
kind = "message_send"
adapter = "webhook"
base_url = "http://127.0.0.1:$HOOK_PORT"

[remote]
executors = ["remote"]
dispatch_token_env = "PRAXIS_DISPATCH_TOKEN"
heartbeat_ttl_seconds = 10

[[remote.workers]]
id = "worker-1"
url = "http://127.0.0.1:$WORKER_PORT"
token_sha256 = "$REGISTRATION_DIGEST"
EOF

# A remote worker (Praxis #297): registers at the host with its own token over mutual TLS,
# runs the local executor under the advertised name "remote", and accepts dispatch only with
# the host's dispatch token.
cat > worker.toml <<EOF
worker_id = "worker-1"
data_dir = "$WORK/worker-data"
registry_url = "https://127.0.0.1:$REGISTRY_PORT"
registration_token_env = "PRAXIS_WORKER_TOKEN"
dispatch_token_sha256 = "$DISPATCH_DIGEST"
executors = { remote = "local" }
capacity = 2
heartbeat_seconds = 1
registry_ca_file = "$WORK/ca.pem"
registry_client_certfile = "$WORK/worker.pem"
registry_client_keyfile = "$WORK/worker.key"

[server]
host = "127.0.0.1"
port = $WORKER_PORT
EOF

# Signed events and triggers (#68), once the host knows them.
EVENTS=""
if grep -q event_signers "$PRAXIS/src/praxis/host/config.py"; then
  EVENTS=1
  cat >> host.toml <<EOF

[[event_signers]]
id = "modulo-outbox"
client = "modulo"
public_key = "$SIGN_PUB"
types = ["modulo.capture.created", "modulo.note.saved", "modulo.link.created", "modulo.ledger.imported", "modulo.gate.resolved"]
EOF
fi

(cd "$PRAXIS" && uv run -q --with uvicorn python -m praxis.host check --config "$WORK/host.toml")
# The test of the triggers kills the host in the middle of its work and starts it again.
cat > host.sh <<EOF
set -u
cd "$WORK"
if [ "\$1" = stop ]; then
  kill -9 -- "-\$(cat host.pid)" 2>/dev/null
  while kill -0 -- "-\$(cat host.pid)" 2>/dev/null; do sleep 0.1; done
  exit 0
fi
cd "$PRAXIS"
setsid uv run -q --with uvicorn python -m praxis.host serve --config "$WORK/host.toml" >> "$WORK/host.log" 2>&1 < /dev/null &
echo \$! > "$WORK/host.pid"
for _ in \$(seq 1 60); do
  code="\$(curl -s -o /dev/null -w '%{http_code}' --cacert "$WORK/ca.pem" --cert "$WORK/modulo.pem" --key "$WORK/modulo.key" "https://127.0.0.1:$PORT/v1/health")"
  case "\$code" in 200|401|403) exit 0;; esac
  sleep 1
done
exit 1
EOF
if ! bash host.sh start; then cat host.log; exit 1; fi
(cd "$PRAXIS" && exec uv run -q --with uvicorn python -m praxis.host worker --config "$WORK/worker.toml") > worker.log 2>&1 &
WORKER_PID=$!
for _ in $(seq 1 60); do
  code="$(curl -s -o /dev/null -w '%{http_code}' -X POST "http://127.0.0.1:$WORKER_PORT/v1/worker" || true)"
  [ "$code" = "403" ] || [ "$code" = "422" ] && break
  sleep 1
done
if ! kill -0 "$WORKER_PID" 2>/dev/null; then cat worker.log; exit 1; fi

export PRAXIS_IT_URL="https://127.0.0.1:$PORT"
export PRAXIS_IT_CA="$WORK/ca.pem" PRAXIS_IT_CERT="$WORK/modulo.pem" PRAXIS_IT_KEY="$WORK/modulo.key"
export PRAXIS_IT_TOKEN_FILE="$WORK/token"
# The sandbox of the local executor reaches only system paths, so not a Python of mise or pyenv.
if [ -x /usr/bin/python3 ]; then PRAXIS_IT_PYTHON=/usr/bin/python3; else PRAXIS_IT_PYTHON="$(command -v python3)"; fi
export PRAXIS_IT_PYTHON
export PRAXIS_IT_SIGN_KEY="$WORK/sign.key.der" PRAXIS_IT_SIGN_PUB="$WORK/sign.pub.der"
export PRAXIS_IT_HOOK_URL="http://127.0.0.1:$HOOK_PORT"
export PRAXIS_IT_REMOTE_EXECUTOR="remote"
export PRAXIS_IT_ROGUE_CERT="$WORK/rogue.pem" PRAXIS_IT_ROGUE_KEY="$WORK/rogue.key"
[ -z "$EVENTS" ] || export PRAXIS_IT_RESTART="$WORK/host.sh"
cd "$ROOT"
./mvnw -q -pl backend -am test -Dtest='PraxisHostIntegrationTest,PraxisStreamHostIntegrationTest,PraxisSignedDecisionHostIntegrationTest,PraxisTriggerHostIntegrationTest' -Dsurefire.failIfNoSpecifiedTests=false -Djacoco.skip=true \
  || { echo "--- praxis host log"; tail -50 "$WORK/host.log"; echo "--- worker log"; tail -30 "$WORK/worker.log"; exit 1; }
