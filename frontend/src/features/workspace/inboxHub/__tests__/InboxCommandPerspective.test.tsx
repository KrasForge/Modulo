import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { Inbox } from 'lucide-react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createEmptyPara, type ParaData } from '../../para';
import type { ViewContribution, WorkspaceViewProps } from '../../plugins/types';
import {
  emptyInboxWorkspaceData,
  evaluateLocalOpsecPreflight,
  extractLocalEntities,
  type InboxHubBootstrap,
  type InboxWorkspaceData,
  type LedgerVerifyResult,
} from '../inboxHubModel';
import { InboxHubApiError, inboxHubApi } from '../inboxHubApi';
import { InboxCommandPerspective } from '../InboxCommandPerspective';
import { DecisionLedgerView } from '../DecisionLedgerView';
import {
  createDefaultWorkMissionsState,
  projectForEnclave,
} from '../../workMissions/workMissionsModel';
import { inboxCards } from '../../../approvals/inboxCards';
import { localReviews } from '../../../approvals/localReviews';
import * as approvalService from '../../../approvals/approvalService';
import { praxisApi } from '../../../praxis/praxisApi';

let mockPara: ParaData = createEmptyPara();
let mockWorkspaceStoreData: InboxWorkspaceData = emptyInboxWorkspaceData();

vi.mock('../../useParaStore', () => ({
  useParaStore: () => [
    mockPara,
    (updater: ParaData | ((prev: ParaData) => ParaData)) => {
      mockPara = typeof updater === 'function' ? updater(mockPara) : updater;
      return true;
    },
    true,
  ],
}));

vi.mock('../../useWorkspaceStore', () => ({
  useServerWorkspaceStore: (
    _ns: string,
    key: string,
    _ls: string,
    initial: unknown,
  ) => {
    if (key === 'workspace') {
      return [
        mockWorkspaceStoreData,
        (updater: InboxWorkspaceData | ((prev: InboxWorkspaceData) => InboxWorkspaceData)) => {
          mockWorkspaceStoreData =
            typeof updater === 'function' ? updater(mockWorkspaceStoreData) : updater;
          return true;
        },
        true,
      ] as const;
    }
    return [initial, vi.fn(), true] as const;
  },
}));

vi.mock('../../inbox/useCaptures', () => ({
  useCaptures: () => ({
    captures: [],
    add: vi.fn(),
    route: vi.fn(),
    file: vi.fn(),
    ready: true,
  }),
}));

vi.mock('../../mobile/phoneScreen', () => ({
  usePhoneScreen: () => false,
}));

const INBOX_MODE = {
  id: 'inbox',
  label: 'Inbox',
  icon: Inbox,
  order: 2,
};

const TRIAGE_TAB = {
  id: 'triage',
  label: 'Personal Triage',
  icon: Inbox,
  order: 1,
  mode: 'inbox',
  component: () => null,
} as unknown as ViewContribution;

function makeViewProps(): WorkspaceViewProps {
  return {
    data: {
      notes: [],
      createNote: vi.fn().mockResolvedValue({ id: 77, title: 'Untitled', content: '' }),
      updateNote: vi.fn().mockResolvedValue(undefined),
      addTag: vi.fn().mockResolvedValue(true),
    },
    onOpenNote: vi.fn(),
    navigateView: vi.fn(),
    currentView: 'triage',
  } as unknown as WorkspaceViewProps;
}

function emptyBootstrap(patch: Partial<InboxHubBootstrap> = {}): InboxHubBootstrap {
  return {
    activeEnclave: 'personal_vault',
    quietMode: false,
    items: [],
    quietBufferedCount: 0,
    quietBufferedItems: [],
    expiringClocks: [],
    opaqueForeignCounts: [],
    todaySignedReceiptsCount: 0,
    ledgerStatus: 'EMPTY',
    latestMerkleRoot: '0'.repeat(64),
    ...patch,
  };
}

