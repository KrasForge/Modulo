import { linkGraph, type LinkGraph, type LinkNode } from './linkGraph';

type Json = Record<string, unknown>;
const object = (value: unknown): Json => (typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Json : {});
const list = (value: unknown): Json[] => (Array.isArray(value) ? value.map(object) : []);
const texts = (value: unknown): string[] => (Array.isArray(value) ? value.filter((one): one is string => typeof one === 'string' && !!one) : []);
const text = (value: unknown): string => (typeof value === 'string' ? value : '');

/**
 * The call graph of audit-core (p1_fingerprinting/graph-analysis.json). It reports facts about the graph, not each call:
 * a link is an external call, a step of a chain or a cycle, or that a function can be reached from an entry point.
 */
export function auditCallGraph(analysis: unknown): LinkGraph {
  const calls = object(object(analysis).callGraph);
  const nodes = new Map<string, LinkNode>(), links: [string, string][] = [];
  const add = (id: string, group: string) => { if (id && !nodes.has(id)) nodes.set(id, { id, name: id, group }); return id; };
  const named = (one: Json) => { const name = text(one.function), contract = text(one.contract); return contract && name && !name.includes('.') ? `${contract}.${name}` : name; };
  for (const one of list(calls.entryPoints)) add(named(one), 'Entry points');
  for (const one of list(calls.sinks)) add(named(one), 'Sinks');
  const path = (steps: string[], group: string, closed = false) => {
    steps.forEach((step) => add(step, group));
    for (let i = 1; i < steps.length; i += 1) links.push([steps[i - 1], steps[i]]);
    if (closed && steps.length > 2) links.push([steps[steps.length - 1], steps[0]]);
  };
  for (const one of list(calls.externalCalls)) path([add(text(one.fromFunction), 'Functions'), add(text(one.toFunction), 'External')].filter(Boolean), 'Functions');
  for (const one of list(calls.crossContractChains)) path(texts(one.path), 'Functions');
  for (const one of list(calls.cycles)) path(texts(one.nodes), 'Functions', true);
  for (const one of list(calls.reachability)) for (const to of texts(one.reachable)) path([text(one.entryPoint), to].filter(Boolean), 'Functions');
  for (const one of list(calls.fanMetrics)) add(text(one.function), 'Functions');
  return linkGraph(nodes.values(), links);
}
