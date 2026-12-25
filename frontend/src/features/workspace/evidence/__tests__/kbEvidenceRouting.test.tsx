import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EvidenceCard, NoesisEvidenceCard } from '../EvidenceCard';
import { OriginCollapseDrawer } from '../OriginCollapseDrawer';
import {
  buildKbEvidenceRoute,
  evidenceApi,
  kbAssertionAddress,
  parseEvidenceFence,
  type Evidence,
} from '../evidence';

const kbEvidence: Evidence = {
  bundleSha256: 'b'.repeat(64),
  claim: 'PoolManager settles net currency deltas at the end of the unlock callback using EIP-1153 transient storage slots.',
  area: 'defi-security',
  verdict: 'SUPPORTED',
  reason: '',
  effectiveOrigins: 3,
  minIndependentOrigins: 2,
  recordedAt: '2026-12-25T08:00:00Z',
  contradictions: 0,
  missing: [],
  change: null,
  kbId: 'mev_hooks_2026',
  assertionId: 'asrt_7f3a9c2e1d',
  custodyClass: 'engagement_airgap',
  citations: [
    {
      pubId: 'pub-v4-1',
      sourceKey: 'PoolManager.sol',
      title: 'Uniswap v4 Core PoolManager',
      url: null,
      publisher: 'Uniswap Labs',
      originOrg: 'Uniswap Labs',
      revision: 1,
      recordedAt: '2026-12-25T08:00:00Z',
      stance: 'supports',
      startChar: 100,
      endChar: 215,
      before: 'In unlock(): ',
      quote: 'PoolManager settles net currency deltas at the end of the unlock callback using EIP-1153 transient storage slots.',
      after: ' Non-zero delta reverts.',
    },
  ],
};

afterEach(() => vi.restoreAllMocks());

describe('ADR-009 noesis-evidence kb_id & assertion_id routing', () => {
  it('parses kb_id and assertion_id from noesis-evidence blocks while keeping legacy fences backward-compatible', () => {
    expect(parseEvidenceFence('claim: Legacy claim.\narea: macro')).toEqual({
      claim: 'Legacy claim.',
      area: 'macro',
    });

    const parsed = parseEvidenceFence([
      'claim: PoolManager settles net currency deltas using EIP-1153.',
      'kb_id: mev_hooks_2026',
      'assertion_id: asrt_7f3a9c2e1d',
    ].join('\n'));
    expect(parsed).toEqual({
      claim: 'PoolManager settles net currency deltas using EIP-1153.',
      area: '',
      kbId: 'mev_hooks_2026',
      assertionId: 'asrt_7f3a9c2e1d',
    });
    expect(buildKbEvidenceRoute('mev_hooks_2026', 'asrt_7f3a9c2e1d')).toBe(
      'information-intake?kb=mev_hooks_2026&assertion=asrt_7f3a9c2e1d',
    );
    expect(kbAssertionAddress('mev_hooks_2026', 'asrt_7f3a9c2e1d')).toBe(
      'noesis://kb/mev_hooks_2026/assertion/asrt_7f3a9c2e1d',
    );
  });

  it('forwards kb_id and assertion_id to evidenceApi and routes clicks on the KB badge', async () => {
    const findSpy = vi.spyOn(evidenceApi, 'find').mockResolvedValue({ mayCheck: true, card: kbEvidence });
    const checkSpy = vi.spyOn(evidenceApi, 'check').mockResolvedValue(kbEvidence);
    const onOpenKb = vi.fn();

    render(
      <EvidenceCard
        source={[
          `claim: ${kbEvidence.claim}`,
          'area: defi-security',
          'kb_id: mev_hooks_2026',
          'assertion_id: asrt_7f3a9c2e1d',
        ].join('\n')}
        onOpenKb={onOpenKb}
      />,
    );

    expect(await screen.findByTestId('origin-kb-badge')).toHaveTextContent('KB: mev_hooks_2026');
    expect(screen.getByTestId('origin-assertion-badge')).toHaveTextContent('asrt_7f3a9c2e1d');
    expect(screen.getByTestId('origin-custody-badge')).toHaveTextContent('engagement_airgap');

    expect(findSpy).toHaveBeenCalledWith(kbEvidence.claim, 'defi-security', {
      kbId: 'mev_hooks_2026',
      assertionId: 'asrt_7f3a9c2e1d',
    });

    fireEvent.click(screen.getByTestId('origin-kb-badge'));
    expect(onOpenKb).toHaveBeenCalledWith('mev_hooks_2026', 'asrt_7f3a9c2e1d');

    fireEvent.click(screen.getByRole('button', { name: 'Check again' }));
    await waitFor(() => expect(checkSpy).toHaveBeenCalledWith(kbEvidence.claim, 'defi-security', {
      kbId: 'mev_hooks_2026',
      assertionId: 'asrt_7f3a9c2e1d',
    }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled());
  });

  it('renders kb_id, assertion_id, and custodyClass inside NoesisEvidenceCard and OriginCollapseDrawer', () => {
    const onOpenKb = vi.fn();
    render(<NoesisEvidenceCard evidence={kbEvidence} onOpenKb={onOpenKb} />);
    expect(screen.getByTestId('origin-kb-badge')).toHaveTextContent('KB: mev_hooks_2026');
    expect(screen.getByTestId('origin-assertion-badge')).toHaveTextContent('asrt_7f3a9c2e1d');
    expect(screen.getByTestId('origin-custody-badge')).toHaveTextContent('engagement_airgap');

    fireEvent.click(screen.getByTestId('origin-kb-badge'));
    expect(onOpenKb).toHaveBeenCalledWith('mev_hooks_2026', 'asrt_7f3a9c2e1d');

    render(<OriginCollapseDrawer evidence={kbEvidence} />);
    expect(screen.getAllByTestId('origin-custody-badge')).toHaveLength(2);
  });
});
