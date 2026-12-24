"""python3 -m unittest discover tests/blueprint_parity; with WRITE_PARITY=1 it writes the file that BlueprintParityTest reads.

PRAXIS and TECHNE say how to call those two for their lints, for example PRAXIS="uv run --project ../praxis praxis".
"""
import json
import os
from pathlib import Path
import re
import sys
import tempfile
import unittest

sys.path.insert(0, str(Path(__file__).parent))
from cases import CASES, CREATE, ROOT, TAG, draft, everything, graph  # noqa: E402
from blueprint_migrator.__main__ import main  # noqa: E402
from blueprint_migrator.workflow import CAPABILITY, NODES, cron  # noqa: E402

RECORD = ROOT / "backend/src/test/resources/blueprint-parity.json"


def codes(ir):
    return {(f.level, f.code) for f in draft(ir)[0].findings}


class Migration(unittest.TestCase):
    maxDiff = None

    def test_the_messages_are_the_recorded_ones(self):
        made = json.dumps(everything(), indent=1, ensure_ascii=False) + "\n"
        if os.environ.get("WRITE_PARITY"):
            RECORD.write_text(made)
        self.assertEqual(json.loads(RECORD.read_text()), json.loads(made))

    def test_every_built_in_node_has_a_translation_or_a_reason(self):
        backend = ROOT / "backend/src/main/java/com/modulo"
        known = set(re.findall(r'case "([a-z.]+)"', (backend / "blueprint/interpreter/BuiltInNodeExecutor.java").read_text()))
        known |= set(re.findall(r'"(action[a-z.]+)"', (backend / "steps/ModuloSteps.java").read_text()))
        known |= set(re.findall(r'case "(trigger[a-z.]+)"', (backend / "blueprint/interpreter/BlueprintTriggerRegistrar.java").read_text()))
        known |= set(re.findall(r'"((?:action|trigger)\.[a-z.]+)", 1', (backend / "harness/PersonalHarnessNodes.java").read_text()))
        self.assertEqual(set(NODES), known)
        used = {n["type"] for _, _, ir, *_ in CASES for n in ir["nodes"]}
        self.assertEqual(known - used, {"trigger.note.saved", "action.harness.triage", "action.harness.followup"})  # these are in the pack

    def test_modulo_runs_exactly_the_commands_of_the_drafts(self):
        source = (ROOT / "backend/src/main/java/com/modulo/integrations/praxis/PraxisCommands.java").read_text()
        allowed = set(re.findall(r'"([a-z.]+)"', source.split("ALLOWED = Set.of(")[1].split(");")[0]))
        self.assertEqual(allowed, {k for k, v in NODES.items() if v == "a command that Modulo runs"})
        self.assertLessEqual(allowed, set(CAPABILITY))

    def test_what_cannot_be_translated_is_an_error(self):
        lost = graph("schedule", ("brief", "action.noesis.brief", None), ("wait", "logic.wait", None), ("note", CREATE, None),
                     data=[("brief", "title", "note", "title")])
        self.assertIn(("error", "VALUE_LOST"), codes(lost))
        self.assertIn(("error", "UNKNOWN_NODE"), codes(graph("manual", ("x", "action.plugin.thing", None))))
        self.assertIn(("error", "LOOP"), codes(graph("manual", ("a", CREATE, None), exec_edges=[("t", "then", "a"), ("a", "then", "a")])))
        branch = graph("webhook", ("v", "action.vies.check", None), ("if", "logic.branch", None), ("w", "logic.wait", None),
                       exec_edges=[("t", "then", "v"), ("v", "then", "if"), ("if", "true", "w")], data=[("v", "valid", "if", "condition")])
        self.assertIn(("error", "CONDITION_LOST"), codes(branch))
        self.assertIn(("error", "NOTHING_ASKED"), codes(graph("manual", ("w", "logic.approval.wait", None))))
        made = graph("manual", ("n", CREATE, None), ("c", "action.code.execute", {"code": "function(){return 1}"}), data=[("n", "note", "c", "note")])
        self.assertIn(("error", "NOTE_TEXT"), codes(made))

    def test_code_waits_for_somebody_to_allow_it(self):
        script = next(ir for name, _, ir, *_ in CASES if name == "script")
        self.assertIn(("open", "SANDBOX_WRAP"), codes(script))

    def test_schedules_keep_their_times_or_are_refused(self):
        for spring, five in {"0 0 7 * * MON-FRI": "0 7 * * 1-5", "0 */15 * * * ?": "*/15 * * * *", "@daily": "0 0 * * *", "0 0 0 1 JAN *": "0 0 1 1 *",
                             "30 0 7 * * *": None, "* * * * * *": None, "0 0 0 L * *": None, "0 0 0 1 * MON": None, "0 0 0 ? * MON#1": None, "nonsense": None}.items():
            self.assertEqual(cron(spring), five, spring)

    def test_the_command_line_writes_drafts_that_pass_the_lints(self):
        rows = [{"id": i, "owner_id": 1, "name": name, "version": "3", "status": "ACTIVE", "ir": ir, "granted": sorted(CAPABILITY.values())}
                for i, (name, _, ir, *_) in enumerate(CASES)]
        rows.append({"id": 90, "owner_id": 1, "name": "denied", "version": "1", "status": "ACTIVE", "granted": [],
                     "ir": graph("manual", ("tag", TAG, None), data=[("t", "note", "tag", "note")])})
        with tempfile.TemporaryDirectory() as work:
            export, out = Path(work) / "rows.json", Path(work) / "out"
            export.write_text(json.dumps(rows))
            call = ["--analyze", "--export", str(export), "--packs", str(ROOT / "shared/packs"), "--out", str(out)]
            for name in ("praxis", "techne"):
                if os.environ.get(name.upper()):
                    call += [f"--{name}", os.environ[name.upper()]]
            self.assertEqual(main(call), 0, (out / "report.md").read_text() if (out / "report.md").exists() else "")
            report = json.loads((out / "report.json").read_text())
            by_name = {b["title"]: b for b in report["blueprints"]}
            for name, kind, *_ in CASES:
                self.assertEqual(by_name[name]["kind"], kind)
            self.assertEqual([f["code"] for f in by_name["denied"]["findings"]], ["NOT_GRANTED", "DOES_NOTHING"])
            self.assertTrue(all(b["translated"] for b in report["blueprints"]))
            self.assertNotIn("s3cret", "".join(p.read_text() for p in out.rglob("*") if p.is_file()))
            self.assertEqual({b["kind"] for b in report["blueprints"]}, {"STATIC_KIT", "DETERMINISTIC_AUTOMATION", "AGENT_PLAYBOOK"})
            with self.assertRaises(SystemExit):
                main(call)  # drafts are never overwritten


if __name__ == "__main__":
    unittest.main()
