#!/usr/bin/env bash
# Tests tools/legacy_runs against a PostgreSQL that lives only for this run. Needs Docker and uv.
set -euo pipefail
cd "$(dirname "$0")/.."
name="modulo-legacy-runs-$$"
docker run -d --rm --name "$name" -e POSTGRES_PASSWORD=test -p 127.0.0.1::5432 pgvector/pgvector:pg16 >/dev/null
trap 'docker stop "$name" >/dev/null' EXIT
port="$(docker port "$name" 5432/tcp | sed 's/.*://')"
for _ in $(seq 60); do docker exec "$name" pg_isready -q -h 127.0.0.1 -U postgres && break; sleep 1; done
DATABASE="postgresql://postgres:test@127.0.0.1:$port/postgres" \
  uv run -q --no-project --with 'psycopg[binary]==3.3.2' --with 'pyarrow==22.0.0' python -m unittest discover tests/legacy_runs
