import { expected, topological, variance } from './schedule';
import type { SwePackage } from './sweApi';

/** Tree, priority and coupling of the work packages. */
export const estimate = (one: SwePackage) => ({ optimistic: one.pert_optimistic_min, likely: one.pert_likely_min, pessimistic: one.pert_pessimistic_min });

export interface Node { item: SwePackage; children: Node[]; leaves: number; merged: number; effort: number; variance: number }

/** A parent is the sum of its leaves and has no numbers of its own. */
export function tree(packages: readonly SwePackage[]): Node[] {
  const ids = new Set(packages.map((one) => one.package_id));
  const build = (item: SwePackage): Node => {
    const children = packages.filter((one) => one.parent_id === item.package_id).map(build);
    const sum = (pick: (node: Node) => number) => children.reduce((total, node) => total + pick(node), 0);
    return children.length
      ? { item, children, leaves: sum((n) => n.leaves), merged: sum((n) => n.merged), effort: sum((n) => n.effort), variance: sum((n) => n.variance) }
      : { item, children, leaves: 1, merged: item.status === 'merged' ? 1 : 0, effort: item.milestone ? 0 : expected(estimate(item)), variance: item.milestone ? 0 : variance(estimate(item)) };
  };
  return packages.filter((one) => !one.parent_id || !ids.has(one.parent_id)).map(build);
}

export function leavesOf(packages: readonly SwePackage[]): SwePackage[] {
  const parents = new Set(packages.map((one) => one.parent_id));
  return packages.filter((one) => !parents.has(one.package_id));
}

/** A link to a parent holds for each of its leaves. */
export function leafIds(packages: readonly SwePackage[], id: string): string[] {
  const children = packages.filter((one) => one.parent_id === id);
  return children.length ? children.flatMap((one) => leafIds(packages, one.package_id)) : [id];
}

export const value = (one: SwePackage) => one.wsjf_business_value + one.wsjf_time_criticality + one.wsjf_risk_reduction;
/** Value for each hour of expected work. */
export const wsjf = (one: SwePackage) => value(one) / (expected(estimate(one)) / 60);

export type Quadrant = 'Quick wins' | 'Major bets' | 'Fill-ins' | 'Defer';
const median = (values: number[]) => { const sorted = [...values].sort((a, b) => a - b); return sorted.length % 2 ? sorted[(sorted.length - 1) / 2] : (sorted[sorted.length / 2 - 1] + sorted[sorted.length / 2]) / 2; };
export function quadrants(packages: readonly SwePackage[]): Record<Quadrant, SwePackage[]> {
  const found: Record<Quadrant, SwePackage[]> = { 'Quick wins': [], 'Major bets': [], 'Fill-ins': [], Defer: [] };
  if (!packages.length) return found;
  const middle = median(packages.map(value)), effort = median(packages.map((one) => expected(estimate(one))));
  for (const one of packages) {
    const worthy = value(one) >= middle, small = expected(estimate(one)) <= effort;
    found[worthy ? (small ? 'Quick wins' : 'Major bets') : small ? 'Fill-ins' : 'Defer'].push(one);
  }
  return found;
}

export interface Dependency { from: number; to: number; count: number; example: string }

/** Tarjan's strongly connected components, without recursion. */
export function components(size: number, edges: readonly Pick<Dependency, 'from' | 'to'>[]): number[][] {
  const next: number[][] = Array.from({ length: size }, () => []);
  for (const { from, to } of edges) next[from].push(to);
  const index = Array<number>(size).fill(-1), low = Array<number>(size).fill(0), on = Array<boolean>(size).fill(false);
  const stack: number[] = [], found: number[][] = [];
  let count = 0;
  for (let root = 0; root < size; root += 1) {
    if (index[root] >= 0) continue;
    const calls = [{ node: root, at: 0 }];
    while (calls.length) {
      const call = calls[calls.length - 1], { node } = call;
      if (call.at === 0) { index[node] = low[node] = count; count += 1; stack.push(node); on[node] = true; }
      if (call.at < next[node].length) {
        const to = next[node][call.at];
        call.at += 1;
        if (index[to] < 0) calls.push({ node: to, at: 0 });
        else if (on[to]) low[node] = Math.min(low[node], index[to]);
        continue;
      }
      if (low[node] === index[node]) {
        const group: number[] = [];
        for (let member = -1; member !== node; ) { member = stack.pop()!; on[member] = false; group.push(member); }
        found.push(group.sort((a, b) => a - b));
      }
      calls.pop();
      if (calls.length) { const parent = calls[calls.length - 1].node; low[parent] = Math.min(low[parent], low[node]); }
    }
  }
  return found;
}

/**
 * Order for a dependency matrix: what others need comes first, so a dependency is a mark below the diagonal.
 * Only a cycle can put one above it.
 */
export function matrixOrder(size: number, edges: readonly Pick<Dependency, 'from' | 'to'>[]): { order: number[]; cycles: number[][] } {
  const groups = components(size, edges);
  const groupOf = new Map(groups.flatMap((group, index) => group.map((member) => [member, index] as const)));
  const between = edges.map(({ from, to }) => ({ from: String(groupOf.get(to)), to: String(groupOf.get(from)) })).filter((edge) => edge.from !== edge.to);
  const { order } = topological(groups.map((_, index) => String(index)), between);
  return { order: order.flatMap((index) => groups[Number(index)]), cycles: groups.filter((group) => group.length > 1) };
}

export const changeId = (one: SwePackage) => one.change_capsule_id || `wbs-${one.wbs_code}`;

/** `changes/<id>/spec.md` of a package. The numbers of the clauses are the keys of the traceability matrix. */
export function changeSpec(one: SwePackage): string {
  const id = changeId(one);
  const part = (title: string, text: string) => (text.trim() ? [`## ${title}`, '', text.trim(), ''] : []);
  return [
    `# ${one.title}`, '', `Change: ${id}`, `Work package: ${one.wbs_code}`, ...(one.pbs_component_ref ? [`Component: ${one.pbs_component_ref}`] : []), `Release: ${one.release_slice}`, '',
    ...part('Preconditions', one.preconditions),
    '## Requirements', '', ...one.acceptance_ears_json.map((clause) => `- **${clause.id}**: ${clause.text.replace(/\s+/g, ' ').trim()}`), '',
    ...part('Out of scope', one.out_of_scope), ...part('Design', one.design_note),
    ...(one.open_questions.length ? ['## Open questions', '', ...one.open_questions.map((question) => `- ${question}`), ''] : []),
  ].join('\n');
}

/** What is wrong with a clause by the rules of EARS, or null. */
export function clauseProblem(text: string): string | null {
  if (!/\bshall\b/i.test(text)) return 'Say what the system SHALL do.';
  if (/^\s*(when|while|if|where)\b/i.test(text) && !/,|\bthen\b/i.test(text)) return 'Put a comma between the condition and what the system SHALL do.';
  return null;
}
