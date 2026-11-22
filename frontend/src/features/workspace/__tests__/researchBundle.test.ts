import { describe, expect, it } from 'vitest';
import { bundleFor, bundleMarkdown } from '../researchBundle';
import type { LifeRecord } from '../lifeStore';

const rec = (id: string, title: string, status: string, values: Record<string, string>): LifeRecord =>
  ({ id, title, status, category: 'Claim', values, recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [] });

describe('research bundle', () => {
  const topic = rec('t1', 'Spaced repetition', 'Active', { brief: 'It works for facts.' });
  const claims = [
    rec('c1', 'Spacing beats massing', 'Supported', { researchProjectId: 't1', confidence: 'High', sourceIds: 'cepeda2006' }),
    rec('c2', 'Works for motor skills', 'Supported', { researchProjectId: 't1', confidence: 'Low' }),
    rec('c3', 'Interleaving helps more', 'Contested', { researchProjectId: 't1' }),
    rec('c4', 'Optimal gap is 10% of retention interval', 'Draft', { researchProjectId: 't1' }),
    rec('c5', 'Other topic', 'Supported', { researchProjectId: 't2' }),
  ];
  const sources = [rec('s1', 'Cepeda 2006', 'Cited', { researchProjectId: 't1', citationKey: 'cepeda2006' })];
  it('sorts linked claims into known, uncertain and unresolved', () => {
    const bundle = bundleFor('t1', claims, sources, []);
    expect(bundle.known.map((c) => c.id)).toEqual(['c1']);
    expect(bundle.uncertain.map((c) => c.id)).toEqual(['c2', 'c3']);
    expect(bundle.unresolved.map((c) => c.id)).toEqual(['c4']);
    expect(bundle.sources.map((s) => s.id)).toEqual(['s1']);
  });
  it('writes the bundle note with brief, sections and citations', () => {
    const note = bundleMarkdown(topic, bundleFor('t1', claims, sources, []), sources);
    expect(note.title).toBe('Research bundle: Spaced repetition');
    expect(note.content).toContain('## L1 brief\n\nIt works for facts.');
    expect(note.content).toContain('## Known\n\n- Spacing beats massing (High confidence) [@cepeda2006]');
    expect(note.content).toContain('## Unresolved\n\n- Optimal gap is 10% of retention interval');
  });
});
