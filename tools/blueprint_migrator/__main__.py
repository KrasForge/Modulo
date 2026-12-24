"""modulo migrate-blueprints --analyze"""
import argparse
import json
from pathlib import Path
import sys

from .migrate import Migration, from_database


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(prog="modulo migrate-blueprints", description="Classifies stored Blueprints and writes drafts of kits, workflows and playbooks.")
    parser.add_argument("--analyze", action="store_true", required=True, help="read, classify and write drafts; there is no mode that installs or changes anything")
    where = parser.add_mutually_exclusive_group()
    where.add_argument("--database", metavar="URL", help="connection string for psql, without a password (use PGPASSFILE)")
    where.add_argument("--export", type=Path, metavar="FILE", help="the same rows as a JSON file")
    parser.add_argument("--packs", type=Path, default=Path("shared/packs"), help="directory with packs (default: %(default)s)")
    parser.add_argument("--out", type=Path, default=Path("migration-out"), help="where the drafts go (default: %(default)s)")
    parser.add_argument("--praxis", metavar="COMMAND", help="how to call praxis, for the lint of the workflows")
    parser.add_argument("--techne", metavar="COMMAND", help="how to call techne, for the lint of the playbooks")
    args = parser.parse_args(argv)
    if args.out.exists() and any(args.out.iterdir()):
        parser.error(f"{args.out} is not empty; drafts that somebody may have edited are never overwritten")
    rows = from_database(args.database) if args.database else json.loads(args.export.read_text(encoding="utf-8")) if args.export else []
    migration = Migration(args.out)
    for row in rows:
        migration.blueprint(f"user {row.get('owner_id')}, Blueprint {row['id']}", row["name"], row["ir"], set(row.get("granted") or []),
                            str(row.get("version") or "1"), row.get("status", "ACTIVE") == "ACTIVE")
    for pack in sorted(args.packs.glob("*.json")) if args.packs.is_dir() else []:
        migration.pack(pack)
    lints = migration.lint(args.praxis, args.techne)
    migration.report(lints)
    missing = [r for r in migration.results if not r.translated]
    print(f"{len(migration.results)} classified, {len(missing)} with a step that has no translation. Read {args.out / 'report.md'}.")
    return 1 if missing else 0


if __name__ == "__main__":
    sys.exit(main())
