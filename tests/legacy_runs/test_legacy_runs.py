"""Against a database with Modulo's migrations: DATABASE=postgresql://... python -m unittest discover tests/legacy_runs

The database must be empty and is changed: `scripts/legacy-runs-it.sh` makes one for this test.
"""
from datetime import date, datetime, timedelta, timezone
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
import uuid

import psycopg

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "tools"))
from legacy_runs import parity, parquet  # noqa: E402

FREEZE = date(2026, 6, 1)
REPORT = {"format": "modulo.blueprint-migration.v1", "blueprints": [
    {"source": "user 7, Blueprint 1", "files": ["workflows/daily/workflow.toml", "workflows/daily/trigger.json"]},
    {"source": "user 7, Blueprint 2", "files": ["workflows/tagger/workflow.toml"]}]}


def at(day, hour=6):
    return datetime(day.year, day.month, day.day, hour, tzinfo=timezone.utc)


def setUpModule():
    """All migrations, in order, as Flyway applies them."""
    if "DATABASE" not in os.environ:
        return
    with psycopg.connect(os.environ["DATABASE"], autocommit=True) as db:
        db.execute("select set_config('app.current_owner', '*', false)")
        files = (ROOT / "backend/src/main/resources/db/postgresql").glob("V*__*.sql")
        for file in sorted(files, key=lambda f: int(f.name[1:].split("__")[0])):
            with db.transaction():
                db.execute(file.read_text(encoding="utf-8"))


