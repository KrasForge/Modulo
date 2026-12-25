import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApprovalInbox } from '../ApprovalInbox';
import { BasanosFindingTriageCard } from '../BasanosFindingTriageCard';
import {
  BASANOS_FINDING_TRIAGE_PLUGIN_ID,
  isBasanosLeadsCheckpointCard,
  isTlpDisclosureBlocked,
  parseBasanosLeadsPayload,
} from '../basanosTriage';
import * as api from '../approvalService';

const { praxis } = vi.hoisted(() => ({ praxis: { pendingApprovals: vi.fn(), decide: vi.fn() } }));
vi.mock('../../praxis/praxisApi', async () => ({ ...(await vi.importActual('../../praxis/praxisApi')), praxisApi: praxis }));

const { local } = vi.hoisted(() => ({ local: { open: vi.fn(), resolve: vi.fn() } }));
vi.mock('../localReviews', () => ({ localReviews: local }));

const { cards } = vi.hoisted(() => ({ cards: { open: vi.fn(), resolve: vi.fn() } }));
vi.mock('../inboxCards', async () => ({ ...(await vi.importActual('../inboxCards')), inboxCards: cards }));
import { InboxCardError, type InboxCard } from '../inboxCards';

vi.mock('../approvalService', async () => ({
  ...(await vi.importActual('../approvalService')),
  listApprovals: vi.fn(),
  getApproval: vi.fn(),
  decideApproval: vi.fn(),
}));

const LEADS_SHA = '1'.repeat(64);
const FINDING_SHA = '2'.repeat(64);

const leadsCheckpointCard: InboxCard = {
  id: 'card-leads-1',
  source: 'audit-core',
  externalId: 'modulo-dogfood:p4-leads-only',
  kind: 'security_finding_triage',
  title: '[p4 --leads-only] Prioritize clustered exploit candidates (modulo-dogfood)',
  summary: '2 clustered leads awaiting human prioritization before p5/p6 compute burn.',
  artifactRef: 'p4_manual_review/exploit-candidates.json',
  artifactSha256: LEADS_SHA,
  payload: {
    schema: 'basanos.leads-checkpoint/v1',
    engagement: 'modulo-dogfood',
    phase: 'p4_manual_review',
    mode: 'leads_only',
    checkpoint: 'p4_leads_only',
    leadsOnly: true,
    tlp: 'TLP:AMBER',
    substrates: ['app_service', 'systems_native'],
    estimatedCompute: { p5Minutes: 35, p6Minutes: 80 },
    actions: ['APPROVED', 'WAIVED', 'REJECTED'],
    clusters: [
      {
        id: 'CL-01',
        title: 'Missing tenant RLS predicate on batch export',
        substrate: 'app_service',
        severityHint: 'high',
        laneConvergence: 3,
        candidates: [{ id: 'EC-101', file: 'backend/ExportRepo.java', line: 84, symbol: 'listAll' }],
      },
      {
        id: 'CL-02',
        title: 'Low-impact log formatting mismatch',
        substrate: 'systems_native',
        severityHint: 'low',
        laneConvergence: 1,
        candidates: [{ id: 'EC-102', file: 'src/log.rs', line: 42, symbol: 'fmt_line' }],
      },
    ],
  },
  revision: 1,
  state: 'OPEN',
  createdAt: '2026-12-25T10:00:00Z',
  updatedAt: '2026-12-25T10:00:00Z',
};

