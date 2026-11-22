import { describe, expect, it } from 'vitest';
import { deadEnds, edgeTraffic, stageNumbers, stuckHandoffs } from '../flowInsights';
import { newHandoff } from '../knowledgeFlow';
import type { LifeRecord } from '../lifeStore';

const now = new Date('2026-11-22T12:00:00Z');
const at = (iso: string) => new Date(iso);
const rec = (id: string, status: string, values: Record<string, string>, log: { id: string; date: string; title: string }[] = []): LifeRecord =>
  ({ id, title: id, status, category: 'x', values, recurrence: 'Once', favorite: false, tags: [], checklist: [], log });

describe('flow insights', () => {
  const fresh = newHandoff({ from: 'Awareness', to: 'Exploration', kind: 'story', title: 'a', origin: 't' }, at('2026-11-20T00:00:00Z'));
  const old = newHandoff({ from: 'Awareness', to: 'Deep Research', kind: 'story', title: 'b', origin: 't' }, at('2026-10-01T00:00:00Z'));
  const taken = { ...newHandoff({ from: 'Deep Research', to: 'Decision Support', kind: 'topic', title: 'c', origin: 't' }, at('2026-11-21T00:00:00Z')), status: 'taken' as const };
  it('counts waiting, active and recent movement per stage and arrow', () => {
    const numbers = stageNumbers([fresh, old, taken], now);
    expect(numbers.Exploration.waiting).toBe(1);
    expect(numbers['Deep Research'].waiting).toBe(1);
    expect(numbers['Decision Support'].active).toBe(1);
    expect(numbers.Awareness.movedOut).toBe(1);
    const traffic = edgeTraffic([fresh, old, taken], now);
    expect(traffic.get('Awareness>Exploration')).toBe(1);
    expect(traffic.get('Awareness>Deep Research')).toBe(0);
    expect(traffic.has('Awareness>Creation')).toBe(false);
  });
  it('finds stuck handoffs and dead ends', () => {
    expect(stuckHandoffs([fresh, old, taken], now).map((item) => item.title)).toEqual(['b']);
    const ends = deadEnds({
      decisions: [rec('d1', 'Pending review', { choice: 'Go' }, [{ id: 'l', date: '2026-09-01', title: 'decided' }]), rec('d2', 'Pending review', { choice: 'Go' }, [{ id: 'l', date: '2026-11-20', title: 'decided' }]), rec('d3', 'Archived', { choice: 'Go' }, [{ id: 'l', date: '2026-01-01', title: 'x' }])],
      manuscripts: [{ ...rec('m1', 'Published', {}), date: '2026-08-01' }, { ...rec('m2', 'Drafting', {}), date: '2026-01-01' }],
      handoffs: [], now,
    });
    expect(ends.map((item) => `${item.kind}:${item.title}`)).toEqual(['artifact:m1', 'decision:d1']);
    const handled = deadEnds({ decisions: [rec('d1', 'Pending review', { choice: 'Go' }, [{ id: 'l', date: '2026-09-01', title: 'x' }])], manuscripts: [], now,
      handoffs: [{ ...taken, ref: 'decision-journal:d1' }] });
    expect(handled).toEqual([]);
  });
});