@unittest.skipUnless("DATABASE" in os.environ, "needs an empty database")
class LegacyRuns(unittest.TestCase):
    def setUp(self):
        self.db = psycopg.connect(os.environ["DATABASE"])
        self.addCleanup(self.db.close)
        self.db.execute("select set_config('app.current_owner', '*', false)")
        self.db.execute("insert into users (id, username) values (7, 'seven'), (8, 'eight')")
        self.db.execute("""insert into plugin_registry (id, name, blueprint_name, version, type, runtime, status, owner_id, config)
          values (1, 'b1', 'Daily', '1', 'WORKFLOW', 'BLUEPRINT', 'ACTIVE', 7, '{"nodes": []}'), (3, 'b3', 'Approved', '1', 'WORKFLOW', 'BLUEPRINT', 'ACTIVE', 7, '{}')""")
        for back in range(1, 29):
            self.old(FREEZE - timedelta(days=back))

    def tearDown(self):
        self.db.rollback()

    def old(self, day, blueprint=1, key=None, trigger="trigger.schedule", state="SUCCEEDED"):
        run = uuid.uuid4()
        self.db.execute("""insert into workflow_runs (id, owner_id, blueprint_id, blueprint_version, blueprint_digest, trigger_node_id, trigger_type, trigger_key, state, created_at, finished_at)
          values (%s, 7, %s, '1', %s, 't', %s, %s, %s, %s, %s)""", (run, blueprint, "0" * 64, trigger, key or str(run), state, at(day), at(day)))
        self.db.execute("""insert into workflow_steps (id, run_id, sequence, node_id, node_type, state, output_metadata) values (%s, %s, 1, 't', %s, 'SUCCEEDED', '{"b": 1, "a": "Ü"}')""",
                        (uuid.uuid4(), run, trigger))
        return run

    def new(self, day, state="completed", owner=7):
        self.db.execute("""insert into praxis_trigger_runs (owner_id, graph_id, trigger_id, trigger_name, event_id, state, started_at) values (%s, %s, 't', 'daily', 'e', %s, %s)""",
                        (owner, uuid.uuid4().hex, state, at(day, 7)))

    def record(self, days=14):
        return parity.record(self.db, REPORT, FREEZE, FREEZE + timedelta(days=days))

    def removal(self):
        with self.db.transaction():
            self.db.execute((ROOT / "tools/legacy_runs/removal.sql").read_text())

    def test_runs_can_be_read_from_parquet(self):
        failed = self.old(FREEZE - timedelta(days=1), state="FAILED")
        self.db.commit()
        self.addCleanup(self.clean)
        with tempfile.TemporaryDirectory() as there:
            out = Path(there) / "export"
            self.assertEqual(parquet.export(self.db, out)["workflow_runs"], 29)
            self.assertEqual(len(parquet.show(out)), 29)
            run = parquet.show(out, str(failed))
            self.assertEqual((run["blueprint"], run["state"], len(run["steps"])), ("Daily", "FAILED", 1))
            self.assertEqual(json.loads(run["steps"][0]["output_metadata"]), {"a": "Ü", "b": 1})
            self.assertEqual(run["created_at"], at(FREEZE - timedelta(days=1)))
            with self.assertRaises(SystemExit):
                parquet.export(self.db, out)
            (out / "workflow_steps.parquet").write_bytes(b"other")
            with self.assertRaises(SystemExit):
                parquet.show(out, str(failed))

    def clean(self):
        self.db.execute("delete from workflow_runs; delete from plugin_registry where runtime = 'BLUEPRINT'; delete from users where id in (7, 8)")
        self.db.commit()

    def test_fourteen_equal_days_allow_the_removal_and_approvals_stay(self):
        approved = self.old(FREEZE - timedelta(days=3), blueprint=3, trigger="trigger.manual")
        review = self.old(FREEZE + timedelta(days=2), blueprint=3, key="review:x", trigger="trigger.manual")
        self.db.execute("""insert into approval_requests (id, owner_id, requester_ref, approver_id, approver_ref, run_id, run_ref, run_attempt, blueprint_id, blueprint_digest,
          blueprint_version, node_id, request_step_id, resume_nonce, evidence_digest, evidence_checks, safe_summary, policy_digest, state, expires_at)
          values (%s, 7, 'a', 8, 'b', %s, %s, 1, 3, 'd', '1', 'n', %s, %s, 'e', '{}', '{}', 'p', 'APPROVED', now())""",
                        (uuid.uuid4(), approved, approved, uuid.uuid4(), b"0" * 32))
        for n in range(13):
            self.new(FREEZE + timedelta(days=n))
        self.assertEqual({r["result"] for r in self.record(13)}, {"same"})
        with self.assertRaisesRegex(psycopg.errors.RaiseException, "Only 13 of 14"):
            self.removal()
        self.new(FREEZE + timedelta(days=13))
        self.record()
        self.assertEqual(parity.good_days(self.db), 14)
        self.removal()
        left = [r[0] for r in self.db.execute("select id from workflow_runs").fetchall()]
        self.assertEqual(set(left), {approved, review})
        self.assertEqual([r[0] for r in self.db.execute("select id from plugin_registry where runtime = 'BLUEPRINT'")], [3])
        self.assertIsNone(self.db.execute("select to_regclass('workflow_schedules')").fetchone()[0])

    def test_missing_failed_and_foreign_runs_are_differences_until_accepted(self):
        for n in range(14):
            if n not in (2, 3):
                self.new(FREEZE + timedelta(days=n), "failed" if n == 4 else "waiting" if n == 5 else "completed")
        self.new(FREEZE + timedelta(days=3), owner=8)
        found = {(r["day"] - FREEZE).days: r["result"] for r in self.record()}
        self.assertEqual({n for n, r in found.items() if r == "different"}, {2, 3, 4})
        self.assertEqual(found[5], "open")
        self.assertEqual(parity.accept(self.db, 1, None, "The server was off for these three days."), 3)
        self.assertEqual(parity.good_days(self.db), 13)
        self.db.execute("update praxis_trigger_runs set state = 'completed'")
        self.record()
        self.assertEqual(parity.good_days(self.db), 14)

    def test_a_workflow_that_does_not_start_by_itself_is_a_difference(self):
        self.db.execute("""insert into plugin_registry (id, name, blueprint_name, version, type, runtime, status, owner_id)
          values (2, 'b2', 'Tagger', '1', 'WORKFLOW', 'BLUEPRINT', 'ACTIVE', 7)""")
        self.old(FREEZE - timedelta(days=2), blueprint=2, trigger="trigger.note.saved")
        self.new(FREEZE)
        self.assertEqual({r["blueprint_id"]: r["result"] for r in self.record(1)}, {1: "same", 2: "different"})

    def test_the_comparison_needs_the_freeze(self):
        self.old(FREEZE + timedelta(days=1))
        with self.assertRaisesRegex(SystemExit, "still ran"):
            self.record()
        with self.assertRaisesRegex(psycopg.errors.RaiseException, "No parity|Only"):
            self.removal()

    def test_a_new_server_has_nothing_to_wait_for(self):
        self.db.execute("delete from workflow_runs")
        self.removal()


if __name__ == "__main__":
    unittest.main()
