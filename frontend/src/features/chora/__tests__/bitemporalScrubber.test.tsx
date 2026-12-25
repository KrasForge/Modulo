import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  collectBitemporalMilestones,
  filterBitemporalKg,
  isAssertionVisibleAt,
  type BitemporalKgData,
} from '../bitemporalKg';
import { ChoraCanvas } from '../ChoraCanvas';

const SAMPLE_KG: BitemporalKgData = {
  kbId: 'mev_hooks_2026',
  entities: [
    { id: 'e_pool', name: 'PoolManager', kind: 'software_pkg', kbId: 'mev_hooks_2026', cluster: 0, x: 0, y: 0 },
    { id: 'e_eip1153', name: 'EIP-1153', kind: 'concept', kbId: 'mev_hooks_2026', cluster: 0, x: 20, y: 10 },
    { id: 'e_reentrancy', name: 'Delta Reentrancy', kind: 'concept', kbId: 'mev_hooks_2026', cluster: 1, x: -20, y: 15 },
    { id: 'e_legacy_v3', name: 'v3 Factory', kind: 'software_pkg', kbId: 'mev_hooks_2026', cluster: 2, x: 30, y: -15 },
  ],
  assertions: [
    // Valid 2024-01..2025-06, recorded 2024-02, superseded 2025-07 (historical belief)
    {
      assertionId: 'asrt_legacy',
      subjectId: 'e_pool',
      predicate: 'replaces',
      objectId: 'e_legacy_v3',
      stance: 'SUPPORTS',
      derivationKind: 'EXTRACTED',
      originClusterId: 'orig_1',
      validFrom: '2024-01-01T00:00:00Z',
      validTo: '2025-06-01T00:00:00Z',
      recordedAt: '2024-02-01T00:00:00Z',
      supersededAt: '2025-07-01T00:00:00Z',
    },
    // Active SUPPORTS assertion for PoolManager -> EIP-1153
    {
      assertionId: 'asrt_eip_supports',
      subjectId: 'e_pool',
      predicate: 'implements',
      objectId: 'e_eip1153',
      stance: 'SUPPORTS',
      derivationKind: 'EXTRACTED',
      originClusterId: 'orig_2',
      validFrom: '2025-01-01T00:00:00Z',
      validTo: null,
      recordedAt: '2025-03-01T00:00:00Z',
      supersededAt: null,
    },
    // Conflicting REFUTES assertion on same (PoolManager, implements, EIP-1153) recorded later (2026-01)
    {
      assertionId: 'asrt_eip_refutes',
      subjectId: 'e_pool',
      predicate: 'implements',
      objectId: 'e_eip1153',
      stance: 'REFUTES',
      derivationKind: 'EXTRACTED',
      originClusterId: 'orig_3',
      validFrom: '2025-01-01T00:00:00Z',
      validTo: null,
      recordedAt: '2026-01-01T00:00:00Z',
      supersededAt: null,
    },
    // Logos-inferred risk assertion active from 2026-01 onward
    {
      assertionId: 'asrt_logos_risk',
      subjectId: 'e_pool',
      predicate: 'exposes_risk',
      objectId: 'e_reentrancy',
      stance: 'SUPPORTS',
      derivationKind: 'LOGOS_INFERRED',
      originClusterId: 'orig_logos',
      validFrom: '2026-01-01T00:00:00Z',
      validTo: null,
      recordedAt: '2026-06-01T00:00:00Z',
      supersededAt: null,
      logosReceiptId: 'lg_88a1f',
    },
  ],
};

