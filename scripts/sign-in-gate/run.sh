#!/usr/bin/env bash
# Sign-in from end to end (#62): the packaged backend and the built frontend behind Caddy, with the Authelia
# image and settings of Oikos. journey.mjs signs in with the password, registers a passkey (a virtual
# authenticator of Chromium), signs in with the passkey alone, and reads what the browser and the API say.
# This script then checks that both times it was the same account, stored as (issuer, subject).
# Needs Docker, openssl, git, Java 21 for the build, `npm ci` done, and frontend/dist (npm run build).
# Usage: scripts/sign-in-gate/run.sh [path-to-oikos-checkout]
# Without a path, krasforge/oikos is fetched at OIKOS_REF. Everything it starts is removed at the end.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
OIKOS_REF="${OIKOS_REF:-50718f029db6b1612fe6217c7caccfeffff0e87f}"
AUTHELIA=authelia/authelia:4.39.28@sha256:bd97cff4fcbf715b5ff1f9ae286afbe6033afce385302520b0368122d43a6f54
HOST=modulo.example.test ISSUER=https://modulo.example.test/sso
WORK="$(mktemp -d)"
NET="sign-in-gate-$(openssl rand -hex 4)"
passed=
finish() {
  [ -n "$passed" ] || for name in authelia backend caddy; do echo "== $name" >&2; docker logs --tail 40 "$NET-$name" >&2 2>&1 || true; done
  for name in caddy backend authelia db; do docker rm -f "$NET-$name" >/dev/null 2>&1 || true; done
  docker network rm "$NET" >/dev/null 2>&1 || true
  rm -rf "$WORK"
}
trap finish EXIT

OIKOS="${1:-}"
if [ -z "$OIKOS" ]; then
  OIKOS="$WORK/oikos"
  git init -q "$OIKOS"
  git -C "$OIKOS" fetch -q --depth 1 https://github.com/krasforge/oikos "$OIKOS_REF"
  git -C "$OIKOS" checkout -q FETCH_HEAD
fi
SETTINGS="$(cd "$OIKOS" && pwd)/infrastructure/30-identity-gateway/authelia"
cd "$ROOT"
JAR="$(ls backend/target/backend-*.jar 2>/dev/null | head -1 || true)"
if [ -z "$JAR" ]; then
  ./mvnw -B -q -pl backend -am package -DskipTests -Djacoco.skip=true
  JAR="$(ls backend/target/backend-*.jar | head -1)"
fi
[ -f frontend/dist/index.html ] || { echo 'frontend/dist is missing: npm run build --workspace=frontend' >&2; exit 2; }

PASSWORD="$(openssl rand -hex 16)"
SIGN_IN_PASSWORD="$PASSWORD" AUTHELIA_IMAGE="$AUTHELIA" "$SETTINGS/init.sh" "$WORK/sign-in" owner owner@example.test 'Test Owner' >/dev/null
openssl req -x509 -newkey ec -pkeyopt ec_paramgen_curve:P-256 -nodes -days 2 -subj "/CN=$HOST" -addext "subjectAltName=DNS:$HOST" \
  -keyout "$WORK/tls.key" -out "$WORK/tls.pem" 2>/dev/null
