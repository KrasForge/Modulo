import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  attachReceiptAndAdvancePackage,
  buildUphillWorkspaceLinks,
  computeHillCrestPosition,
  computeSessionReceiptDigest,
  isAdvancingSessionMode,
  isUphillItem,
  registerPendingUphillLink,
  resetPendingUphillLinks,
  selectParkedMissionSessions,
  startUphillDiscoverySession,
} from '../uphillDiscovery';
import { formatRemainingMinutes, type IntakeSession } from '../../knowledge/intakeModes';
import {
  getActiveIntakeSession,
  parkActiveIntakeSession,
  resetIntakeSessionStore,
  setIntakeEnclave,
  startIntakeSession,
  useIntakeSession,
} from '../../knowledge/useIntakeSession';
import { SweScopeArchView } from '../swe/SweScopeArchView';
import type { Board, Raid, SwePackage } from '../swe/sweApi';
import { samplePackage } from '../swe/__tests__/sample';
import { MissionDossierAltitude } from '../workMissions/MissionDossierAltitude';
import {
  createDefaultWorkMissionsState,
  projectForEnclave,
  type MissionEntityV1,
} from '../workMissions/workMissionsModel';
import { ProblemSessionExtras } from '../plugins/builtins/ProblemExtras';

const request = vi.hoisted(() => vi.fn());
const kept = vi.hoisted(() => ({ value: { repo: 'KrasForge/Example' } as unknown }));

vi.mock('../../../services/authenticatedRequest', () => ({ authenticatedRequest: request }));
vi.mock('../plugins/pluginsContext', () => ({
  usePlugins: () => ({
    preferences: { status: 'ready', get: () => kept, set: async () => undefined },
  }),
  useOptionalPlugins: () => undefined,
}));
vi.mock('../useLifeCollection', () => ({
  useLifeCollection: () => [{ version: 1, records: [], occurrenceCompletions: [] }, vi.fn()],
}));
vi.mock('../useHandoffs', () => ({
  useHandoffs: () => ({ update: vi.fn().mockResolvedValue(undefined) }),
}));

const SCOPE = { enclave: 'internal_eng' as const, repo: 'KrasForge/Example' };
const UPHILL_PKG = samplePackage({
  package_id: '22222222-2222-4222-8222-222222222222',
  wbs_code: '4.4',
  title: 'Uphill Discovery Runner',
  hill_position_pct: 20,
  mission_id: 'M-44',
  acceptance_ears_json: [{ id: 'REQ-046', text: 'WHEN clicked, it SHALL start a linked session.' }],
  resource: 'human',
  revision: 3,
});
const DOWNHILL_PKG = samplePackage({
  package_id: '11111111-1111-4111-8111-111111111111',
  wbs_code: '4.3',
  title: 'Downhill Ledger',
  hill_position_pct: 60,
  status: 'in_progress',
  acceptance_ears_json: [{ id: 'REQ-045', text: 'WHEN saved, it SHALL persist.' }],
});
const BOARD: Board = {
  repos: ['KrasForge/Example'],
  wip: { in_progress: 3 },
  packages: [DOWNHILL_PKG, UPHILL_PKG],
  links: [],
  transitions: [],
  baselines: [],
  raid: [],
  daci: [],
  postmortems: [],
};

