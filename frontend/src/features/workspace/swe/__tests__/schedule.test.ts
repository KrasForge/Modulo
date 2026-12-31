import { describe, expect, it } from 'vitest';
import { criticalChain, criticalPath, dateAfter, expected, fever, level, smooth, variance, workMinutes, zone, type Link, type Relation, type Work } from '../schedule';

const link = (from: string, to: string, type: Relation = 'FS', lag = 0): Link => ({ from, to, type, lag });
const acts = (list: Record<string, number>) => Object.entries(list).map(([id, duration]) => ({ id, duration }));
const tuple = (network: ReturnType<typeof criticalPath>, id: string) => { const t = network.times.get(id)!; return [t.es, t.duration, t.ef, t.ls, t.lf, t.totalFloat, t.freeFloat]; };

describe('critical path (SAB-SWE-02)', () => {
  it('solves the textbook network with finish-to-start links', () => {
    // A3 → B4, C2 → D5(B), E1(C), F2(C) → G4(D,E) → H3(F,G)
    const network = criticalPath(acts({ A: 3, B: 4, C: 2, D: 5, E: 1, F: 2, G: 4, H: 3 }),
      [link('A', 'B'), link('A', 'C'), link('B', 'D'), link('C', 'E'), link('C', 'F'), link('D', 'G'), link('E', 'G'), link('F', 'H'), link('G', 'H')]);
    expect(network.finish).toBe(19);
    expect(tuple(network, 'B')).toEqual([3, 4, 7, 3, 7, 0, 0]);
    expect(tuple(network, 'C')).toEqual([3, 2, 5, 9, 11, 6, 0]);
    expect(tuple(network, 'E')).toEqual([5, 1, 6, 11, 12, 6, 6]);
    expect(tuple(network, 'F')).toEqual([5, 2, 7, 14, 16, 9, 9]);
    expect([...network.times].filter(([, t]) => t.critical).map(([id]) => id).sort()).toEqual(['A', 'B', 'D', 'G', 'H']);
  });

  it.each<[Relation, number, number[], number[]]>([
    // [ES, Dur, EF, LS, LF, total, free] of A (10) and B (6)
    ['FS', 2, [0, 10, 10, 0, 10, 0, 0], [12, 6, 18, 12, 18, 0, 0]],
    ['FS', -3, [0, 10, 10, 0, 10, 0, 0], [7, 6, 13, 7, 13, 0, 0]],
    ['SS', 3, [0, 10, 10, 0, 10, 0, 0], [3, 6, 9, 4, 10, 1, 1]],
    ['SS', 5, [0, 10, 10, 0, 10, 0, 0], [5, 6, 11, 5, 11, 0, 0]],
    ['FF', 2, [0, 10, 10, 0, 10, 0, 0], [6, 6, 12, 6, 12, 0, 0]],
    ['SF', 9, [0, 10, 10, 0, 10, 0, 0], [3, 6, 9, 4, 10, 1, 1]],
    ['SF', 14, [0, 10, 10, 0, 10, 0, 0], [8, 6, 14, 8, 14, 0, 0]],
  ])('%s with a lag of %i', (type, lag, a, b) => {
    const network = criticalPath(acts({ A: 10, B: 6 }), [link('A', 'B', type, lag)]);
    expect(tuple(network, 'B')).toEqual(b);
    if (!(type === 'SS' && lag === 5)) expect(tuple(network, 'A')).toEqual(a);
  });

  it('ends an activity whose only its start is critical by the project, not by its link', () => {
    const network = criticalPath(acts({ A: 10, B: 6 }), [link('A', 'B', 'SS', 5)]);
    expect(network.finish).toBe(11);
    expect(tuple(network, 'A')).toEqual([0, 10, 10, 0, 10, 0, 0]);
  });

  it('reports a cycle at once instead of calculating', () => {
    const network = criticalPath(acts({ A: 1, B: 1, C: 1, D: 1 }), [link('A', 'B'), link('B', 'C'), link('C', 'B'), link('C', 'D')]);
    expect(network.cyclic).toEqual(['B', 'C', 'D']);
    expect(network.times.size).toBe(0);
    expect(level([{ id: 'A', duration: 1, resource: 'human' }], [link('A', 'A')], { human: 1, agent: 1 })).toBeNull();
    const many = Array.from({ length: 2000 }, (_, i) => ({ id: String(i), duration: 1 }));
    expect(criticalPath(many, many.map((one, i) => link(one.id, String((i + 1) % 2000)))).cyclic).toHaveLength(2000);
  });

  it('works out PERT', () => {
    const estimate = { optimistic: 45, likely: 90, pessimistic: 180 };
    expect(expected(estimate)).toBe(97.5);
    expect(variance(estimate)).toBe(506.25);
  });
});

