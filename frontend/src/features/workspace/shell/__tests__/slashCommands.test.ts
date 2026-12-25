import { describe, expect, it, vi } from 'vitest';
import { NO_CONTEXTS, park, start, type FocusContexts, type Place } from '../../contexts/focusContexts';
import type { ContextActions } from '../../contexts/useFocusContexts';
import type { Mission } from '../../missions/missionsApi';
import { matchingSlash } from '../omnibar';
import { slashCommands } from '../slashCommands';

const TECHNE_CATALOG: Mission[] = [
  { name: 'security-auditor', version: '2', description: 'Security audit', command: '/audit', inputs: [], depths: {} },
  { name: 'bounty-scout', version: '2', description: 'Delta bounty assay', command: '/bounty-scout', inputs: [], depths: {} },
  { name: 'root-cause-debugger', version: '2', description: 'Laplace autopsy', command: '/autopsy', inputs: [], depths: {} },
  { name: 'patch-verify', version: '2', description: 'Differential patch verification', command: '/patch-verify', inputs: [], depths: {} },
  { name: 'hunt', version: '2', description: 'Supply-chain hunt', command: '/hunt', inputs: [], depths: {} },
  { name: 'implementer', version: '1', description: 'Code implementation', command: '/implement', inputs: [], depths: {} },
  { name: 'formal-verifier', version: '2', description: 'Formal specification verification', command: '/verify-spec', inputs: [], depths: {} },
  { name: 'systems-modeler', version: '2', description: 'Chora system simulation', command: '/sim-system', inputs: [], depths: {} },
  { name: 'stress-tester', version: '2', description: 'Tail-risk stress testing', command: '/stress-test', inputs: [], depths: {} },
  { name: 'repo-documenter', version: '2', description: 'Cited repository documentation', command: '/doc-repo', inputs: [], depths: {} },
  { name: 'epistemic-researcher', version: '2', description: 'Cited deep research', command: '/research', inputs: [], depths: {} },
  { name: 'data-engineer', version: '2', description: 'Onboard Metron data pack', command: '/onboard-pack', inputs: [], depths: {} },
  { name: 'backfill-orchestrator', version: '2', description: 'Sandboxed Metron backfill', command: '/backfill', inputs: [], depths: {} },
  { name: 'sentinel-watcher', version: '2', description: 'Watch-set sentinel polling', command: '/sentinel', inputs: [], depths: {} },
  { name: 'hardware-engineer', version: '3', description: 'Hardware CAD/PCB co-design', command: '/co-design', inputs: [], depths: {} },
  { name: 'capacity-tuner', version: '2', description: 'Host PSI capacity tuning', command: '/capacity-tune', inputs: [], depths: {} },
  { name: 'note-summary', version: '1', description: 'Internal helper without command', command: null, inputs: [], depths: {} },
];

const ALL_EXPECTED_STANDARD_VERBS = [
  '/park',
  '/resume',
  '/drill',
  '/review-week',
  '/bom-source',
  '/fab-release',
  '/dr-drill',
  '/rotate-trust',
  '/triage-capture',
  '/ledger-reconcile',
  '/audit',
  '/bounty-scout',
  '/autopsy',
  '/patch-verify',
  '/hunt',
  '/implement',
  '/verify-spec',
  '/sim-system',
  '/stress-test',
  '/doc-repo',
  '/research',
  '/onboard-pack',
  '/backfill',
  '/sentinel',
  '/co-design',
  '/capacity-tune',
] as const;

const place = (path: string): Place => ({
  path,
  label: path,
  noteId: null,
  editMode: false,
  search: '',
  scroll: [],
  focus: null,
  drafts: [],
});

function makeContexts(state: FocusContexts = NO_CONTEXTS) {
  const parkContext = vi.fn();
  const resume = vi.fn();
  const contexts = { state, parkContext, resume } as unknown as ContextActions;
  return { contexts, parkContext, resume };
}

