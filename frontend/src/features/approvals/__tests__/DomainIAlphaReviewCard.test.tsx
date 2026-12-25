import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { ApprovalInbox } from '../ApprovalInbox';
import { DomainIAlphaReviewCard } from '../DomainIAlphaReviewCard';
import {
  DOMAIN_I_ALPHA_REVIEW_PLUGIN_ID,
  isDomainIAlphaReviewCard,
  parseDomainIAlphaReviewPayload,
} from '../domainIAlphaReview';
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

const ALPHA_SPEC_SHA = 'a'.repeat(64);
const CHORA_WITNESS_SHA = 'b'.repeat(64);
const LOGOS_SAFETY_SHA = 'c'.repeat(64);

const alphaReviewCard: InboxCard = {
  id: 'card-mev-112',
  source: 'praxis',
  externalId: 'alpha-base-lt03-20261225-01',
  kind: 'domain_i_alpha_review',
  title: 'Domain I Alpha Promotion: LT-03 · alpha-base-lt03-20261225-01',
  summary: 'Net EV 1.8420 WETH · Revert 1.10% · P75 bribe haircut (VIABLE_ALPHA).',
  artifactRef: 'mev/alpha-base-lt03-20261225-01/mev.alpha_spec-v1.json',
  artifactSha256: ALPHA_SPEC_SHA,
  payload: {
    schema: 'aristoteles.mev.alpha_review/v1',
    promotionSink: 'modulo://inbox/domain_i_alpha_review',
    specId: 'alpha-base-lt03-20261225-01',
    sourceTargetId: 'base:0x7f4c8b1029d02a14c891e4f0a83e2b1d45c091a2:0x3ccfd60b',
    chainId: 8453,
    archetype: 'LT-03',
    alphaSpecSha256: ALPHA_SPEC_SHA,
    choraWitnessRef: `sha256:${CHORA_WITNESS_SHA}`,
    logosSafetyReceipt: `sha256:${LOGOS_SAFETY_SHA}`,
    simScorecard: {
      netEv: 1.842,
      revertRate: 0.011,
      bribeHaircutQuantile: 0.75,
      bribeHaircutVerdict: 'VIABLE_ALPHA',
      numeraire: 'WETH',
      lookbackBlocks: 100000,
      opportunitiesSimulated: 412,
      slipModes: {
        exact_backrun: 2.41,
        plus_1_tx: 1.842,
        plus_1_block: 0.965,
      },
    },
    forkDelta: {
      forkBase: 'morpho-blue-liquidation-v1.1',
      forkDeltaRatio: 0.14,
      modifiedFunctions: ['_computeDecayPrice', 'settleEpochAuction'],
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

describe('Domain I v3.0 inbox.domain_i_alpha_review (MEV-112)', () => {
  it('renders sim_scorecard, fork-delta, and formal receipt digests in ApprovalInbox with one-click Approve Air-Gap Export', async () => {
    cards.open.mockResolvedValue({
      cards: [alphaReviewCard],
      outcomes: { domain_i_alpha_review: ['APPROVED', 'REJECTED'] },
    });
    cards.resolve.mockResolvedValue({ id: 'rcpt-airgap-1', delivery: null });

    expect(isDomainIAlphaReviewCard(alphaReviewCard)).toBe(true);
    const parsed = parseDomainIAlphaReviewPayload(alphaReviewCard);
    expect(parsed?.simScorecard.slipModes.plus1Tx).toBe(1.842);
    expect(parsed?.forkDelta.modifiedFunctions).toEqual(['_computeDecayPrice', 'settleEpochAuction']);

    render(
      <MemoryRouter>
        <ApprovalInbox />
      </MemoryRouter>,
    );

    const cardEl = await screen.findByTestId('domain-i-alpha-review-card');
    expect(cardEl).toHaveAttribute('data-plugin-id', DOMAIN_I_ALPHA_REVIEW_PLUGIN_ID);
    expect(within(cardEl).getByTestId('domain-i-archetype-badge')).toHaveTextContent('LT-03');
    expect(within(cardEl).getByTestId('domain-i-revert-rate')).toHaveTextContent('1.10%');
    expect(within(cardEl).getByTestId('domain-i-ev-exact')).toHaveTextContent('+2.4100 WETH');
    expect(within(cardEl).getByTestId('domain-i-ev-plus1tx')).toHaveTextContent('+1.8420 WETH');
    expect(within(cardEl).getByTestId('domain-i-ev-plus1block')).toHaveTextContent('+0.9650 WETH');
    expect(within(cardEl).getByTestId('domain-i-bribe-verdict')).toHaveTextContent('P75 Bribe Haircut: VIABLE_ALPHA');

    expect(within(cardEl).getByTestId('domain-i-fork-base')).toHaveTextContent('morpho-blue-liquidation-v1.1');
    expect(within(cardEl).getByTestId('domain-i-fork-ratio')).toHaveTextContent('14.0%');
    expect(within(cardEl).getByTestId('domain-i-modified-fn-_computeDecayPrice')).toHaveTextContent('_computeDecayPrice');
    expect(within(cardEl).getByTestId('domain-i-modified-fn-settleEpochAuction')).toHaveTextContent('settleEpochAuction');

    expect(within(cardEl).getByTestId('domain-i-alpha-spec-digest')).toHaveAttribute('title', ALPHA_SPEC_SHA);
    expect(within(cardEl).getByTestId('domain-i-chora-witness-ref')).toHaveAttribute('title', `sha256:${CHORA_WITNESS_SHA}`);
    expect(within(cardEl).getByTestId('domain-i-logos-safety-receipt')).toHaveAttribute('title', `sha256:${LOGOS_SAFETY_SHA}`);
    expect(within(cardEl).getByTestId('domain-i-artifact-sha256')).toHaveTextContent(ALPHA_SPEC_SHA);

    // One-click Approve Air-Gap Export works immediately without typing a note
    const approveBtn = within(cardEl).getByRole('button', { name: 'Approve Air-Gap Export' });
    expect(approveBtn).toBeEnabled();
    fireEvent.click(approveBtn);

    await waitFor(() =>
      expect(cards.resolve).toHaveBeenCalledWith(
        alphaReviewCard,
        'APPROVED',
        expect.stringContaining('alpha-base-lt03-20261225-01'),
      ),
    );
    expect(await screen.findByRole('status')).toHaveTextContent('air-gap export receipt signed (approved, receipt rcpt-airgap-1)');
  });

  it('supports Reject with custom reviewer rationale', async () => {
    const onDecided = vi.fn();
    cards.resolve.mockResolvedValue({ id: 'rcpt-reject-1', delivery: null });

    render(
      <ul>
        <DomainIAlphaReviewCard
          card={alphaReviewCard}
          outcomes={['APPROVED', 'REJECTED']}
          onDecided={onDecided}
        />
      </ul>,
    );

    fireEvent.change(screen.getByLabelText(/Review note/), {
      target: { value: 'Skip: pool TVL dropped below floor' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Reject' }));

    await waitFor(() =>
      expect(cards.resolve).toHaveBeenCalledWith(
        alphaReviewCard,
        'REJECTED',
        'Skip: pool TVL dropped below floor',
      ),
    );
    expect(onDecided).toHaveBeenCalledWith(expect.stringContaining('decision signed (rejected'));
  });

  it('announces 409 ArtifactDrift and reloads ApprovalInbox when artifact_sha256 drifted', async () => {
    cards.open.mockResolvedValue({
      cards: [alphaReviewCard],
      outcomes: { domain_i_alpha_review: ['APPROVED', 'REJECTED'] },
    });
    cards.resolve.mockRejectedValue(new InboxCardError(409, 'ArtifactDrift'));

    render(
      <MemoryRouter>
        <ApprovalInbox />
      </MemoryRouter>,
    );

    const cardEl = await screen.findByTestId('domain-i-alpha-review-card');
    fireEvent.click(within(cardEl).getByRole('button', { name: 'Approve Air-Gap Export' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('nothing was decided');
    await waitFor(() => expect(cards.open).toHaveBeenCalledTimes(2));
  });

  it('parses snake_case aristoteles.mev.alpha_review/v1 payloads identically', () => {
    const snakeCard: InboxCard = {
      ...alphaReviewCard,
      payload: {
        schema: 'aristoteles.mev.alpha_review/v1',
        spec_id: 'alpha-eth-lt01-09',
        alpha_spec_sha256: `sha256:${ALPHA_SPEC_SHA}`,
        chora_witness_ref: `sha256:${CHORA_WITNESS_SHA}`,
        logos_safety_receipt: `sha256:${LOGOS_SAFETY_SHA}`,
        sim_scorecard: {
          net_ev: 0.72,
          revert_rate: 0.008,
          bribe_haircut_quantile: 0.75,
          slip_modes: {
            exact_backrun: 1.05,
            plus_1_tx: 0.72,
            plus_1_block: 0.31,
          },
        },
        fork_delta: {
          fork_base: 'uniswap-v4-hook',
          fork_delta_ratio: 0.09,
          modified_functions: ['beforeSwap'],
        },
      },
    };

    const parsed = parseDomainIAlphaReviewPayload(snakeCard);
    expect(parsed).not.toBeNull();
    expect(parsed?.specId).toBe('alpha-eth-lt01-09');
    expect(parsed?.alphaSpecSha256).toBe(ALPHA_SPEC_SHA);
    expect(parsed?.simScorecard.bribeHaircutVerdict).toBe('VIABLE_ALPHA');
    expect(parsed?.forkDelta.forkBase).toBe('uniswap-v4-hook');
    expect(parsed?.forkDelta.modifiedFunctions).toEqual(['beforeSwap']);
  });
});