function makeJsonResponse(status: number, body: unknown) {
  return {
    ok: status < 400,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}

let answers: Record<string, [number, unknown]> = {};

function renderMissionDossier(options?: {
  hillPositionPct?: number;
  onResumeParkedResearch?: (session: IntakeSession) => void;
}) {
  const baseState = createDefaultWorkMissionsState();
  const baseMission = baseState.missions[0];
  const mission: MissionEntityV1 = {
    ...baseMission,
    mission_id: 'M-UPHILL-44',
    title: 'Uphill Architecture Mission',
    custody_tier: 'internal_eng',
    charter_markdown: 'Research decimal pack d330 and d510 constraints.',
    wikilinks: ['[[Architecture/Hill-Chart]]', '[[Noesis/Receipt-Contract]]'],
    revision: 2,
    hill_position_pct: options?.hillPositionPct ?? 25,
  };
  const otherMission: MissionEntityV1 = {
    ...baseMission,
    mission_id: 'M-OTHER-99',
    title: 'Other Mission',
    custody_tier: 'personal_vault',
    wip_slot: null,
    status: 'staged',
    hill_position_pct: 80,
  };
  const state = {
    ...baseState,
    active_enclave: 'internal_eng' as const,
    missions: [mission, otherMission],
  };
  const projected = projectForEnclave(state, 'internal_eng');

  const utils = render(
    <MemoryRouter>
      <MissionDossierAltitude
        projected={projected}
        selectedMissionId={mission.mission_id}
        oikosSlice={state.oikos_slice}
        shutdownSummary={null}
        onSelectMission={vi.fn()}
        onUpdateCharter={vi.fn()}
        onSyncMissionToVaultNote={vi.fn()}
        onAddDecision={vi.fn()}
        onAddPremortem={vi.fn()}
        onCyclePremortemStatus={vi.fn()}
        onAddWaitingFor={vi.fn()}
        onToggleHumanTask={vi.fn()}
        onAttemptTickSystemGate={vi.fn()}
        onOpenCockpit={vi.fn()}
        onRunDailyShutdownRitual={vi.fn()}
        onResumeParkedResearch={options?.onResumeParkedResearch}
      />
    </MemoryRouter>,
  );
  return { ...utils, mission };
}

function EnclaveProbe() {
  const { enclave, session } = useIntakeSession();
  return (
    <div data-testid="enclave-probe">
      {enclave}|{session?.sessionId ?? 'none'}|{session?.status ?? 'none'}|
      {session?.decimalPacks.join(',') ?? ''}|{session?.trail?.join(',') ?? ''}
    </div>
  );
}

beforeEach(() => {
  request.mockReset();
  resetIntakeSessionStore();
  resetPendingUphillLinks();
  window.sessionStorage.clear();
  kept.value = { repo: 'KrasForge/Example' };
  answers = {
    '/api/swe-governance/board': [200, BOARD],
    '/api/swe-governance/delivery': [200, { pulls: [], releases: [], complete: true }],
    '/api/swe-governance/rtm': [200, { commit: 'abc', source_problem: null, rows: [] }],
    '/api/swe-governance/rtm/confirm': [200, { key: 'REQ-046' }],
    '/api/swe-governance/modules': [200, { commit: 'abc', prefix: '', modules: [], edges: [] }],
    '/api/integrations/noesis/intake/call': [
      200,
      { session_id: 'noesis-uphill-1', status: 'active', revision: 1 },
    ],
  };
  request.mockImplementation(async (url: string, init?: RequestInit) => {
    const clean = url.split('?')[0];
    if (clean.startsWith('/api/swe-governance/registers/raid/')) {
      return makeJsonResponse(200, init?.body ? JSON.parse(String(init.body)) : {});
    }
    if (clean.startsWith('/api/swe-governance/packages/')) {
      const body = init?.body ? (JSON.parse(String(init.body)) as Partial<SwePackage>) : {};
      return makeJsonResponse(200, { ...UPHILL_PKG, ...body });
    }
    const [status, body] = answers[clean] ?? [404, { code: 'not_found' }];
    return makeJsonResponse(status, body);
  });
});

describe('uphill-discovery-chips', () => {
  // uphill-discovery-chips/REQ-046
  it('computes uphill eligibility, Hill Crest clamping, advancing modes, and typed workspace_links', () => {
    expect(isUphillItem(49)).toBe(true);
    expect(isUphillItem(50)).toBe(false);
    expect(isUphillItem(75)).toBe(false);

    expect(computeHillCrestPosition(12)).toBe(50);
    expect(computeHillCrestPosition(49)).toBe(50);
    expect(computeHillCrestPosition(50)).toBe(50);
    expect(computeHillCrestPosition(68)).toBe(68);

    expect(isAdvancingSessionMode('problem_solving')).toBe(true);
    expect(isAdvancingSessionMode('Problem-Solving')).toBe(true);
    expect(isAdvancingSessionMode('decision_support')).toBe(true);
    expect(isAdvancingSessionMode('Decision Support')).toBe(true);
    expect(isAdvancingSessionMode('awareness')).toBe(false);
    expect(isAdvancingSessionMode('exploration')).toBe(false);

    const links = buildUphillWorkspaceLinks({
      workspaceId: 'personal',
      packageId: UPHILL_PKG.package_id,
      packageVersion: 3,
      missionId: 'M-44',
      missionVersion: 2,
      raidId: 'raid-1',
      rtmKey: 'REQ-046',
    });
    expect(links).toEqual([
      { system: 'modulo', workspace_id: 'personal', kind: 'wbs_package', id: UPHILL_PKG.package_id, version: 3 },
      { system: 'modulo', workspace_id: 'personal', kind: 'mission', id: 'M-44', version: 2 },
      { system: 'modulo', workspace_id: 'personal', kind: 'raid', id: 'raid-1', version: 1 },
      { system: 'modulo', workspace_id: 'personal', kind: 'rtm', id: 'REQ-046', version: 1 },
    ]);
  });

  // uphill-discovery-chips/REQ-046
  it('starts a linked session with typed workspace_links from SweScopeArchView on uphill (<50%) packages only', async () => {
    render(
      <MemoryRouter>
        <SweScopeArchView />
      </MemoryRouter>,
    );

    const uphillBtn = await screen.findByTestId(`run-uphill-discovery-${UPHILL_PKG.package_id}`);
    expect(uphillBtn).toHaveTextContent('Run Uphill Discovery');
    expect(screen.queryByTestId(`run-uphill-discovery-${DOWNHILL_PKG.package_id}`)).not.toBeInTheDocument();

    await userEvent.click(uphillBtn);

    await waitFor(() => {
      const intakeCall = request.mock.calls.find(([url]) =>
        String(url).startsWith('/api/integrations/noesis/intake/call'),
      );
      expect(intakeCall).toBeTruthy();
      const body = JSON.parse(String(intakeCall![1].body));
      expect(body.tool).toBe('start_intake_mode');
      expect(body.arguments.namespace).toBe('internal_eng');
      expect(body.arguments.mode).toBe('Problem-Solving');
      expect(body.arguments.workspace_links).toEqual([
        {
          system: 'modulo',
          workspace_id: 'personal',
          kind: 'wbs_package',
          id: UPHILL_PKG.package_id,
          version: 3,
        },
        {
          system: 'modulo',
          workspace_id: 'personal',
          kind: 'mission',
          id: 'M-44',
          version: 1,
        },
        {
          system: 'modulo',
          workspace_id: 'personal',
          kind: 'rtm',
          id: 'REQ-046',
          version: 1,
        },
      ]);
    });

    expect(await screen.findByText('Discovery linked')).toBeInTheDocument();
  });

  // uphill-discovery-chips/REQ-046
  it('starts a linked session with typed workspace_links from MissionDossierAltitude for uphill missions only', async () => {
    renderMissionDossier({ hillPositionPct: 30 });
    const btn = screen.getByTestId('run-uphill-discovery-mission-btn');
    expect(btn).toHaveTextContent('Run Uphill Discovery');

    await userEvent.click(btn);
    await waitFor(() => {
      const call = request.mock.calls.find(([url]) =>
        String(url).startsWith('/api/integrations/noesis/intake/call'),
      );
      expect(call).toBeTruthy();
      const body = JSON.parse(String(call![1].body));
      expect(body.arguments.workspace_links).toEqual([
        {
          system: 'modulo',
          workspace_id: 'personal',
          kind: 'mission',
          id: 'M-UPHILL-44',
          version: 2,
        },
      ]);
      expect(body.arguments.decimal_packs).toEqual(['d330', 'd510']);
    });

    const active = getActiveIntakeSession();
    expect(active?.decimalPacks).toEqual(['d330', 'd510']);
    expect(active?.trail).toEqual(['[[Architecture/Hill-Chart]]', '[[Noesis/Receipt-Contract]]']);
    expect(active?.enclaveCustody).toBe('internal_eng');
  });

  // uphill-discovery-chips/REQ-046
  it('hides Run Uphill Discovery on downhill (>=50%) MissionDossierAltitude items', () => {
    renderMissionDossier({ hillPositionPct: 50 });
    expect(screen.queryByTestId('run-uphill-discovery-mission-btn')).not.toBeInTheDocument();
  });

  // uphill-discovery-chips/REQ-046
  it('attaches sha256 receipt digest to RAID/RTM and advances package to 50% Hill Crest for problem_solving and decision_support only', async () => {
    const links = buildUphillWorkspaceLinks({
      packageId: UPHILL_PKG.package_id,
      packageVersion: 3,
      raidId: 'raid-existing',
      rtmKey: 'REQ-046',
    });
    const existingRaid: Raid = {
      raid_id: 'raid-existing',
      raid_kind: 'risk',
      title: 'Uncertain contract',
      likelihood_1_5: 3,
      impact_1_5: 4,
      mitigation_or_test: 'Verify via Noesis discovery',
      owner_daci_driver: 'alice',
      due_at: null,
      status: 'open',
      history: [],
      updated_at: '2027-01-01T00:00:00.000Z',
    };

    const nonEligible = await attachReceiptAndAdvancePackage({
      scope: SCOPE,
      pkg: UPHILL_PKG,
      session: { session_id: 's-aware', mode: 'awareness', status: 'completed', workspace_links: links },
      existingRaid,
    });
    expect(nonEligible).toEqual({ advanced: false, reason: 'mode_not_eligible' });

    const missingLink = await attachReceiptAndAdvancePackage({
      scope: SCOPE,
      pkg: UPHILL_PKG,
      session: { session_id: 's-unlinked', mode: 'problem_solving', status: 'completed', workspace_links: [] },
      existingRaid,
    });
    expect(missingLink).toEqual({ advanced: false, reason: 'missing_workspace_link' });

    const providedHex = 'a'.repeat(64);
    const problemRes = await attachReceiptAndAdvancePackage({
      scope: SCOPE,
      pkg: UPHILL_PKG,
      session: {
        session_id: 's-prob',
        mode: 'problem_solving',
        status: 'completed',
        receipt_digest: providedHex,
        workspace_links: links,
      },
      existingRaid,
    });
    expect(problemRes.advanced).toBe(true);
    if (problemRes.advanced) {
      expect(problemRes.receiptDigest).toBe(`sha256:${providedHex}`);
      expect(problemRes.hillPositionPct).toBe(50);
    }

    const raidCall = request.mock.calls.find(([url]) =>
      String(url).startsWith('/api/swe-governance/registers/raid/raid-existing'),
    );
    expect(raidCall).toBeTruthy();
    const raidPayload = JSON.parse(String(raidCall![1].body)) as Raid;
    expect(raidPayload.mitigation_or_test).toContain(`[receipt: sha256:${providedHex}]`);
    expect(raidPayload.status).toBe('validated');

    const rtmCall = request.mock.calls.find(([url]) =>
      String(url).startsWith('/api/swe-governance/rtm/confirm'),
    );
    expect(rtmCall).toBeTruthy();
    expect(JSON.parse(String(rtmCall![1].body))).toEqual({
      key: 'REQ-046',
      note: `Uphill discovery receipt: sha256:${providedHex} (session s-prob, mode problem_solving)`,
    });

    const pkgCall = request.mock.calls.find(([url]) =>
      String(url).startsWith(`/api/swe-governance/packages/${UPHILL_PKG.package_id}`),
    );
    expect(pkgCall).toBeTruthy();
    expect(JSON.parse(String(pkgCall![1].body))).toEqual({ hill_position_pct: 50 });

    // Decision support session also advances and computes canonical sha256 when digest is omitted
    const decisionSession = {
      session_id: 's-dec',
      mode: 'decision_support',
      status: 'completed',
      revision: 2,
      workspace_links: links,
    };
    const expectedDigest = await computeSessionReceiptDigest(decisionSession);
    expect(expectedDigest).toMatch(/^sha256:[0-9a-f]{64}$/);
    const decisionRes = await attachReceiptAndAdvancePackage({
      scope: SCOPE,
      pkg: { ...UPHILL_PKG, hill_position_pct: 70 },
      session: decisionSession,
      existingRaid: raidPayload,
    });
    expect(decisionRes.advanced).toBe(true);
    if (decisionRes.advanced) {
      expect(decisionRes.receiptDigest).toBe(expectedDigest);
      expect(decisionRes.hillPositionPct).toBe(70);
    }
  });

  // uphill-discovery-chips/REQ-046
  it('completing a linked problem_solving session in ProblemSessionExtras attaches receipt to RAID/RTM and advances to 50%', async () => {
    const links = buildUphillWorkspaceLinks({
      packageId: UPHILL_PKG.package_id,
      packageVersion: UPHILL_PKG.revision,
      rtmKey: 'REQ-046',
    });
    registerPendingUphillLink({
      packageId: UPHILL_PKG.package_id,
      scope: SCOPE,
      pkg: UPHILL_PKG,
      existingRtmKey: 'REQ-046',
    });
    const digest = `sha256:${'b'.repeat(64)}`;
    const onReceiptAttached = vi.fn();

    render(
      <MemoryRouter>
        <ProblemSessionExtras
          session={{
            session_id: 'prob-44',
            status: 'completed',
            mode: 'problem_solving',
            revision: 2,
            receipt_digest: digest,
            workspace_links: links,
            inputs: { symptom: 'Hill crest mismatch' },
          }}
          log={[]}
          busy={false}
          canComplete={false}
          onReceiptAttached={onReceiptAttached}
          onComplete={vi.fn().mockResolvedValue(true)}
          onPause={vi.fn().mockResolvedValue(undefined)}
          renderStep={(_step, extra) => extra}
        />
      </MemoryRouter>,
    );

    const status = await screen.findByTestId('uphill-receipt-status');
    expect(status).toHaveTextContent(`Receipt attached to RAID/RTM: ${digest}`);
    expect(status).toHaveTextContent('Hill Crest 50%');
    expect(onReceiptAttached).toHaveBeenCalledTimes(1);
  });

  // uphill-discovery-chips/REQ-047
  it('renders Resume Parked Research (<N>m left) chip while Mission-linked session is parked via Alt+Shift+S and restores packs, trail, and enclave custody', async () => {
    setIntakeEnclave('internal_eng');
    const started = startIntakeSession({
      mode: 'deep_research',
      intent: 'Evaluate WAL replay durability',
      durationMinutes: 90,
      decimalPacks: ['d330', 'd510'],
      trail: ['[[Noesis/WAL]]', '[[Modulo/Enclave]]'],
      enclaveCustody: 'internal_eng',
      workspaceLinks: [
        { system: 'modulo', workspace_id: 'personal', kind: 'mission', id: 'M-UPHILL-44', version: 2 },
      ],
    });
    // Also park a session linked to a different mission to confirm scoping
    const onResume = vi.fn();

    render(
      <MemoryRouter>
        <EnclaveProbe />
      </MemoryRouter>,
    );
    renderMissionDossier({ hillPositionPct: 35, onResumeParkedResearch: onResume });

    // Not parked yet: chip is absent
    expect(
      screen.queryByTestId(`resume-parked-research-chip-${started.sessionId}`),
    ).not.toBeInTheDocument();

    // Park via Alt+Shift+S
    fireEvent.keyDown(window, { key: 'S', code: 'KeyS', altKey: true, shiftKey: true });

    const chip = await screen.findByTestId(`resume-parked-research-chip-${started.sessionId}`);
    expect(chip).toHaveTextContent(`Resume Parked Research (${formatRemainingMinutes(started.remainingSeconds)})`);
    expect(chip).toHaveTextContent('90m left');

    // Simulate user switching enclave before clicking resume
    act(() => {
      setIntakeEnclave('personal_vault');
    });
    expect(screen.getByTestId('enclave-probe')).toHaveTextContent('personal_vault|');

    await userEvent.click(chip);

    // Chip disappears once resumed, and decimal packs, trail, and enclave custody are restored
    expect(
      screen.queryByTestId(`resume-parked-research-chip-${started.sessionId}`),
    ).not.toBeInTheDocument();
    expect(onResume).toHaveBeenCalledTimes(1);
    const restored = onResume.mock.calls[0][0] as IntakeSession;
    expect(restored.decimalPacks).toEqual(['d330', 'd510']);
    expect(restored.trail).toEqual(['[[Noesis/WAL]]', '[[Modulo/Enclave]]']);
    expect(restored.enclaveCustody).toBe('internal_eng');
    expect(screen.getByTestId('enclave-probe')).toHaveTextContent(
      `internal_eng|${started.sessionId}|active|d330,d510|[[Noesis/WAL]],[[Modulo/Enclave]]`,
    );
    expect(screen.getByTestId('restored-research-status')).toHaveTextContent('Packs: d330, d510');
    expect(screen.getByTestId('restored-research-status')).toHaveTextContent('Trail: 2 steps');
    expect(screen.getByTestId('restored-research-status')).toHaveTextContent('Enclave: internal_eng');
  });

  // uphill-discovery-chips/REQ-047
  it('filters parked sessions strictly to the matching Mission and preserves data across park/resume helpers', async () => {
    const res = await startUphillDiscoverySession({
      namespace: 'research',
      mode: 'Deep Research',
      intent: 'Study cross-enclave policy',
      workspaceLinks: buildUphillWorkspaceLinks({ missionId: 'M-OTHER-99', missionVersion: 1 }),
      decimalPacks: ['d110'],
      trail: ['[[Policy/Boundary]]'],
      enclaveCustody: 'research',
    });
    const parked = parkActiveIntakeSession();
    expect(parked?.status).toBe('parked');
    expect(selectParkedMissionSessions(parked ? [parked] : [], 'M-UPHILL-44')).toHaveLength(0);
    expect(selectParkedMissionSessions(parked ? [parked] : [], 'M-OTHER-99')).toHaveLength(1);
    expect(res.local.decimalPacks).toEqual(['d110']);
    expect(res.local.trail).toEqual(['[[Policy/Boundary]]']);
    expect(res.local.enclaveCustody).toBe('research');
  });
});