describe('slashCommands', () => {
  it('exposes the full 24-workflow slash command palette (26 verbs) in standard lens', () => {
    const { contexts } = makeContexts();
    const commands = slashCommands({ contexts, lens: 'standard', navigate: vi.fn(), notify: vi.fn() }, TECHNE_CATALOG);
    const verbs = commands.map((one) => one.verb);

    expect(verbs).toEqual(ALL_EXPECTED_STANDARD_VERBS);
    expect(new Set(verbs).size).toBe(ALL_EXPECTED_STANDARD_VERBS.length);
  });

  it('filters to only off-hours-safe commands under the Off-Hours Focus Lens', () => {
    const { contexts } = makeContexts();
    const commands = slashCommands({ contexts, lens: 'off-hours', navigate: vi.fn(), notify: vi.fn() }, TECHNE_CATALOG);

    expect(commands.map((one) => one.verb)).toEqual(['/park', '/resume', '/drill', '/review-week']);
    for (const hidden of ['/bom-source', '/fab-release', '/dr-drill', '/rotate-trust', '/triage-capture', '/ledger-reconcile', '/audit', '/implement', '/research', '/co-design']) {
      expect(matchingSlash(hidden, commands)).toHaveLength(0);
    }
  });

  it('deduplicates commands by verb (case-insensitive) when Techne overlaps built-ins or repeats a verb', () => {
    const { contexts } = makeContexts();
    const navigate = vi.fn();
    const overlapping: Mission[] = [
      ...TECHNE_CATALOG,
      { name: 'techne-bom-source', version: '1', description: 'Duplicate BOM source', command: '/BOM-SOURCE', inputs: [], depths: {} },
      { name: 'techne-review-week', version: '1', description: 'Duplicate weekly review', command: '/review-week', inputs: [], depths: {} },
      { name: 'techne-triage', version: '1', description: 'Duplicate triage', command: '/triage-capture', inputs: [], depths: {} },
      { name: 'second-audit', version: '2', description: 'Second audit entry', command: '/audit', inputs: [], depths: {} },
    ];

    const commands = slashCommands({ contexts, lens: 'standard', navigate, notify: vi.fn() }, overlapping);
    const verbs = commands.map((one) => one.verb.toLowerCase());
    expect(verbs).toEqual(ALL_EXPECTED_STANDARD_VERBS);
    expect(verbs.filter((v) => v === '/bom-source')).toHaveLength(1);
    expect(verbs.filter((v) => v === '/audit')).toHaveLength(1);

    // Built-in /bom-source stays deterministic and navigates to electronics-orders.
    matchingSlash('/bom-source lamp-v2', commands)[0].command.run('lamp-v2');
    expect(navigate).toHaveBeenCalledWith('electronics-orders?check=lamp-v2');
  });

  it('routes deterministic, Life OS, and Techne mission slash commands cleanly', () => {
    const started = start({ ...NO_CONTEXTS, limit: 2 }, 'Active Work', place('/app/notes'), '2026-12-20T10:00:00Z')!;
    const withParked = { ...park(start(started, 'Second', place('/app/tasks'), '2026-12-20T11:00:00Z')!, 2, null, '2026-12-20T12:00:00Z'), active: 1 };
    const { contexts, parkContext, resume } = makeContexts(withParked);
    const navigate = vi.fn();
    const notify = vi.fn();

    const commands = slashCommands({ contexts, lens: 'standard', navigate, notify }, TECHNE_CATALOG);
    const run = (input: string) => {
      const [match] = matchingSlash(input, commands);
      expect(match).toBeDefined();
      match.command.run(match.rest);
    };

    run('/park pytest -q');
    expect(parkContext).toHaveBeenCalledWith(1, 'pytest -q');

    run('/resume');
    expect(resume).toHaveBeenCalledWith(2);

    run('/review-week 2026-W52');
    expect(navigate).toHaveBeenLastCalledWith('workspace-briefings?week=2026-W52');

    run('/fab-release sensor-board');
    expect(navigate).toHaveBeenLastCalledWith('approvals?kind=fab_release&project=sensor-board');

    run('/dr-drill compact');
    expect(navigate).toHaveBeenLastCalledWith('scheduled-runs?workflow=dr-drill&profile=compact');

    run('/rotate-trust step-ca');
    expect(navigate).toHaveBeenLastCalledWith('triggers?workflow=rotate-trust&scope=step-ca');

    run('/triage-capture receipts');
    expect(navigate).toHaveBeenLastCalledWith('triage?query=receipts');

    run('/ledger-reconcile checking');
    expect(navigate).toHaveBeenLastCalledWith('wealth-cashflow?reconcile=checking');

    run('/audit vault-v2 --depth campaign');
    expect(navigate).toHaveBeenLastCalledWith('missions?mission=security-auditor&ask=vault-v2&depth=campaign');

    run('/sim-system praxis_queue --depth deep');
    expect(navigate).toHaveBeenLastCalledWith('missions?mission=systems-modeler&ask=praxis_queue&depth=deep');
  });
});
