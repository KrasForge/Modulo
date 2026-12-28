import { act, fireEvent, render, screen } from '@testing-library/react';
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
    capture: vi.fn(),
    route: vi.fn(),
    file: vi.fn(),
  }),
}));

let mockPhone = false;
vi.mock('../../mobile/phoneScreen', () => ({
  usePhoneScreen: () => mockPhone,
}));

vi.mock('../../../approvals/ApprovalInbox', () => ({
  ApprovalInbox: () => <p>Decisions the server signs</p>,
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
    },
    onOpenNote: vi.fn(),
    navigateView: vi.fn(),
    currentView: 'triage',
  } as unknown as WorkspaceViewProps;
}

function emptyBootstrap(patch: Partial<InboxHubBootstrap> = {}): InboxHubBootstrap {
  return {
    activeEnclave: 'internal_eng',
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
  mockPara = createEmptyPara();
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
});

afterEach(() => {
  mockPhone = false;
  vi.restoreAllMocks();
});

describe('Inbox Hub & Boundary Command Center (v1.0 Sabotage & Integration Suite)', () => {
  it('SAB-INBOX-02: renders opaque foreign enclave counter without leaking airgap canary bytes and deduplicates Work & Missions Needs Review', async () => {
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

    await act(async () => {
      await Promise.resolve();
    });

    expect(screen.getByTestId('inbox-foreign-opaque-dot')).toHaveTextContent('•1');
    expect(container.textContent).not.toContain('CANARY_INBOX_AIRGAP');
    expect(screen.getByText(/Boundary Zero/i)).toBeInTheDocument();

    // Verify Work & Missions Needs Review shows only active-mission gates (de-duplication)
    const wm = createDefaultWorkMissionsState();
    const stagedMissionId = wm.missions.find((m) => m.status === 'staged')?.mission_id ?? 'M-STAGED-99';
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

  it('SAB-INBOX-03: Outbound OPSEC Airlock fails on airgap Bloom token or EXIF GPS tag and locks [s] Sign & Release disabled', async () => {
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

    vi.spyOn(inboxHubApi, 'bootstrap').mockResolvedValue(
      emptyBootstrap({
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
      }),
    );

    render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        onSelectTab={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const signBtn = screen.getByTestId('gate-sign-release-btn');
    expect(signBtn).toBeDisabled();
  });

  it('SAB-INBOX-04: 409 ArtifactDrift auto-expands raw diff banner and DecisionLedgerView alerts MERKLE_CHAIN_BROKEN', async () => {
    vi.spyOn(inboxHubApi, 'bootstrap').mockResolvedValue(
      emptyBootstrap({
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
      }),
    );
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

    await act(async () => {
      await Promise.resolve();
    });

    fireEvent.click(screen.getByTestId('gate-sign-release-btn'));
    await act(async () => {
      await Promise.resolve();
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

  it('SAB-INBOX-05: Signal Radar is hidden in off-hours, adds 0 badge noise on 50 items, and entity extraction parses wikilinks/duration/amounts', async () => {
    const entities = extractLocalEntities(
      'Walk note [[ADR-0018]] ~45m Mouser BOM €184.20 due 2026-12-31',
    );
    expect(entities.wikilinks).toEqual(['ADR-0018']);
    expect(entities.durationMinutes).toBe(45);
    expect(entities.amounts).toContain('€184.20');
    expect(entities.isoDates).toEqual(['2026-12-31']);

    mockWorkspaceStoreData = {
      ...emptyInboxWorkspaceData(),
      radarItems: Array.from({ length: 50 }, (_, idx) => ({
        id: `rad-${idx}`,
        feedKind: 'cve_exploit',
        source: 'NVD',
        title: `CVE-2026-${1000 + idx}`,
        summary: 'Pull-only advisory',
        score: 92,
        severity: 'high',
        publishedAt: new Date().toISOString(),
        tags: ['rust'],
      })),
    };

    const { rerender } = render(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        lens="standard"
        onSelectTab={vi.fn()}
      />,
    );

    await act(async () => {
      await Promise.resolve();
    });

    // 50 radar items must add 0 to Unified Triage count
    expect(screen.getByTestId('triage-filter-all')).toHaveTextContent('All (0)');
    expect(screen.getByText('Feeds & Forums')).toBeInTheDocument();

    // Switching to off-hours hides Signal Radar completely
    rerender(
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB]}
        activeTab={TRIAGE_TAB}
        viewProps={makeViewProps()}
        lens="off-hours"
        onSelectTab={vi.fn()}
      />,
    );

    expect(screen.queryByText('Feeds & Forums')).not.toBeInTheDocument();
    expect(screen.queryByText('Bounty & CVE Radar')).not.toBeInTheDocument();
  });

  it('shows the decisions that the server signs at /app/approvals, and on a phone at once', async () => {
    const approvals = { ...TRIAGE_TAB, id: 'approvals', label: 'Approvals' };
    const show = (tab: ViewContribution) => (
      <InboxCommandPerspective
        mode={INBOX_MODE}
        tabs={[TRIAGE_TAB, approvals]}
        activeTab={tab}
        viewProps={makeViewProps()}
        lens="standard"
        onSelectTab={vi.fn()}
      />
    );
    const { unmount } = render(show(approvals));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('Decisions the server signs')).toBeInTheDocument();
    unmount();

    mockPhone = true;
    render(show(TRIAGE_TAB));
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText('Decisions the server signs')).toBeInTheDocument();
  });
});
