"""Every table that goes away with the Blueprints, as one Parquet file each, with a manifest."""
from __future__ import annotations

import hashlib
import json
import os
from pathlib import Path
from typing import Any

import pyarrow as pa
import pyarrow.parquet as pq

FORMAT = "modulo.legacy-runs.v1"
BATCH = 5000
#: Not workflow_checkpoints: private data for continuing a run, which nobody can do any more.
TABLES = {
    "blueprints": "select * from plugin_registry where runtime = 'BLUEPRINT' order by id",
    "workflow_runs": "select * from workflow_runs order by created_at, id",
    "workflow_steps": "select * from workflow_steps order by run_id, sequence, attempt",
    "workflow_schedules": "select * from workflow_schedules order by blueprint_id, node_id",
    "workflow_schedule_jobs": "select * from workflow_schedule_jobs order by due_at, id",
    "workflow_ops_policies": "select * from workflow_ops_policies order by blueprint_id",
    "workflow_alerts": "select * from workflow_alerts order by created_at, id",
    "execution_logs": "select l.* from plugin_execution_logs l join plugin_registry r on r.id = l.plugin_id where r.runtime = 'BLUEPRINT' order by l.id",
    "config_history": "select h.* from plugin_config_history h join plugin_registry r on r.id = h.plugin_id where r.runtime = 'BLUEPRINT' order by h.id",
}
TYPES = {"int2": pa.int64(), "int4": pa.int64(), "int8": pa.int64(), "bool": pa.bool_(), "float8": pa.float64(),
         "timestamptz": pa.timestamp("us", tz="UTC"), "timestamp": pa.timestamp("us")}


def _plain(value: Any) -> Any:
    if isinstance(value, (dict, list)):
        return json.dumps(value, sort_keys=True, ensure_ascii=False)
    return value if value is None or isinstance(value, (int, float, bool)) or hasattr(value, "year") else str(value)


def export(connection: Any, out: Path) -> dict[str, int]:
    if out.exists() and any(out.iterdir()):
        raise SystemExit(f"{out} is not empty")
    out.mkdir(parents=True, exist_ok=True, mode=0o700)
    counts, files = {}, {}
    with connection.transaction():
        connection.execute("set transaction isolation level repeatable read, read only")
        for name, query in TABLES.items():
            path = out / f"{name}.parquet"
            before, count = hashlib.sha256(), 0
            with connection.cursor(name=f"export_{name}") as rows:
                rows.itersize = BATCH
                rows.execute(query)
                schema = pa.schema([(c.name, TYPES.get(connection.adapters.types[c.type_code].name, pa.string())) for c in rows.description])
                with pq.ParquetWriter(path, schema, compression="zstd") as writer:
                    while batch := rows.fetchmany(BATCH):
                        table = pa.Table.from_pylist([dict(zip(schema.names, map(_plain, row))) for row in batch], schema=schema)
                        _digest(before, table)
                        count += len(batch)
                        writer.write_table(table)
            os.chmod(path, 0o600)
            again, read = hashlib.sha256(), 0
            for batch in pq.ParquetFile(path).iter_batches(BATCH):
                _digest(again, pa.Table.from_batches([batch]))
                read += batch.num_rows
            if read != count or again.digest() != before.digest():
                raise SystemExit(f"{path} does not hold what was read from the database")
            counts[name] = count
            files[path.name] = {"rows": count, "sha256": hashlib.sha256(path.read_bytes()).hexdigest()}
    (out / "manifest.json").write_text(json.dumps({"format": FORMAT, "files": files}, indent=2) + "\n", encoding="utf-8")
    return counts


def _digest(digest: Any, table: pa.Table) -> None:
    for row in table.to_pylist():
        digest.update(json.dumps(row, sort_keys=True, default=str).encode())


def show(source: Path, run: str | None = None) -> Any:
    """The runs, newest first, or one run with its steps. A file that was changed is refused."""
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    if manifest.get("format") != FORMAT:
        raise SystemExit("not an export of legacy runs")

    def read(name: str, **options: Any) -> list[dict[str, Any]]:
        path = source / f"{name}.parquet"
        if hashlib.sha256(path.read_bytes()).hexdigest() != manifest["files"][path.name]["sha256"]:
            raise SystemExit(f"{path} is not the file that was exported")
        return pq.read_table(path, **options).to_pylist()

    names = {b["id"]: b.get("blueprint_name") or b["name"] for b in read("blueprints", columns=["id", "name", "blueprint_name"])}
    if run is None:
        rows = read("workflow_runs", columns=["id", "blueprint_id", "state", "trigger_type", "created_at", "finished_at", "error_class"])
        return [{**row, "blueprint": names.get(row["blueprint_id"])} for row in reversed(rows)]
    found = read("workflow_runs", filters=[("id", "=", run)])
    if not found:
        raise SystemExit(f"There is no run {run} in this export.")
    return {**found[0], "blueprint": names.get(found[0]["blueprint_id"]), "steps": read("workflow_steps", filters=[("run_id", "=", run)])}
