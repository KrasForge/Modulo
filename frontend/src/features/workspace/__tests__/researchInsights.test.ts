import { describe, expect, it } from 'vitest';
import type { LifeRecord } from '../lifeStore';
import { bundleFor } from '../researchBundle';
import { claimFlashcards, criteriaProgress, dueCards, evidenceAlerts, parseCriteria } from '../researchInsights';

const rec = (id: string, status: string, values: Record<string, string> = {}, extra: Partial<LifeRecord> = {}): LifeRecord =>
  ({ id, title: id, status, category: 'Claim', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values, ...extra });

describe('research insights', () => {
  it('tracks the definition of done', () => {
    const state = parseCriteria(JSON.stringify({ 'Find methods': { met: true, evidence: ['c1'] }, junk: 'x' }));
    expect(criteriaProgress(['Find methods', 'List risks'], state)).toEqual({ met: 1, total: 2, ratio: 0.5 });
    expect(parseCriteria('not json')).toEqual({});
  });

  it('raises evidence alerts on settled claims only', () => {
    const sources = [rec('s1', 'Cited', { integrity: 'Retracted' }), rec('s2', 'Cited', { linkStatus: 'dead' })];
    const claims = [
      rec('c1', 'Supported', { researchProjectId: 't', sourceIds: 's1' }),
      rec('c2', 'Accepted', { researchProjectId: 't' }),
      rec('c3', 'Supported', { researchProjectId: 't', sourceIds: 's2' }),
      rec('c4', 'Contested', { researchProjectId: 't', relatedClaimIds: 'c3', relation: 'Contradicts' }),
      rec('c5', 'Draft', { researchProjectId: 't' }),
    ];
    expect(evidenceAlerts('t', claims, sources).map((alert) => `${alert.claim.id}:${alert.kind}`))
      .toEqual(['c1:source-integrity', 'c2:unsupported', 'c3:source-offline', 'c3:contradicted']);
  });

  it('makes one card per known or uncertain claim and finds due cards', () => {
    const claims = [rec('Heat rises in cities', 'Supported', { researchProjectId: 't', confidence: 'High' }), rec('Trees cool by 2 °C', 'Contested', { researchProjectId: 't' }), rec('Open', 'Draft', { researchProjectId: 't' })];
    const bundle = bundleFor('t', claims, [], []);
    const cards = claimFlashcards('Urban heat', bundle, [], []);
    expect(cards.map((card) => [card.values.source, card.values.deck])).toEqual([['claim:Heat rises in cities', 'Urban heat'], ['claim:Trees cool by 2 °C', 'Urban heat']]);
    expect(cards[0].values.back).toContain('Settled: Supported, High confidence.');
    expect(claimFlashcards('Urban heat', bundle, [], cards)).toEqual([]);
    expect(dueCards([rec('a', 'New'), rec('b', 'Review', {}, { date: '2026-01-01' }), rec('c', 'Review', {}, { date: '2999-01-01' }), rec('d', 'Suspended')], '2026-11-22').map((card) => card.id)).toEqual(['a', 'b']);
  });
});
