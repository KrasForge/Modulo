#!/usr/bin/env bash
# The idle heap of the packaged backend with and without the runner of Blueprints (issue 64). For each setting a new
# database and a new process; after WAIT seconds without requests a full collection, then what is still in use.
# Needs Docker and backend/target/backend-*.jar. Usage: scripts/idle-heap.sh [rounds]
set -euo pipefail
cd "$(dirname "$0")/.."
JAR="$PWD/$(ls backend/target/backend-*.jar | head -1)"
ROUNDS="${1:-3}" WAIT="${WAIT:-60}" NET="idle-heap-$$"
finish() { docker rm -f "$NET-backend" "$NET-db" >/dev/null 2>&1 || true; docker network rm "$NET" >/dev/null 2>&1 || true; }
trap finish EXIT
docker network create "$NET" >/dev/null
printf '%-8s %5s %12s %14s %8s  %s\n' runner round 'heap (KiB)' 'metaspace (KiB)' threads 'threads of the runner'
for round in $(seq "$ROUNDS"); do
  for running in true false; do
    docker run -d --name "$NET-db" --network "$NET" --network-alias db -e POSTGRES_USER=modulo -e POSTGRES_PASSWORD=modulo -e POSTGRES_DB=modulo pgvector/pgvector:pg16 >/dev/null
    until docker exec "$NET-db" pg_isready -q -h 127.0.0.1 -U modulo; do sleep 1; done
    docker run -d --name "$NET-backend" --network "$NET" --memory 1536m -e SPRING_PROFILES_ACTIVE=docker -e SERVER_SERVLET_CONTEXT_PATH=/ \
      -e IPFS_ENABLED=false -e OTEL_SDK_DISABLED=true -e MODULO_LEGACY_BLUEPRINTS="$running" \
      -e SPRING_DATASOURCE_URL=jdbc:postgresql://db:5432/modulo -e SPRING_DATASOURCE_USERNAME=modulo -e SPRING_DATASOURCE_PASSWORD=modulo \
      -e MODULO_SECURITY_OIDC_JWK_SET_URI=http://db/none -e MODULO_SECURITY_OIDC_ISSUER_URI=https://none.example.test \
      -v "$JAR:/modulo.jar:ro,z" eclipse-temurin:21-jdk java -Xmx1g -XX:+UseG1GC -jar /modulo.jar >/dev/null
    for second in $(seq 240); do
      docker exec "$NET-backend" curl -fsS http://127.0.0.1:8080/api/health >/dev/null 2>&1 && break
      [ "$second" != 240 ] || { docker logs --tail 40 "$NET-backend" >&2; exit 1; }
      sleep 1
    done
    sleep "$WAIT"
    jcmd() { docker exec "$NET-backend" jcmd 1 "$@"; }
    jcmd GC.run >/dev/null; sleep 2; jcmd GC.run >/dev/null; sleep 2
    info="$(jcmd GC.heap_info)"; dump="$(jcmd Thread.print)"
    heap="$(sed -nE 's/.*garbage-first heap.*used ([0-9]+)K.*/\1/p' <<<"$info")"
    meta="$(sed -nE 's/.*Metaspace +used ([0-9]+)K.*/\1/p' <<<"$info")"
    printf '%-8s %5s %12s %14s %8s  %s\n' "$running" "$round" "$heap" "$meta" "$(grep -c '^"' <<<"$dump")" "$(grep -c 'com.modulo.blueprint\|wasm-sandbox' <<<"$dump" || true)"
    docker rm -f "$NET-backend" "$NET-db" >/dev/null
  done
done
