import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApprovalInbox } from '../ApprovalInbox';
import {
  DOMAIN_IV_SIGNOFF_PLUGIN_ID,
  isDomainIVSignoffCard,
  parseDomainIVSignoffPayload,
} from '../domainIVSignoff';
import { SystemHealthDashboard, type ChoraBitemporalEdge, type SystemHealthSnapshot } from '../../observability/SystemHealthDashboard';
import * as api from '../approvalService';

const { praxis } = vi.hoisted(() => ({ praxis: { pendingApprovals: vi.fn(), decide: vi.fn() } }));
vi.mock('../../praxis/praxisApi', async () => ({ ...(await vi.importActual('../../praxis/praxisApi')), praxisApi: praxis }));

const { local } = vi.hoisted(() => ({ local: { open: vi.fn(), resolve: vi.fn() } }));
vi.mock('../localReviews', () => ({ localReviews: local }));

const { cards } = vi.hoisted(() => ({ cards: { open: vi.fn(), resolve: vi.fn() } }));
vi.mock('../inboxCards', async () => ({ ...(await vi.importActual('../inboxCards')), inboxCards: cards }));
import type { InboxCard } from '../inboxCards';

vi.mock('../approvalService', async () => ({
  ...(await vi.importActual('../approvalService')),
  listApprovals: vi.fn(),
  getApproval: vi.fn(),
  decideApproval: vi.fn(),
}));

const GDSII_SHA = '7'.repeat(64);
const RDL_SHA = '1'.repeat(64);

const ndaSignoffCard: InboxCard = {
  id: 'card-morphe-117',
  source: 'morphe',
  externalId: 'hw_changes/2026-12-dma-iommu-v2',
  kind: 'domain_iv_signoff',
  title: 'Domain IV Tier 3 Hardware Sign-Off: hw_changes/2026-12-dma-iommu-v2 (tsmc_nda_5nm)',
  summary: 'SVA proved_unbounded · STA setup +0.18ns / hold +0.09ns · DRC 0 / LVS 0 · pdk_nda_airgap (TLP:RED).',
  artifactRef: 'modulo://approvals/hw-2026-0094',
  artifactSha256: GDSII_SHA,
  payload: {
    schema: 'aristoteles.morphe.signoff_receipt-v1',
    capsule_id: 'hw_changes/2026-12-dma-iommu-v2',
    tier: 3,
    pdk: 'tsmc_nda_5nm',
    custody_mode: 'pdk_nda_airgap',
    artifacts: {
      rtl_commit_sha: '8a4f21c9d0e112b34f56a7890c123d45e678f901',
      systemrdl_sha256: `sha256:${RDL_SHA}`,
      gdsii_sha256: `sha256:${GDSII_SHA}`,
    },
    ppa_deltas: {
      area_delta_pct: -2.4,
      power_delta_mw: -1.85,
      freq_delta_mhz: 12.5,
    },
    sta_slack_histogram: [
      { label: '0.00–0.20ns', count: 14 },
      { label: '0.20–0.50ns', count: 82 },
    ],
    verification_gates: {
      formal_sva_status: 'proved_unbounded',
      cover_vacuity_failures: 0,
      cdc_souffle_violations: 0,
      hdl_mutation_kill_rate: 0.91,
      sta_worst_setup_slack_ns: 0.18,
      sta_worst_hold_slack_ns: 0.09,
      drc_violations: 0,
      lvs_mismatches: 0,
      chora_worst_droop_mv: 84.3,
      chora_peak_junction_c: 111.6,
    },
    actions: ['APPROVED', 'REJECTED'],
  },
  revision: 1,
  state: 'OPEN',
  createdAt: '2026-12-25T12:00:00Z',
  updatedAt: '2026-12-25T12:00:00Z',
};