beforeEach(() => {
  mockPara = {
    ...createEmptyPara(),
    projects: [
      {
        id: 'proj-1',
        name: 'Modulo Redesign',
        outcome: 'Clean Inbox UX',
        status: 'Active',
        areaIds: ['area-1'],
        priority: 'P1',
      },
    ],
    areas: [
      {
        id: 'area-1',
        name: 'Engineering',
        category: 'Work',
        focus: 'Core',
        health: 'Growing',
        vision: '',
      },
    ],
  };
  mockWorkspaceStoreData = emptyInboxWorkspaceData();

  vi.spyOn(inboxHubApi, 'bootstrap').mockResolvedValue(emptyBootstrap());
  vi.spyOn(inboxHubApi, 'verifyLedger').mockResolvedValue({
    valid: true,
    status: 'EMPTY',
    totalEntries: 0,
    verifiedCount: 0,
    todayReceiptsCount: 0,
    latestMerkleRoot: '0'.repeat(64),
    entries: [],
  });
  vi.spyOn(inboxCards, 'open').mockResolvedValue({ cards: [], outcomes: {} });
  vi.spyOn(localReviews, 'open').mockResolvedValue({
    proposals: [],
    layouts: [],
    simulations: [],
  });
  vi.spyOn(approvalService, 'listApprovals').mockResolvedValue([]);
  vi.spyOn(praxisApi, 'pendingApprovals').mockResolvedValue({
    approvals: [],
    complete: true,
    configured: true,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('Inbox Hub (Lean Triage + Unified Decisions)', () => {
  it('renders lean 6-section sidebar without manual-entry CRM/Mail/Radar shells and keeps detail drawer closed at inbox zero', async () => {
    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('calm-boundary-zero-card')).toBeInTheDocument();
    });

    // Lean 6-item sidebar
    expect(screen.getByTestId('inbox-nav-triage')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-captures')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-decisions')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-outbound')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-waiting')).toBeInTheDocument();
    expect(screen.getByTestId('inbox-nav-history')).toBeInTheDocument();

    // Removed manual-entry shells should not exist
    expect(screen.queryByText('People & CRM')).not.toBeInTheDocument();
    expect(screen.queryByText('Mail & Letters')).not.toBeInTheDocument();
    expect(screen.queryByText('Feeds & Forums')).not.toBeInTheDocument();
    expect(screen.queryByText('Bounty & CVE Radar')).not.toBeInTheDocument();

    // Contextual drawer stays closed until an item is selected
    expect(screen.queryByTestId('inbox-detail-drawer')).not.toBeInTheDocument();
  });

  it('unifies live /api/inbox/* reviewer cards and MCP Agent Proposals into the Inbox stream and opens them in the detail drawer', async () => {
    vi.spyOn(inboxCards, 'open').mockResolvedValue({
      cards: [
        {
          id: 'card-42',
          source: 'noesis',
          externalId: 'ext-42',
          kind: 'claim_conflict',
          title: 'Conflicting benchmark citation in Q4 paper',
          summary: 'Two sources report different latency numbers.',
          artifactRef: 'noesis://claim/42',
          artifactSha256: 'a'.repeat(64),
          payload: {},
          revision: 1,
          state: 'OPEN',
          createdAt: new Date().toISOString(),
          updatedAt: new Date().toISOString(),
        },
      ],
      outcomes: { claim_conflict: ['APPROVED', 'REJECTED'] },
    });
    vi.spyOn(localReviews, 'open').mockResolvedValue({
      proposals: [
        {
          id: 'prop-9',
          kind: 'note_create',
          target: {},
          payload: { title: 'Weekly summary draft' },
          summary: 'Create weekly summary note',
          agent: 'noesis-agent',
          status: 'pending',
          createdAt: new Date().toISOString(),
          artifactSha256: 'b'.repeat(64),
        },
      ],
      layouts: [],
      simulations: [],
    });

    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('Conflicting benchmark citation in Q4 paper')).toBeInTheDocument();
      expect(screen.getByText('Create weekly summary note')).toBeInTheDocument();
    });

    // Clicking an Agent Proposal opens the contextual detail drawer with Apply / Reject
    fireEvent.click(screen.getByText('Create weekly summary note'));
    expect(screen.getByTestId('inbox-detail-drawer')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Apply' })).toBeInTheDocument();

    // Closing the drawer returns to full-width list
    fireEvent.click(screen.getByTestId('close-detail-drawer-btn'));
    expect(screen.queryByTestId('inbox-detail-drawer')).not.toBeInTheDocument();
  });

  it('routes a capture to a PARA task with chosen Project, Area, and Priority via CaptureRoutePanel', async () => {
    vi.spyOn(inboxHubApi, 'routeCapture').mockResolvedValue({
      item: {
        itemId: 'cap-1',
        custodyTier: 'personal_vault',
        tlp: 'TLP:CLEAR',
        streamKind: 'raw_capture',
        sourcePluginId: 'inbox.universal_capture',
        status: 'routed',
        title: 'Audit keyboard shortcuts [[inbox]] ~30m 2026-12-31',
        summaryPreview: 'Verify j/k and Esc behavior',
        praxisBlockerCount: 0,
        clingoPriorityRank: 50,
        opsecPreflight: {
          tlpCeilingPass: true,
          tlpCeilingDetail: 'OK',
          bloomClean: true,
          bloomHitCount: 0,
          metadataScrubbed: true,
          metadataIssues: [],
        },
        extractedEntities: extractLocalEntities('Audit keyboard shortcuts [[inbox]] ~30m 2026-12-31'),
        gatePayload: {},
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      },
      target: 'task',
      destinationRef: 'Task: Audit keyboard shortcuts',
    });

    vi.spyOn(inboxHubApi, 'bootstrap').mockImplementation(async (enclave) => {
      if (enclave !== 'personal_vault') return emptyBootstrap({ activeEnclave: enclave });
      return emptyBootstrap({
        activeEnclave: 'personal_vault',
        items: [
          {
            itemId: 'cap-1',
            custodyTier: 'personal_vault',
            tlp: 'TLP:CLEAR',
            streamKind: 'raw_capture',
            sourcePluginId: 'inbox.universal_capture',
            status: 'triage',
            title: 'Audit keyboard shortcuts [[inbox]] ~30m 2026-12-31',
            summaryPreview: 'Verify j/k and Esc behavior',
            praxisBlockerCount: 0,
            clingoPriorityRank: 50,
            opsecPreflight: {
              tlpCeilingPass: true,
              tlpCeilingDetail: 'OK',
              bloomClean: true,
              bloomHitCount: 0,
              metadataScrubbed: true,
              metadataIssues: [],
            },
            extractedEntities: extractLocalEntities(
              'Audit keyboard shortcuts [[inbox]] ~30m 2026-12-31',
            ),
            gatePayload: {},
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      });
    });

    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    const row = await screen.findByTestId('triage-row-cap-1');
    fireEvent.click(row);

    expect(screen.getByTestId('capture-route-panel')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Project'), { target: { value: 'proj-1' } });
    fireEvent.change(screen.getByLabelText('Area'), { target: { value: 'area-1' } });
    fireEvent.change(screen.getByLabelText('Priority'), { target: { value: 'P1' } });

    await act(async () => {
      fireEvent.click(screen.getByTestId('capture-route-submit-btn'));
    });

    expect(mockPara.tasks.length).toBe(1);
    expect(mockPara.tasks[0].projectId).toBe('proj-1');
    expect(mockPara.tasks[0].areaId).toBe('area-1');
    expect(mockPara.tasks[0].priority).toBe('P1');
    expect(mockPara.tasks[0].estimatedMinutes).toBe(30);
    expect(mockPara.tasks[0].deadline).toBe('2026-12-31');
  });

  it('SAB-INBOX-02: renders opaque foreign airgap enclave counter without leaking canary bytes and deduplicates Work & Missions Needs Review', async () => {
    vi.spyOn(inboxHubApi, 'bootstrap').mockResolvedValue(
      emptyBootstrap({
        opaqueForeignCounts: [
          {
            custodyTier: 'engagement_airgap',
            pendingGatesCount: 1,
            urgentSlaCount: 0,
          },
        ],
        todaySignedReceiptsCount: 2,
        ledgerStatus: 'VERIFIED',
      }),
    );

    const { container } = render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('inbox-foreign-opaque-dot')).toHaveTextContent('•1');
    });
    expect(container.textContent).not.toContain('CANARY_INBOX_AIRGAP');
    expect(screen.getByText(/Inbox zero/i)).toBeInTheDocument();

    const wm = createDefaultWorkMissionsState();
    const stagedMissionId =
      wm.missions.find((m) => m.status === 'staged')?.mission_id ?? 'M-STAGED-99';
    const baseGate = wm.reviewer_gates[0];
    wm.reviewer_gates.push({
      ...baseGate,
      id: 'gate-staged-only',
      custody_tier: 'internal_eng',
      mission_id: stagedMissionId,
      title: 'Staged mission gate should stay in Inbox only',
      status: 'PENDING',
    });
    const projected = projectForEnclave(wm, 'internal_eng');
    expect(projected.rankedReviewerGates.some((g) => g.id === 'gate-staged-only')).toBe(false);
  });

  it('SAB-INBOX-03: Outbound OPSEC Airlock fails on airgap Bloom token or EXIF GPS tag and locks Sign & Release disabled', async () => {
    const failedPreflight = evaluateLocalOpsecPreflight({
      tlp: 'TLP:AMBER',
      custodyTier: 'internal_eng',
      body: 'Advisory attached with GPSLatitude: 52.52 and CANARY_BLOOM_SECRET',
      recipient: 'psirt@target.io',
      bloomTokens: ['CANARY_BLOOM_SECRET'],
    });
    expect(failedPreflight.bloomClean).toBe(false);
    expect(failedPreflight.bloomHitCount).toBe(1);
    expect(failedPreflight.metadataScrubbed).toBe(false);

    vi.spyOn(inboxHubApi, 'bootstrap').mockImplementation(async (enclave) => {
      if (enclave !== 'internal_eng') return emptyBootstrap({ activeEnclave: enclave });
      return emptyBootstrap({
        activeEnclave: 'internal_eng',
        items: [
          {
            itemId: 'out-1',
            custodyTier: 'internal_eng',
            tlp: 'TLP:AMBER',
            streamKind: 'outbound_quarantine',
            sourcePluginId: 'inbox.outbound_comms_gate',
            status: 'triage',
            title: 'Outbound Advisory CVD-2026-04',
            summaryPreview: 'Contains unstripped EXIF and bloom hit',
            artifactSha256: 'c'.repeat(64),
            praxisBlockerCount: 0,
            clingoPriorityRank: 10,
            opsecPreflight: failedPreflight,
            extractedEntities: { wikilinks: [], isoDates: [], amounts: [], ibans: [] },
            gatePayload: {
              recipient: 'psirt@target.io',
              body: 'GPSLatitude: 52.52 CANARY_BLOOM_SECRET',
            },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      });
    });

    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    const row = await screen.findByTestId('triage-row-out-1');
    fireEvent.click(row);

    const signBtn = screen.getByTestId('gate-sign-release-btn');
    expect(signBtn).toBeDisabled();
  });

  it('SAB-INBOX-04: 409 ArtifactDrift auto-expands raw diff banner and DecisionLedgerView alerts MERKLE_CHAIN_BROKEN', async () => {
    vi.spyOn(inboxHubApi, 'bootstrap').mockImplementation(async (enclave) => {
      if (enclave !== 'internal_eng') return emptyBootstrap({ activeEnclave: enclave });
      return emptyBootstrap({
        activeEnclave: 'internal_eng',
        items: [
          {
            itemId: 'gate-oikos-1',
            custodyTier: 'internal_eng',
            tlp: 'TLP:AMBER',
            streamKind: 'reviewer_gate',
            sourcePluginId: 'inbox.oikos_rollout_gate',
            status: 'triage',
            title: 'Oikos Rollout: Tetragon v1.8',
            summaryPreview: 'Unblocks host boot',
            artifactSha256: 'd'.repeat(64),
            praxisBlockerCount: 2,
            clingoPriorityRank: 5,
            opsecPreflight: {
              tlpCeilingPass: true,
              tlpCeilingDetail: 'OK',
              bloomClean: true,
              bloomHitCount: 0,
              metadataScrubbed: true,
              metadataIssues: [],
            },
            extractedEntities: { wikilinks: [], isoDates: [], amounts: [], ibans: [] },
            gatePayload: { generationHash: 'gen-418', cgroupRamGb: 24, physicalRamGb: 64 },
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
          },
        ],
      });
    });
    vi.spyOn(inboxHubApi, 'decideGate').mockRejectedValue(
      new InboxHubApiError('Artifact hash changed on disk', 409, 'ArtifactDrift'),
    );

    const view = render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    const row = await screen.findByTestId('triage-row-gate-oikos-1');
    fireEvent.click(row);

    await act(async () => {
      fireEvent.click(screen.getByTestId('gate-sign-release-btn'));
    });

    expect(screen.getAllByText(/409 ArtifactDrift/i).length).toBeGreaterThan(0);
    view.unmount();

    const broken: LedgerVerifyResult = {
      valid: false,
      status: 'MERKLE_CHAIN_BROKEN',
      totalEntries: 2,
      verifiedCount: 1,
      todayReceiptsCount: 2,
      latestMerkleRoot: 'f'.repeat(64),
      brokenSeqNo: 2,
      brokenReason: 'entryMerkleRoot mismatch at seqNo=2',
      entries: [],
    };
    render(
      <DecisionLedgerView
        activeEnclave="internal_eng"
        verification={broken}
        onReverify={vi.fn()}
      />,
    );
    expect(screen.getAllByText(/MERKLE_CHAIN_BROKEN/i).length).toBeGreaterThan(0);
    expect(screen.getByText(/entryMerkleRoot mismatch at seqNo=2/i)).toBeInTheDocument();
  });
});