const work = (list: Record<string, [number, Work['resource']]>): Work[] => Object.entries(list).map(([id, [duration, resource]]) => ({ id, duration, resource }));

describe('resources', () => {
  const parallel = work({ A: [4, 'human'], B: [3, 'human'], C: [2, 'human'], D: [4, 'agent'], E: [4, 'agent'] });

  it('levels until nobody has two things to do', () => {
    const placed = level(parallel, [], { human: 1, agent: 2 })!;
    expect(placed.finish).toBe(9);
    const human = ['A', 'B', 'C'].map((id) => [placed.start.get(id)!, placed.start.get(id)! + parallel.find((one) => one.id === id)!.duration]).sort((a, b) => a[0] - b[0]);
    expect(human[0][1]).toBeLessThanOrEqual(human[1][0]);
    expect(human[1][1]).toBeLessThanOrEqual(human[2][0]);
    expect([placed.start.get('D'), placed.start.get('E')]).toEqual([0, 0]);
  });

  it('smooths within the float and keeps the end', () => {
    // A6 → Z2 is critical; B2 may be anywhere before Z.
    const list = work({ A: [6, 'agent'], B: [2, 'human'], C: [2, 'human'], Z: [2, 'agent'] });
    const placed = smooth(list, [link('A', 'Z'), link('B', 'Z'), link('C', 'Z')])!;
    expect(placed.finish).toBe(8);
    expect(Math.abs(placed.start.get('B')! - placed.start.get('C')!)).toBeGreaterThanOrEqual(2);
    expect(Math.max(placed.start.get('B')!, placed.start.get('C')!)).toBeLessThanOrEqual(4);
  });
});

describe('critical chain', () => {
  const estimate = (likely: number) => ({ optimistic: likely / 2, likely, pessimistic: likely * 2 });
  const chainWork = (id: string, likely: number, resource: Work['resource']) => ({ id, duration: likely, resource, estimate: estimate(likely) });

  it('follows the person who is busy as well as the links', () => {
    const plan = criticalChain([chainWork('A', 60, 'human'), chainWork('B', 60, 'human'), chainWork('C', 30, 'agent')], [link('C', 'B')], { human: 1, agent: 4 })!;
    expect(plan.length).toBe(120);
    expect(plan.chain).toEqual(['A', 'B']);
    expect(plan.feeding).toEqual([{ after: 'C', before: 'B', size: expect.any(Number) }]);
    // Mean above the most likely value: 2 × 5; standard deviation of both together: √(2 × 15²)
    expect(plan.projectBuffer).toBeCloseTo(10 + 1.2816 * Math.sqrt(450), 6);
  });

  it('shows how much of the buffer is used', () => {
    const plan = { chain: [{ id: 'A', duration: 100 }, { id: 'B', duration: 100 }], projectBuffer: 50 };
    const points = fever(plan, new Map([['A', 120]]), (at) => at, 160);
    expect(points).toEqual([{ at: 120, done: 0.5, consumed: 0.4 }, { at: 160, done: 0.5, consumed: 1.2 }]);
    expect(points.map(zone)).toEqual(['green', 'red']);
    expect(fever(plan, new Map([['A', 120], ['B', 225]]), (at) => at, 900).at(-1)).toEqual({ at: 900, done: 1, consumed: 0.5 });
  });
});

describe('calendar', () => {
  it('skips weekends', () => {
    // 1 January 2027 is a Friday.
    expect(dateAfter('2027-01-01', 360, 360).getDate()).toBe(1);
    expect(dateAfter('2027-01-01', 361, 360).getDate()).toBe(4);
    expect(dateAfter('2027-01-02', 0, 360).getDate()).toBe(4);
    expect(workMinutes('2027-01-01', new Date(2027, 0, 4, 13).getTime(), 360)).toBe(540);
  });
});