beforeEach(() => {
  vi.mocked(api.listApprovals).mockResolvedValue([]);
  praxis.pendingApprovals.mockReset().mockResolvedValue({ configured: false, complete: true, approvals: [] });
  local.open.mockReset().mockResolvedValue({ proposals: [], layouts: [], simulations: [] });
  cards.open.mockReset().mockResolvedValue({ cards: [], outcomes: {} });
  cards.resolve.mockReset();
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Domain IV inbox.domain_iv_signoff (MORPHE-117, SAB-HW-06) & SystemHealthDashboard (MODULO-204/207)', () => {
  it('renders PPA deltas, STA slack histogram, DRC/LVS, Chora margins, and TLP:RED pdk_nda_airgap custody lock in ApprovalInbox', async () => {
    cards.open.mockResolvedValue({
      cards: [ndaSignoffCard],
      outcomes: { domain_iv_signoff: ['APPROVED', 'REJECTED'] },
    });
    cards.resolve.mockResolvedValue({ id: 'rcpt-hw-117', delivery: null });

    expect(isDomainIVSignoffCard(ndaSignoffCard)).toBe(true);
    const parsed = parseDomainIVSignoffPayload(ndaSignoffCard);
    expect(parsed?.localOnlyCustody).toBe(true);
    expect(parsed?.tlpCeiling).toBe('TLP:RED');

    render(
      <MemoryRouter>
        <ApprovalInbox />
      </MemoryRouter>,
    );

    const cardEl = await screen.findByTestId('domain-iv-signoff-card');
    expect(cardEl).toHaveAttribute('data-plugin-id', DOMAIN_IV_SIGNOFF_PLUGIN_ID);
    expect(within(cardEl).getByTestId('domain-iv-custody-badge')).toHaveTextContent('TLP:RED · pdk_nda_airgap');
    expect(within(cardEl).getByTestId('domain-iv-nda-lock-banner')).toBeInTheDocument();
    expect(within(cardEl).getByTestId('domain-iv-area-delta')).toHaveTextContent('-2.4%');
    expect(within(cardEl).getByTestId('domain-iv-setup-slack')).toHaveTextContent('+0.18 ns');
    expect(within(cardEl).getByTestId('domain-iv-drc-lvs')).toHaveTextContent('0 / 0');
    expect(within(cardEl).getByTestId('domain-iv-sta-histogram')).toBeInTheDocument();
    expect(within(cardEl).getByTestId('domain-iv-chora-droop')).toHaveTextContent('84.3 mV');
    expect(within(cardEl).getByTestId('domain-iv-chora-temp')).toHaveTextContent('111.6 °C');

    fireEvent.click(within(cardEl).getByRole('button', { name: 'Approve Tapeout Sign-Off' }));
    await waitFor(() => expect(cards.resolve).toHaveBeenCalledTimes(1));
    expect(cards.resolve.mock.calls[0][1]).toBe('APPROVED');
    expect(cards.resolve.mock.calls[0][2]).toContain('pdk_nda_airgap TLP:RED local-only');
  });

  it('renders SystemHealthDashboard scorecard, heavy_solver.flock contention, domain queues, and CHORAVP1 bitemporal diff', () => {
    const snapshot: SystemHealthSnapshot = {
      schema: 'aristoteles.oikos.system_health-v1',
      generated_at: '2026-12-25T20:00:00Z',
      host_profile: 'oikos_compact_16gb_noswap',
      zero_content_enforced: true,
      prefix_cache_hit_ratio: 0.92,
      tool_spill_count: 1,
      otlp_schema_violation_count: 0,
      flock_contention: {
        flock_path: '/run/oikos/locks/heavy_solver.flock',
        active_holder: 'chora-physics-sweep',
        queued_waiters: 1,
        wait_p50_ms: 42,
        wait_p99_ms: 310,
      },
      slices: [
        { slice: 'oikos-core.slice', memory_used_mib: 620, memory_max_mib: 1536, psi_some_avg10: 0.0 },
        { slice: 'oikos-solvers.slice', memory_used_mib: 4100, memory_max_mib: 5120, psi_some_avg10: 0.04 },
      ],
      domain_queues: [
        { domain: 'Domain IV: Hardware & EDA', pending_signoffs: 1, blocked_praxis_graphs: 1 },
        { domain: 'Domain VI: Modulo Life OS', pending_signoffs: 2, blocked_praxis_graphs: 0 },
      ],
    };

    const choraEdges: ChoraBitemporalEdge[] = [
      {
        edge_id: 'e-1',
        subject: 'Q4Plan',
        predicate: 'assumes',
        object: 'SwapEnabled',
        confidence: 0.9,
        valid_from: '2026-09-01T00:00:00Z',
        valid_to: '2026-11-01T00:00:00Z',
        tx_from: '2026-09-01T00:00:00Z',
        tx_to: '2026-11-01T00:00:00Z',
      },
      {
        edge_id: 'e-2',
        subject: 'OikosHost',
        predicate: 'enforces',
        object: 'NoSwap16GB',
        confidence: 0.99,
        valid_from: '2026-11-01T00:00:00Z',
        tx_from: '2026-11-01T00:00:00Z',
      },
    ];

    render(<SystemHealthDashboard snapshot={snapshot} choraEdges={choraEdges} />);

    expect(screen.getByTestId('health-prefix-cache')).toHaveTextContent('92.0%');
    expect(screen.getByTestId('health-flock-holder')).toHaveTextContent('chora-physics-sweep');
    expect(screen.getByTestId('health-flock-p99')).toHaveTextContent('310 ms');
    expect(screen.getByTestId('chora-diff-added')).toHaveTextContent('OikosHost enforces NoSwap16GB');
    expect(screen.getByTestId('chora-diff-retracted')).toHaveTextContent('Q4Plan assumes SwapEnabled');
  });
});
