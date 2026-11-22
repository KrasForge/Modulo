import { describe, expect, it } from 'vitest';
import { claimSources, outlineMarkdown } from '../evidenceOutline';
import type { LifeRecord } from '../lifeStore';

const rec = (id: string, title: string, values: Record<string, string>, status = 'Supported'): LifeRecord =>
  ({ id, title, status, category: 'Claim', values, recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [] });

describe('outline from evidence', () => {
  const sources = [rec('s1', 'Spacing effect review', { citationKey: 'cepeda2006', authors: 'Cepeda\nPashler', year: '2006', doi: '10.1037/x' }), rec('s2', 'A web post', { url: 'https://example.org' })];
  it('resolves claim sources by id, citation key or title', () => {
    expect(claimSources(rec('c', 'C', { sourceIds: 'CEPEDA2006, a web post' }), sources).map((s) => s.id)).toEqual(['s1', 's2']);
  });
  it('writes sections per claim, quotes with citations and a reference list', () => {
    const outline = outlineMarkdown(rec('m', 'The Pattern Engine', { premise: 'How attention shapes learning.' }),
      [rec('c1', 'Spacing beats massing', { confidence: 'High', scope: 'Long-term retention.', sourceIds: 'cepeda2006' })],
      [rec('a1', 'Quote', { excerpt: 'Distributed practice wins.', workTitle: 'Review', locator: 'p. 3', citationId: 's1', interpretation: 'Use spaced review.' })],
      sources);
    expect(outline.title).toBe('Outline: The Pattern Engine');
    expect(outline.content).toContain('## Spacing beats massing\n*Supported · High confidence*\n\nLong-term retention.\n\nEvidence: [@cepeda2006]');
    expect(outline.content).toContain('> Distributed practice wins.\n> — Review, p. 3 [@cepeda2006]');
    expect(outline.content).toContain('## References\n\n- Cepeda, Pashler (2006) Spacing effect review. https://doi.org/10.1037/x');
  });
});
