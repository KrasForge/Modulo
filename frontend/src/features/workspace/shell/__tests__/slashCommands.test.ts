import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  configureIntakeSessionBackend,
  getActiveIntakeSession,
  getPreflightBlockers,
  resetIntakeSessionStore,
  type IntakeToolName,
  type PendingIntakeOp,
} from '../../../knowledge/useIntakeSession';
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

const DOMAIN_III_VERBS = [
  '/intake',
  '/brief',
  '/survey',
  '/research',
  '/decide',
  '/resolve',
  '/reconcile-claim',
  '/compose-dossier',
  '/publish-release',
  '/internalize',
  '/audit-drift',
  '/curate-kb',
  '/kb-create',
  '/kg-extract',
  '/kg-link-analysis',
  '/kb-wiki',
] as const;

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
  ...DOMAIN_III_VERBS,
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

beforeEach(() => {
  configureIntakeSessionBackend(null);
  resetIntakeSessionStore();
});

describe('slashCommands', () => {
  it('exposes the full slash command palette including all 12 Domain III workflows alongside existing catalog verbs', () => {
    const { contexts } = makeContexts();
    const commands = slashCommands({ contexts, lens: 'standard', navigate: vi.fn(), notify: vi.fn() }, TECHNE_CATALOG);
    const verbs = commands.map((one) => one.verb);

    expect(verbs).toEqual(ALL_EXPECTED_STANDARD_VERBS);
    expect(new Set(verbs).size).toBe(ALL_EXPECTED_STANDARD_VERBS.length);
    for (const verb of [...DOMAIN_III_VERBS, '/onboard-pack', '/backfill', '/sentinel']) {
      expect(verbs).toContain(verb);
    }
  });

  it('filters to only off-hours-safe commands under the Off-Hours Focus Lens', () => {
    const { contexts } = makeContexts();
    const commands = slashCommands({ contexts, lens: 'off-hours', navigate: vi.fn(), notify: vi.fn() }, TECHNE_CATALOG);

    expect(commands.map((one) => one.verb)).toEqual(['/park', '/resume', '/drill', '/review-week']);
    for (const hidden of [
      '/bom-source', '/fab-release', '/dr-drill', '/rotate-trust', '/triage-capture', '/ledger-reconcile',
      '/intake', '/brief', '/survey', '/research', '/decide', '/resolve', '/reconcile-claim',
      '/compose-dossier', '/publish-release', '/internalize', '/audit-drift', '/curate-kb',
      '/kb-create', '/kg-extract', '/kg-link-analysis', '/kb-wiki',
      '/audit', '/implement', '/co-design',
    ]) {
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
      { name: 'techne-research-dup', version: '2', description: 'Duplicate research', command: '/RESEARCH', inputs: [], depths: {} },
      { name: 'second-audit', version: '2', description: 'Second audit entry', command: '/audit', inputs: [], depths: {} },
    ];

    const commands = slashCommands({ contexts, lens: 'standard', navigate, notify: vi.fn() }, overlapping);
    const verbs = commands.map((one) => one.verb.toLowerCase());
    expect(verbs).toEqual(ALL_EXPECTED_STANDARD_VERBS);
    expect(verbs.filter((v) => v === '/bom-source')).toHaveLength(1);
    expect(verbs.filter((v) => v === '/research')).toHaveLength(1);
    expect(verbs.filter((v) => v === '/audit')).toHaveLength(1);

    // Built-in /bom-source stays deterministic and navigates to electronics-orders.
    matchingSlash('/bom-source lamp-v2', commands)[0].command.run('lamp-v2');
    expect(navigate).toHaveBeenCalledWith('electronics-orders?check=lamp-v2');
  });

  it('routes deterministic, Life OS, Domain III, and Techne mission slash commands cleanly', () => {
    const started = start({ ...NO_CONTEXTS, limit: 2 }, 'Active Work', place('/app/notes'), '2026-12-20T10:00:00Z')!;
    const withParked = { ...park(start(started, 'Second', place('/app/tasks'), '2026-12-20T11:00:00Z')!, 2, null, '2026-12-20T12:00:00Z'), active: 1 };
    const { contexts, parkContext, resume } = makeContexts(withParked);
    const navigate = vi.fn();
    const notify = vi.fn();

    const commands = slashCommands({ contexts, lens: 'standard', navigate, notify }, TECHNE_CATALOG);
    const run = (input: string) => {
      const [match] = matchingSlash(input, commands);
      expect(match, `expected match for ${input}`).toBeDefined();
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

    // Domain III v2.2 slash workflows
    run('/intake morning brief on d330 inflation watches');
    expect(navigate).toHaveBeenLastCalledWith(
      'information-intake?mode=awareness&workflow=%2Fbrief&ask=morning+brief+on+d330+inflation+watches',
    );
    expect(notify).toHaveBeenLastCalledWith('Intake: Awareness (15m cap)', '/brief · d330');

    run('/brief --window 24h');
    expect(navigate).toHaveBeenLastCalledWith('topic-watchlists?mode=awareness&workflow=brief&ask=--window+24h');

    run('/survey european bond markets');
    expect(navigate).toHaveBeenLastCalledWith('information-intake?mode=exploration&workflow=survey&ask=european+bond+markets');

    run('/research eurozone unemployment vintage --depth deep');
    expect(navigate).toHaveBeenLastCalledWith('missions?mission=epistemic-researcher&mode=deep_research&ask=eurozone+unemployment+vintage&depth=deep');

    run('/decide rust vs zig');
    expect(navigate).toHaveBeenLastCalledWith('noesis-decision?mode=decision_support&workflow=decide&ask=rust+vs+zig');

    run('/resolve rfc 9110 caching ambiguity');
    expect(navigate).toHaveBeenLastCalledWith('noesis-problem?mode=problem_solving&workflow=resolve&ask=rfc+9110+caching+ambiguity');

    run('/reconcile-claim gdp revision 2023');
    expect(navigate).toHaveBeenLastCalledWith('noesis-problem?mode=problem_solving&workflow=reconcile-claim&ask=gdp+revision+2023');

    run('/compose-dossier q4-macro');
    expect(navigate).toHaveBeenLastCalledWith('noesis-creation?mode=creation&workflow=compose-dossier&ask=q4-macro');

    run('/publish-release garden-v2');
    expect(navigate).toHaveBeenLastCalledWith('noesis-playbooks?mode=externalization&workflow=publish-release&ask=garden-v2');

    run('/internalize bundle-42');
    expect(navigate).toHaveBeenLastCalledWith('noesis-practice?mode=internalization&workflow=internalize&ask=bundle-42');

    run('/audit-drift citations.lock.json');
    expect(navigate).toHaveBeenLastCalledWith('noesis-iteration?mode=iteration&workflow=audit-drift&ask=citations.lock.json');

    run('/curate-kb entity-matches');
    expect(navigate).toHaveBeenLastCalledWith('noesis-maintenance?mode=maintenance&workflow=curate-kb&ask=entity-matches');

    // ADR-009 KB / KG slash workflows
    run('/kb-create mev_hooks_2026 /srv/corpora/v4-hooks');
    expect(navigate).toHaveBeenLastCalledWith(
      'noesis-maintenance?mode=maintenance&workflow=kb-create&kb=mev_hooks_2026&ask=mev_hooks_2026+%2Fsrv%2Fcorpora%2Fv4-hooks',
    );

    run('/kg-extract mev_hooks_2026');
    expect(navigate).toHaveBeenLastCalledWith(
      'noesis-maintenance?mode=maintenance&workflow=kg-extract&kb=mev_hooks_2026&ask=mev_hooks_2026',
    );

    run('/kg-link-analysis mev_hooks_2026 PoolManager');
    expect(navigate).toHaveBeenLastCalledWith(
      'information-intake?mode=exploration&workflow=kg-link-analysis&kb=mev_hooks_2026&ask=mev_hooks_2026+PoolManager',
    );

    run('/kb-wiki mev_hooks_2026 --filter cluster:hooks');
    expect(navigate).toHaveBeenLastCalledWith(
      'noesis-creation?mode=creation&workflow=kb-wiki&kb=mev_hooks_2026&ask=mev_hooks_2026+--filter+cluster%3Ahooks',
    );

    run('/audit vault-v2 --depth campaign');
    expect(navigate).toHaveBeenLastCalledWith('missions?mission=security-auditor&ask=vault-v2&depth=campaign');

    run('/sim-system praxis_queue --depth deep');
    expect(navigate).toHaveBeenLastCalledWith('missions?mission=systems-modeler&ask=praxis_queue&depth=deep');
  });

  // crash-safe-session-pill/REQ-032
  it('wires /intake <prompt> to persist pendingIntakeOp before calling route -> preflight -> start', async () => {
    const events: string[] = [];
    const savedOps: PendingIntakeOp[] = [];
    let storedOp: PendingIntakeOp | null = null;
    let version = 0;

    configureIntakeSessionBackend({
      async loadPendingOp() { return { op: storedOp, version }; },
      async savePendingOp(op, expectedVersion) {
        if (expectedVersion !== version) throw new Error('VERSION_CONFLICT');
        events.push('savePendingOp');
        savedOps.push(op);
        storedOp = op;
        version += 1;
        return version;
      },
      async clearPendingOp(expectedVersion) {
        events.push('clearPendingOp');
        storedOp = null;
        version = expectedVersion + 1;
        return version;
      },
      async callTool<T extends Record<string, unknown>>(tool: IntakeToolName, args: Record<string, unknown>): Promise<T> {
        events.push(tool);
        if (tool === 'route_intake_mode') return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] } as unknown as T;
        if (tool === 'preflight_intake_mode') return { ready: true, blockers: [] } as unknown as T;
        return {
          session_id: 'srv-slash-1',
          mode: args.mode,
          status: 'active',
          duration_minutes: 15,
          hard_cap_minutes: 15,
          remaining_seconds: 900,
          revision: 1,
        } as unknown as T;
      },
      getActiveEnclave() { return 'research'; },
    });

    const navigate = vi.fn();
    const notify = vi.fn();
    const { contexts } = makeContexts(NO_CONTEXTS);
    const commands = slashCommands({ contexts, lens: 'standard', navigate, notify }, TECHNE_CATALOG);
    const intake = commands.find((c) => c.verb === '/intake')!;
    intake.run('morning brief on d330 inflation watches');

    await vi.waitFor(() => expect(getActiveIntakeSession()?.sessionId).toBe('srv-slash-1'));
    expect(events.slice(0, 4)).toEqual([
      'savePendingOp',
      'route_intake_mode',
      'preflight_intake_mode',
      'start_intake_mode',
    ]);
    expect(savedOps[0].prompt).toBe('morning brief on d330 inflation watches');
    expect(savedOps[0].enclave).toBe('research');
    expect(savedOps[0].request_key).toBeTruthy();
    configureIntakeSessionBackend(null);
  });

  // crash-safe-session-pill/REQ-033
  it('blocks /intake and notifies when preflight_intake_mode returns ready=false', async () => {
    let storedOp: PendingIntakeOp | null = null;
    let version = 0;

    configureIntakeSessionBackend({
      async loadPendingOp() { return { op: storedOp, version }; },
      async savePendingOp(op) { storedOp = op; version += 1; return version; },
      async clearPendingOp(expectedVersion) { storedOp = null; version = expectedVersion + 1; return version; },
      async callTool<T extends Record<string, unknown>>(tool: IntakeToolName): Promise<T> {
        if (tool === 'route_intake_mode') return { mode: 'awareness', workflow: '/brief', decimal_packs: ['d330'] } as unknown as T;
        if (tool === 'preflight_intake_mode') {
          return {
            ready: false,
            blockers: [{ code: 'missing_scope', detail: 'needs intake:start' }],
          } as unknown as T;
        }
        throw new Error('start_intake_mode must not be called');
      },
      getActiveEnclave() { return 'research'; },
    });

    const navigate = vi.fn();
    const notify = vi.fn();
    const { contexts } = makeContexts(NO_CONTEXTS);
    const commands = slashCommands({ contexts, lens: 'standard', navigate, notify }, TECHNE_CATALOG);
    commands.find((c) => c.verb === '/intake')!.run('morning brief on d330 inflation watches');

    await vi.waitFor(() => expect(getPreflightBlockers()).not.toBeNull());
    expect(getActiveIntakeSession()).toBeNull();
    expect(notify).toHaveBeenLastCalledWith('Intake preflight blocked: Awareness', 'needs intake:start');
    configureIntakeSessionBackend(null);
  });
});
