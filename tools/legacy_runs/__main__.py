"""modulo legacy-runs export | show | parity | accept"""
import argparse
from datetime import date
import json
from pathlib import Path
import sys

import psycopg

from . import parquet, parity


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="modulo legacy-runs", description="The runs of Blueprints, for the time after them.")
    commands = parser.add_subparsers(dest="command", required=True)
    export = commands.add_parser("export", help="write the runs as Parquet and read them back")
    export.add_argument("--out", type=Path, required=True)
    show = commands.add_parser("show", help="read runs from an export, without a database")
    show.add_argument("--from", dest="source", type=Path, required=True)
    show.add_argument("--run", help="one run with its steps")
    compare = commands.add_parser("parity", help="record how each finished day in Praxis compares with the old runs")
    compare.add_argument("--migration", type=Path, required=True, help="report.json of modulo migrate-blueprints")
    compare.add_argument("--since", type=date.fromisoformat, help="first day (default: the day after the last run of a Blueprint)")
    accept = commands.add_parser("accept", help="say why a difference is fine")
    accept.add_argument("--blueprint", type=int, required=True)
    accept.add_argument("--day", type=date.fromisoformat, help="only this day (default: all recorded days)")
    accept.add_argument("--reason", required=True)
    for each in (export, compare, accept):
        each.add_argument("--database", required=True, metavar="URL", help="without a password (use PGPASSFILE)")
    args = parser.parse_args(argv)
    if args.command == "show":
        print(json.dumps(parquet.show(args.source, args.run), indent=2, ensure_ascii=False, default=str))
        return 0
    with psycopg.connect(args.database) as connection:
        # As the migrations do: all owners, with row level security in force.
        connection.execute("select set_config('app.current_owner', '*', false)")
        connection.commit()
        if args.command == "export":
            counts = parquet.export(connection, args.out)
            print("\n".join(f"{name}: {count}" for name, count in counts.items()))
            return 0
        if args.command == "accept":
            print(f"{parity.accept(connection, args.blueprint, args.day, args.reason)} differences accepted")
            return 0
        rows = parity.record(connection, json.loads(args.migration.read_text(encoding="utf-8")), args.since)
        for row in rows:
            print(f"{row['day']} {row['result']:9} {row['name']}: {row['note']}")
        days = parity.good_days(connection)
        print(f"{days} of {parity.DAYS} days are the same or accepted.")
        return 0 if days >= parity.DAYS else 1


if __name__ == "__main__":
    sys.exit(main())
