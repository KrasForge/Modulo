# Personal Harness pack: Ambient Capture → Shadow Triage

Capture first, triage later, with no nagging notifications. The pack manifest lives with the
other Pack Manifest v2 packs in [`shared/packs/personal-harness.v2.json`](../../shared/packs/personal-harness.v2.json)
(mirrored for Pack Studio in `frontend/src/features/packs/examples/`).

| Resource | What it does |
| --- | --- |
| `quick-capture` template | A note that starts with `#inbox`. Items shared to Modulo on Android are saved tagged `inbox` too. |
| `shadow-triage` blueprint | `trigger.note.saved` (only `#inbox`, never `#triaged`) → `action.harness.triage` → `action.harness.followup` |

1. **Triage** asks Noesis (the public KB at `noesis.research.url`, domain from the node's
   `domain` setting, `general` by default) about the captured note. It writes a *Brief:* note in
   which every finding cites its numbered sources, and tags the capture `#triaged`. If Noesis does
   not answer, nothing is tagged and the next save of the capture tries again.
   Set the node's `mode` to `praxis` (with `executor`, e.g. `local`) to dispatch a Praxis triage
   task instead: it runs as you, shows up in Praxis Tasks, and any effect it stages waits for a
   signed decision in the Approvals inbox.
2. **Follow-up** turns up to three findings into follow-up notes **proposed** in the Approvals
   inbox (agent proposals, see `docs/features/workflows-and-approvals.md`). Nothing is created until
   you apply one.

The pack declares `blueprints:write`, `templates:write`, `network:noesis` and `notes:write`;
install, upgrade and rollback run through Marketplace → Packs and keep your notes and edited
resources.