# Chromium offers no passkeys on a page with a certificate error, so it is told to trust this one key.
SPKI="$(openssl x509 -in "$WORK/tls.pem" -pubkey -noout | openssl pkey -pubin -outform DER | openssl dgst -sha256 -binary | base64)"
printf 'window.__MODULO_CONFIG__ = {"oidcIssuer":"%s","oidcClientId":"modulo-frontend","oidcAudience":"modulo-api"};\n' "$ISSUER" > "$WORK/runtime-config.js"
cat > "$WORK/Caddyfile" <<'CADDY'
{
	auto_https off
	admin off
}
# As in Oikos: Authelia answers only requests that came in over HTTPS under its public name.
(authelia) {
	reverse_proxy authelia:9091 {
		header_up X-Forwarded-Proto https
		header_up X-Forwarded-Host modulo.example.test
	}
}
http://caddy:8081 {
	handle /sso/jwks.json {
		import authelia
	}
}
https://modulo.example.test {
	tls /work/tls.pem /work/tls.key
	handle /api/* {
		reverse_proxy backend:8080
	}
	handle /ws* {
		reverse_proxy backend:8080
	}
	handle /sso* {
		import authelia
	}
	handle /runtime-config.js {
		root * /work
		file_server
	}
	handle {
		root * /dist
		try_files {path} /index.html
		file_server
	}
}
CADDY
chmod 755 "$WORK"; chmod 644 "$WORK/tls.key"

start() { # name, docker arguments
  local name=$1; shift
  docker run -d --name "$NET-$name" --network "$NET" --network-alias "$name" "$@" >/dev/null
}
psql() { docker exec "$NET-db" psql -U modulo -d modulo -At -c "$1"; }
wait_for() { # seconds, what, command
  local end=$((SECONDS + $1)) what=$2; shift 2
  until "$@" >/dev/null 2>&1; do
    ((SECONDS < end)) || { echo "$what did not start." >&2; exit 1; }
    sleep 1
  done
}
docker network create "$NET" >/dev/null
start db -e POSTGRES_USER=modulo -e POSTGRES_PASSWORD=modulo -e POSTGRES_DB=modulo pgvector/pgvector:pg16
wait_for 90 PostgreSQL docker exec "$NET-db" pg_isready -h 127.0.0.1 -U modulo
psql 'create database authelia' >/dev/null
start authelia -e PUID=0 -e PGID=0 -e X_AUTHELIA_CONFIG=/settings/configuration.yml -e X_AUTHELIA_CONFIG_FILTERS=template \
  -e SIGN_IN_HOST="$HOST" -e AUTHELIA_STORAGE_POSTGRES_ADDRESS=tcp://db:5432 -e AUTHELIA_STORAGE_POSTGRES_DATABASE=authelia \
  -e AUTHELIA_STORAGE_POSTGRES_USERNAME=modulo -e AUTHELIA_STORAGE_POSTGRES_PASSWORD=modulo \
  -v "$SETTINGS/configuration.yml:/settings/configuration.yml:ro,z" -v "$WORK/sign-in/secrets:/secrets:ro,z" -v "$WORK/sign-in/users:/users:ro,z" "$AUTHELIA"
start backend --memory 1536m -e SPRING_PROFILES_ACTIVE=docker -e SERVER_SERVLET_CONTEXT_PATH=/ -e IPFS_ENABLED=false -e OTEL_SDK_DISABLED=true \
  -e SPRING_DATASOURCE_URL=jdbc:postgresql://db:5432/modulo -e SPRING_DATASOURCE_USERNAME=modulo -e SPRING_DATASOURCE_PASSWORD=modulo \
  -e MODULO_SECURITY_OIDC_JWK_SET_URI=http://caddy:8081/sso/jwks.json -e MODULO_SECURITY_OIDC_ISSUER_URI="$ISSUER" \
  -v "$ROOT/$JAR:/modulo.jar:ro,z" eclipse-temurin:21-jre java -Xmx1g -jar /modulo.jar
docker run -d --name "$NET-caddy" --network "$NET" --network-alias caddy --network-alias "$HOST" \
  -v "$WORK:/work:ro,z" -v "$WORK/Caddyfile:/etc/caddy/Caddyfile:ro,z" -v "$ROOT/frontend/dist:/dist:ro,z" caddy:2.10.2-alpine >/dev/null
wait_for 60 Authelia docker exec "$NET-authelia" wget -q --spider http://127.0.0.1:9091/sso/api/health
wait_for 240 Modulo docker exec "$NET-caddy" wget -q --spider http://backend:8080/api/health

PLAYWRIGHT="$(cd frontend && node -p "require('@playwright/test/package.json').version")"
mkdir -m 777 "$WORK/out"
# The one-time code that Authelia asks for before it adds a passkey is in a file in its container.
(while sleep 1; do docker cp -q "$NET-authelia:/tmp/one-time-code.txt" - 2>/dev/null | tar -xO > "$WORK/out/code.new" 2>/dev/null && mv "$WORK/out/code.new" "$WORK/out/code.txt"; done) &
copier=$!
status=0
docker run --rm --init --ipc=host --network "$NET" -e SPKI="$SPKI" -e PASSWORD="$PASSWORD" -e ORIGIN="https://$HOST" \
  -v "$ROOT:/w:ro,z" -v "$WORK/out:/out:z" "mcr.microsoft.com/playwright:v$PLAYWRIGHT-noble" node /w/scripts/sign-in-gate/journey.mjs || status=$?
kill "$copier"
[ -z "${SIGN_IN_SHOTS:-}" ] || { mkdir -p "$SIGN_IN_SHOTS"; cp "$WORK"/out/*.png "$SIGN_IN_SHOTS"/ 2>/dev/null || true; }
[ "$status" = 0 ] || exit "$status"

SUBJECT="$(cat "$WORK/out/subject")"
found="$(psql "select oidc_sub from users where oidc_sub is not null")"
[ "$found" = "$SUBJECT" ] || { echo "The accounts are [$found], not only [$SUBJECT]." >&2; exit 1; }
[ "$(psql "select set_config('app.current_owner', '$ISSUER|$SUBJECT', false) is not null and application.current_owner_id() = (select id from users where oidc_sub = '$SUBJECT')" | tail -1)" = t ] \
  || { echo 'The database does not know the account by (issuer, subject).' >&2; exit 1; }
passed=1
echo "Signed in with the password and with the passkey: one account, ($ISSUER, $SUBJECT)."