describe('Bitemporal KG filtering & <ChoraCanvas /> scrubbing (ADR-009 / MODULO-214)', () => {
  it('deterministically filters assertions by valid_at (world time) and as_of (recorded/superseded time)', () => {
    const early = filterBitemporalKg(SAMPLE_KG, '2024-06-01T00:00:00Z', '2024-06-01T00:00:00Z');
    expect(early.visibleAssertions.map((e) => e.assertion.assertionId)).toEqual(['asrt_legacy']);
    expect(early.visibleEntities.map((e) => e.id)).toEqual(['e_pool', 'e_legacy_v3']);
    expect(early.refutesEdges).toHaveLength(0);
    expect(early.contradictedEdges).toHaveLength(0);

    // Mid-2025 as_of 2025-04: both legacy and eip_supports are visible, no contradiction yet.
    const mid = filterBitemporalKg(SAMPLE_KG, '2025-04-01T00:00:00Z', '2025-04-01T00:00:00Z');
    expect(mid.visibleAssertions.map((e) => e.assertion.assertionId)).toEqual(['asrt_legacy', 'asrt_eip_supports']);
    expect(mid.contradictedEdges).toHaveLength(0);

    // After supersededAt (2025-07-01), asrt_legacy disappears from transaction time even at valid_at=2025-04.
    expect(isAssertionVisibleAt(SAMPLE_KG.assertions[0], '2025-04-01T00:00:00Z', '2025-07-01T00:00:00Z')).toBe(false);

    // Late 2026: REFUTES arrives -> SUPPORTS+REFUTES pair becomes CONTRADICTED, and LOGOS_INFERRED is visible.
    const late = filterBitemporalKg(SAMPLE_KG, '2026-06-01T00:00:00Z', '2026-06-01T00:00:00Z');
    expect(late.visibleAssertions.map((e) => e.assertion.assertionId)).toEqual([
      'asrt_eip_supports',
      'asrt_eip_refutes',
      'asrt_logos_risk',
    ]);
    expect(late.refutesEdges.map((e) => e.assertion.assertionId)).toEqual(['asrt_eip_refutes']);
    expect(late.contradictedEdges.map((e) => e.assertion.assertionId)).toEqual([
      'asrt_eip_supports',
      'asrt_eip_refutes',
    ]);
    expect(late.logosInferredEdges.map((e) => e.assertion.assertionId)).toEqual(['asrt_logos_risk']);
    expect(late.graph.edges?.length).toBe(6);
  });

  it('renders bitemporal valid_at & as_of scrubbers inside <ChoraCanvas /> and updates highlights interactively', () => {
    const onBitemporalChange = vi.fn();
    const milestones = collectBitemporalMilestones(SAMPLE_KG);
    expect(milestones.validMilestones[0]).toBe('2024-01-01T00:00:00Z');
    expect(milestones.asOfMilestones[milestones.asOfMilestones.length - 1]).toBe('2026-06-01T00:00:00Z');

    render(
      <ChoraCanvas
        label="MEV Hooks Bitemporal KG"
        source={{ kind: 'bitemporal-kg', data: SAMPLE_KG }}
        onBitemporalChange={onBitemporalChange}
      />,
    );

    // Default starts at latest milestone (2026-06-01): 3 assertions (1 REFUTES, 2 CONTRADICTED, 1 LOGOS_INFERRED).
    expect(screen.getByTestId('bitemporal-counts')).toHaveTextContent('3 entities · 3 assertions');
    expect(screen.getByTestId('highlight-refutes-badge')).toHaveTextContent('REFUTES (1)');
    expect(screen.getByTestId('highlight-contradicted-badge')).toHaveTextContent('CONTRADICTED (2)');
    expect(screen.getByTestId('highlight-logos-badge')).toHaveTextContent('LOGOS_INFERRED (1)');
    expect(screen.getByTestId('bitemporal-edge-asrt_logos_risk')).toHaveTextContent('lg_88a1f');
    expect(screen.getByTestId('bitemporal-edge-asrt_eip_refutes')).toHaveAttribute('data-highlight', 'contradicted');

    // Filter to LOGOS_INFERRED only.
    fireEvent.click(screen.getByTestId('highlight-logos-badge'));
    expect(screen.getByTestId('bitemporal-edge-asrt_logos_risk')).toBeTruthy();
    expect(screen.queryByTestId('bitemporal-edge-asrt_eip_refutes')).toBeNull();
    fireEvent.click(screen.getByTestId('highlight-logos-badge')); // toggle back to All

    // Scrub as_of back to earliest transaction milestone (2024-02-01) and valid_at to 2024-01-01.
    fireEvent.change(screen.getByLabelText('valid_at world time'), { target: { value: '0' } });
    fireEvent.change(screen.getByLabelText('as_of recorded time'), { target: { value: '0' } });

    expect(onBitemporalChange).toHaveBeenCalled();
    expect(screen.getByTestId('bitemporal-counts')).toHaveTextContent('2 entities · 1 assertions');
    expect(screen.getByTestId('bitemporal-edge-asrt_legacy')).toBeTruthy();
    expect(screen.getByTestId('highlight-refutes-badge')).toHaveTextContent('REFUTES (0)');
    expect(screen.getByTestId('highlight-logos-badge')).toHaveTextContent('LOGOS_INFERRED (0)');
  });
});
