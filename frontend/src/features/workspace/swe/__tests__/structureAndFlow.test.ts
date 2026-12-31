import { describe, expect, it } from 'vitest';
import { cycles, daily, dora, forecast, percentile, stacks, throughput, valueStream } from '../flow';
import { changeSpec, clauseProblem, components, leafIds, matrixOrder, quadrants, tree, wsjf } from '../structure';
import type { Pull, Stage, SwePackage, Transition } from '../sweApi';
import { samplePackage } from './sample';

const one = (id: string, more: Partial<SwePackage> = {}) => samplePackage({ package_id: id, wbs_code: id, ...more });

describe('structure', () => {
  it('sums the leaves and nothing else', () => {
    const nodes = tree([one('1', { pert_likely_min: 9999, pert_pessimistic_min: 9999 }), one('1.1', { parent_id: '1', status: 'merged' }), one('1.2', { parent_id: '1' })]);
    expect(nodes).toHaveLength(1);
    expect([nodes[0].effort, nodes[0].leaves, nodes[0].merged]).toEqual([130, 2, 1]);
    expect(leafIds([one('1'), one('1.1', { parent_id: '1' }), one('1.2', { parent_id: '1' })], '1')).toEqual(['1.1', '1.2']);
  });

  it('ranks by value for each hour', () => {
    expect(wsjf(one('a', { wsjf_business_value: 8, wsjf_time_criticality: 3, wsjf_risk_reduction: 2, pert_optimistic_min: 60, pert_likely_min: 60, pert_pessimistic_min: 60 }))).toBe(13);
    const found = quadrants([one('a', { wsjf_business_value: 21 }), one('b'), one('c', { pert_pessimistic_min: 900 }), one('d', { wsjf_business_value: 20, pert_pessimistic_min: 900 })]);
    expect(Object.values(found).map((list) => list.map((item) => item.package_id))).toEqual([['a'], ['d'], ['b'], ['c']]);
  });

  it('puts a mark above the diagonal only for a cycle', () => {
    const edge = (from: number, to: number) => ({ from, to, count: 1, example: '' });
    const clean = matrixOrder(4, [edge(0, 1), edge(1, 2), edge(0, 3)]);
    expect(clean.cycles).toEqual([]);
    const at = (order: number[], n: number) => order.indexOf(n);
    for (const [from, to] of [[0, 1], [1, 2], [0, 3]]) expect(at(clean.order, from)).toBeGreaterThan(at(clean.order, to));
    expect(matrixOrder(4, [edge(0, 1), edge(1, 2), edge(2, 1), edge(3, 0)]).cycles).toEqual([[1, 2]]);
    const long = Array.from({ length: 5000 }, (_, i) => edge(i, (i + 1) % 5000));
    expect(components(5000, long)).toHaveLength(1);
  });

  it('writes the spec that the matrix can read again', () => {
    const spec = changeSpec(one('1.2', { change_capsule_id: 'swe-14', acceptance_ears_json: [{ id: 'REQ-001', text: 'WHEN a phase starts,\n the runner SHALL spawn one process.' }] }));
    expect(spec).toContain('Change: swe-14');
    expect(spec).toContain('- **REQ-001**: WHEN a phase starts, the runner SHALL spawn one process.');
    expect(clauseProblem('It works')).toMatch(/SHALL/);
    expect(clauseProblem('WHEN x the system SHALL y')).toMatch(/comma/);
    expect(clauseProblem('WHEN x, the system SHALL y')).toBeNull();
  });
});

const at = (day: number, hour = 12) => new Date(2026, 11, day, hour).toISOString();
const steps = (id: string, list: [Stage, string][]): Transition[] => list.map(([to, when], index) => ({ transition_id: index, package_id: id, from_status: null, to_status: to, override_reason: null, at: when }));
const now = Date.parse(at(10));

describe('flow', () => {
  const packages = [one('a'), one('b')];
  const transitions = [...steps('a', [['framing', at(1)], ['ready', at(2)], ['in_progress', at(3)], ['verifying', at(4)], ['arbitration', at(5)], ['merged', at(7)]]), ...steps('b', [['framing', at(4)], ['in_progress', at(6)]])];

  it('counts stages at the end of each day', () => {
    const found = daily(packages, transitions, () => 2, now);
    expect(found).toHaveLength(10);
    expect(found[3].stages).toMatchObject({ verifying: 1, framing: 1, merged: 0 });
    expect([found[2].scope, found[3].scope, found[9].done]).toEqual([2, 4, 2]);
  });

  it('measures from the start of work to the merge', () => {
    const { done, aging } = cycles(packages, transitions, now);
    expect(done.map((cycle) => cycle.hours)).toEqual([96]);
    expect(aging.map((cycle) => cycle.hours)).toEqual([96]);
    const stream = valueStream(packages, transitions, now)!;
    expect(stream.stages.map((stage) => stage.hours)).toEqual([24, 24, 24, 24, 48]);
    expect(stream.efficiency).toBeCloseTo(48 / 144);
    expect(valueStream([packages[1]], transitions, now)).toBeNull();
  });

  it('forecasts the same from the same data, and nothing from too little', () => {
    expect(forecast([1, 0, 1], 5)).toBeNull();
    expect(forecast([1, 1, 1, 1, 1], 7)).toMatchObject({ p50: 7, p85: 7, p95: 7 });
    const mixed = forecast([0, 1, 2, 0, 1, 1], 20)!;
    expect(mixed).toEqual(forecast([0, 1, 2, 0, 1, 1], 20));
    expect(mixed.p50).toBeGreaterThanOrEqual(22);
    expect(mixed.p50).toBeLessThanOrEqual(26);
    expect(mixed.p85).toBeGreaterThan(mixed.p50);
    expect(mixed.histogram.reduce((sum, bar) => sum + bar.walks, 0)).toBe(25_000);
    expect(throughput(cycles(packages, transitions, now).done, now, Date.parse(at(6)))).toEqual([0, 1, 0, 0, 0]);
    expect([percentile([], 50), percentile([1, 2, 3, 4], 50), percentile([1, 2, 3, 4], 85)]).toEqual([null, 2, 4]);
  });
});

describe('pull requests', () => {
  const pull = (number: number, more: Partial<Pull> = {}): Pull => ({ number, title: `PR ${number}`, url: '', head: `h${number}`, base: 'main', sha: '', draft: false, created_at: at(1), merged_at: null, merge_sha: null, reverts: null, ...more });

  it('takes a revert as the failure of what it reverts', () => {
    const found = dora({ complete: true, releases: [], pulls: [pull(1, { merged_at: at(2) }), pull(2, { merged_at: at(3) }), pull(3, { created_at: at(3, 13), merged_at: at(3, 18), reverts: 2 }), pull(4)] }, now);
    expect(found).toMatchObject({ merges: 3, reverts: 1, failureRate: 0.5, restoreHours: 6, leadHours: 24 });
    expect(dora({ complete: true, releases: [], pulls: [] }, now)).toMatchObject({ failureRate: null, leadHours: null, restoreHours: null });
  });

  it('finds stacks', () => {
    const list = [pull(1, { head: 'a' }), pull(2, { head: 'b', base: 'a' }), pull(3, { head: 'c', base: 'b' }), pull(4), pull(5, { merged_at: at(2) })];
    expect(stacks(list).map((stack) => stack.map((one_) => one_.number))).toEqual([[1, 2, 3], [4]]);
  });
});