const p7RedFindingCard: InboxCard = {
  id: 'card-finding-7',
  source: 'audit-core',
  externalId: 'vault-v2:F-7',
  kind: 'security_finding_triage',
  title: 'critical: Cross-chain replay nonce omission (vault-v2)',
  summary: 'Replayable bridge payload across L2 rollups',
  artifactRef: 'p7_severity_triage/triaged-findings.json#F-7',
  artifactSha256: FINDING_SHA,
  payload: {
    schema: 'audit-core.inbox-card/v1',
    engagement: 'vault-v2',
    findingId: 'F-7',
    severity: 'critical',
    cvss4: '9.4',
    substrate: 'evm_protocol',
    tlp: 'TLP:RED',
    openPoints: ['Confirm CVSS 4.0 blast-radius score'],
    actions: ['APPROVED', 'REJECTED', 'WAIVED'],
  },
  revision: 2,
  state: 'OPEN',
  createdAt: '2026-12-25T11:00:00Z',
  updatedAt: '2026-12-25T11:00:00Z',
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

describe('ADR-0015 inbox.basanos_finding_triage (BASANOS-235, BASANOS-249, BASANOS-250)', () => {
  it('renders p4 --leads-only clustered exploit-candidates card in ApprovalInbox and submits prioritized/deferred leads', async () => {
    cards.open.mockResolvedValue({
      cards: [leadsCheckpointCard],
      outcomes: { security_finding_triage: ['APPROVED', 'REJECTED', 'MERGED', 'WAIVED'] },
    });
    cards.resolve.mockResolvedValue({ id: 'rcpt-1', delivery: null });

    expect(isBasanosLeadsCheckpointCard(leadsCheckpointCard)).toBe(true);
    expect(parseBasanosLeadsPayload(leadsCheckpointCard)?.clusters).toHaveLength(2);

    render(
      <MemoryRouter>
        <ApprovalInbox />
      </MemoryRouter>,
    );

    const cardEl = await screen.findByTestId('basanos-leads-triage-card');
    expect(cardEl).toHaveAttribute('data-plugin-id', BASANOS_FINDING_TRIAGE_PLUGIN_ID);
    expect(cardEl).toHaveTextContent('p4 --leads-only · Exploit Candidates');
    expect(cardEl).toHaveTextContent('1 prioritized for p5/p6 · 1 deferred');
    expect(cardEl).toHaveTextContent('backend/ExportRepo.java:84');
    expect(cardEl).toHaveTextContent(LEADS_SHA);

    // Toggle CL-02 to Prioritize as well, then defer CL-01 to verify interactive selection
    const cl02 = within(cardEl).getByTestId('basanos-lead-cluster-CL-02');
    fireEvent.click(within(cl02).getByRole('button', { name: 'Prioritize' }));
    expect(cardEl).toHaveTextContent('2 prioritized for p5/p6 · 0 deferred');

    const cl01 = within(cardEl).getByTestId('basanos-lead-cluster-CL-01');
    fireEvent.click(within(cl01).getByRole('button', { name: 'Defer' }));
    expect(cardEl).toHaveTextContent('1 prioritized for p5/p6 · 1 deferred');

    // Submit signed prioritization decision
    const submitBtn = within(cardEl).getByRole('button', { name: 'Prioritize & Resume p5/p6' });
    expect(submitBtn).toBeDisabled();
    fireEvent.change(within(cardEl).getByLabelText(/Reason \(required/), {
      target: { value: 'Run p5/p6 on CL-02 first' },
    });
    fireEvent.click(submitBtn);

    await waitFor(() =>
      expect(cards.resolve).toHaveBeenCalledWith(
        leadsCheckpointCard,
        'APPROVED',
        'Run p5/p6 on CL-02 first',
        { prioritizedLeadIds: ['CL-02'], deferredLeadIds: ['CL-01'] },
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('decision signed (approved)');
  });

  it('announces 409 ArtifactDrift and reloads inbox without recording a decision', async () => {
    cards.open.mockResolvedValue({
      cards: [p7RedFindingCard],
      outcomes: { security_finding_triage: ['APPROVED', 'REJECTED', 'MERGED', 'WAIVED'] },
    });
    cards.resolve.mockRejectedValue(new InboxCardError(409, 'ArtifactDrift'));

    render(
      <MemoryRouter>
        <ApprovalInbox />
      </MemoryRouter>,
    );

    const cardEl = await screen.findByTestId('basanos-finding-triage-card');
    expect(within(cardEl).getByTestId('basanos-tlp-badge')).toHaveTextContent('TLP:RED');
    expect(within(cardEl).getByTestId('basanos-tlp-red-warning')).toHaveTextContent(
      'blocked from TLP:GREEN, TLP:CLEAR',
    );
    expect(cardEl).toHaveTextContent('CVSS 4.0 9.4');
    expect(within(cardEl).queryByRole('button', { name: 'Merge' })).toBeNull();

    fireEvent.change(within(cardEl).getByLabelText(/Reason \(required/), {
      target: { value: 'Confirmed critical replay bug' },
    });
    fireEvent.click(within(cardEl).getByRole('button', { name: 'Approve' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was decided');
    await waitFor(() => expect(cards.open).toHaveBeenCalledTimes(2));
  });

  it('enforces BASANOS-250 TLP ceiling parity blocking TLP:RED from TLP:GREEN and TLP:CLEAR feeds', () => {
    expect(isTlpDisclosureBlocked('TLP:RED', 'TLP:GREEN')).toBe(true);
    expect(isTlpDisclosureBlocked('TLP:RED', 'TLP:CLEAR')).toBe(true);
    expect(isTlpDisclosureBlocked('red', 'amber')).toBe(true);
    expect(isTlpDisclosureBlocked('red', 'red')).toBe(true);
    expect(isTlpDisclosureBlocked('TLP:AMBER', 'TLP:GREEN')).toBe(true);
    expect(isTlpDisclosureBlocked('TLP:GREEN', 'TLP:CLEAR')).toBe(true);
    expect(isTlpDisclosureBlocked('', 'TLP:GREEN')).toBe(true);
    expect(isTlpDisclosureBlocked('TLP:GREEN', 'TLP:GREEN')).toBe(false);
    expect(isTlpDisclosureBlocked('TLP:CLEAR', 'TLP:GREEN')).toBe(false);
    expect(isTlpDisclosureBlocked('TLP:WHITE', 'TLP:CLEAR')).toBe(false);
  });

  it('supports standalone rendering of Defer Checkpoint action', async () => {
    const onDecided = vi.fn();
    cards.resolve.mockResolvedValue({ id: 'rcpt-2', delivery: null });

    render(
      <ul>
        <BasanosFindingTriageCard
          card={leadsCheckpointCard}
          outcomes={['APPROVED', 'WAIVED', 'REJECTED']}
          onDecided={onDecided}
        />
      </ul>,
    );

    fireEvent.change(screen.getByLabelText(/Reason \(required/), {
      target: { value: 'Hold compute until client confirms scope' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Defer Checkpoint' }));

    await waitFor(() =>
      expect(cards.resolve).toHaveBeenCalledWith(
        leadsCheckpointCard,
        'WAIVED',
        'Hold compute until client confirms scope',
        { prioritizedLeadIds: ['CL-01'], deferredLeadIds: ['CL-02'] },
      ),
    );
    expect(onDecided).toHaveBeenCalledWith(expect.stringContaining('decision signed (waived)'));
  });
});
