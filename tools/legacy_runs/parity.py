"""Compares each finished day of the migrated workflows in Praxis with the runs that the Blueprints had.

The old runs are those of the four weeks before the freeze: for each weekday the fewest and the most runs, and the
share that failed. A day in Praxis is the same if as many runs as that ended, and not more of them failed. For a
Blueprint that events start only "none although there was always one" counts, because their number depends on what a
person does. Everything else is a difference, which a person looks at and accepts with a reason, or repairs.
"""
from __future__ import annotations

from datetime import date, timedelta
from pathlib import PurePosixPath
import re
from typing import Any

from psycopg.rows import dict_row

DAYS = 14
WEEKS = 4
SCHEMA = """
create schema if not exists legacy_removal;
revoke all on schema legacy_removal from public;
create table if not exists legacy_removal.parity (
  day date not null,
  blueprint_id bigint not null,
  name text not null,
  result text not null check (result in ('same', 'different', 'open')),
  note text not null,
  accepted text,
  recorded_at timestamptz not null default clock_timestamp(),
  primary key (day, blueprint_id)
);
"""
AUTOMATIC = "trigger_type <> 'trigger.manual' and left(trigger_key, 7) <> 'review:'"


def record(connection: Any, migration: dict[str, Any], since: date | None = None, until: date | None = None) -> list[dict[str, Any]]:
    """Rows for all finished days from ``since`` on. Days are those of UTC. A row that was accepted stays as it is."""
    connection.execute(SCHEMA)
    rows = connection.cursor(row_factory=dict_row)
    last = rows.execute(f"select max((created_at at time zone 'UTC')::date) as day from workflow_runs where {AUTOMATIC}").fetchone()["day"]
    today = until or rows.execute("select (now() at time zone 'UTC')::date as day").fetchone()["day"]
    if since is None:
        if last is None:
            raise SystemExit("No Blueprint ever ran by itself; there is nothing to compare.")
        since = last + timedelta(days=1)
    elif last is not None and last >= since:
        raise SystemExit(f"A Blueprint still ran on {last}. Freeze them first (MODULO_LEGACY_BLUEPRINTS=false); the comparison starts after that.")
    triggers = _triggers(migration)
    active = rows.execute(
        f"""select r.id, r.owner_id, coalesce(r.blueprint_name, r.name) as name,
          coalesce(bool_and(w.trigger_type = 'trigger.schedule'), false) as scheduled, count(w.id) as runs,
          coalesce(avg((w.state in ('FAILED', 'DEAD_LETTER'))::int), 0)::float as failing
        from plugin_registry r left join workflow_runs w on w.blueprint_id = r.id and {AUTOMATIC}
          and w.created_at >= %(from)s::date - %(days)s and w.created_at < %(from)s
        where r.runtime = 'BLUEPRINT' and r.status = 'ACTIVE' group by r.id order by r.id""", {"from": since, "days": WEEKS * 7}).fetchall()
    made = []
    for blueprint in (b for b in active if b["runs"] or triggers.get(b["id"])):
        usual = {r["day"]: r["runs"] for r in rows.execute(
            f"""select (created_at at time zone 'UTC')::date as day, count(*) as runs from workflow_runs where blueprint_id = %s and {AUTOMATIC}
            group by 1""", (blueprint["id"],)).fetchall()}
        names = triggers.get(blueprint["id"], [])
        for offset in range((today - since).days):
            day = since + timedelta(days=offset)
            before = [usual.get(day - timedelta(weeks=(day - since).days // 7 + week), 0) for week in range(1, WEEKS + 1)]
            now = rows.execute(
                """select count(*) as runs, count(*) filter (where state = 'failed') as failed,
                  count(*) filter (where state in ('running', 'waiting')) as open, count(*) filter (where state = 'cancelled') as cancelled
                from praxis_trigger_runs where owner_id = %s and trigger_name = any(%s) and (started_at at time zone 'UTC')::date = %s""",
                (blueprint["owner_id"], names, day)).fetchone()
            made.append({"day": day, "blueprint_id": blueprint["id"], "name": blueprint["name"], **_compare(blueprint, names, before, now)})
    if not made:
        made = [{"day": since + timedelta(days=n), "blueprint_id": 0, "name": "-", "result": "same", "note": "no active Blueprint runs by itself"}
                for n in range((today - since).days)]
    for row in made:
        connection.execute(
            """insert into legacy_removal.parity (day, blueprint_id, name, result, note) values (%(day)s, %(blueprint_id)s, %(name)s, %(result)s, %(note)s)
            on conflict (day, blueprint_id) do update set result = excluded.result, note = excluded.note, recorded_at = clock_timestamp()
            where legacy_removal.parity.accepted is null""", row)
    return made


def _compare(blueprint: dict[str, Any], names: list[str], before: list[int], now: dict[str, Any]) -> dict[str, str]:
    least, most = min(before), max(before)
    note = f"{now['runs']} runs, {now['failed']} failed, {now['cancelled']} cancelled; before {least} to {most} on this weekday, {blueprint['failing']:.0%} failed"
    if not names:
        return {"result": "different", "note": "its workflow does not start by itself in Praxis"}
    if now["open"]:
        return {"result": "open", "note": f"{note}; {now['open']} not ended yet"}
    counts = least <= now["runs"] <= most if blueprint["scheduled"] else now["runs"] > 0 or least == 0
    fails = now["failed"] == 0 or now["failed"] / now["runs"] <= blueprint["failing"]
    return {"result": "same" if counts and fails else "different", "note": note}


def _triggers(migration: dict[str, Any]) -> dict[int, list[str]]:
    """The names of the triggers that were made from each stored Blueprint."""
    if migration.get("format") != "modulo.blueprint-migration.v1":
        raise SystemExit("not a report of modulo migrate-blueprints")
    found: dict[int, list[str]] = {}
    for blueprint in migration["blueprints"]:
        stored = re.fullmatch(r"user \S+, Blueprint (\d+)", blueprint["source"])
        if stored:
            found[int(stored[1])] = [PurePosixPath(f).parent.name for f in blueprint["files"] if f.endswith("/trigger.json")]
    return found


def accept(connection: Any, blueprint: int, day: date | None, reason: str) -> int:
    if len(reason.strip()) < 10:
        raise SystemExit("Say in a sentence why the difference is fine.")
    return connection.execute(
        "update legacy_removal.parity set accepted = %s where blueprint_id = %s and result = 'different' and (%s::date is null or day = %s)",
        (reason.strip(), blueprint, day, day)).rowcount


def good_days(connection: Any) -> int:
    return connection.execute(
        "select count(*) from (select day from legacy_removal.parity group by day having bool_and(result = 'same' or accepted is not null)) d").fetchone()[0]
