/**
 * Things and the links between them as columns: one number per value in one block of memory, laid out as Arrow lays out
 * a column without gaps. The engine and the graphics card take the blocks as they are; nothing is turned into objects.
 */
export interface LinkGraph {
  ids: readonly string[];
  names: readonly string[];
  /** Two places in `ids` for each link. */
  edges: Uint32Array;
  /** 1 and one more for each link. */
  sizes: Float32Array;
  /** The group of each node, as a place in `groups`. */
  clusters?: Uint32Array;
  groups?: readonly string[];
  index: ReadonlyMap<string, number>;
}
export interface LinkNode { id: string; name: string; group?: string }

/** Links to something that is not there, to itself, and the second of two equal ones are left out. */
export function linkGraph(nodes: Iterable<LinkNode>, links: Iterable<readonly [string, string]>): LinkGraph {
  const ids: string[] = [], names: string[] = [], of: number[] = [], groups: string[] = [];
  const index = new Map<string, number>(), group = new Map<string, number>();
  let grouped = false;
  for (const node of nodes) {
    if (index.has(node.id)) continue;
    index.set(node.id, ids.length);
    ids.push(node.id);
    names.push(node.name);
    grouped ||= node.group !== undefined;
    const name = node.group ?? 'Other';
    let at = group.get(name);
    if (at === undefined) { at = groups.push(name) - 1; group.set(name, at); }
    of.push(at);
  }
  const sizes = new Float32Array(ids.length).fill(1);
  const pairs: number[] = [], seen = new Set<number>();
  for (const [from, to] of links) {
    const a = index.get(from), b = index.get(to);
    if (a === undefined || b === undefined || a === b) continue;
    const key = Math.min(a, b) * ids.length + Math.max(a, b);
    if (seen.has(key)) continue;
    seen.add(key);
    pairs.push(a, b);
    sizes[a] += 1;
    sizes[b] += 1;
  }
  return { ids, names, edges: Uint32Array.from(pairs), sizes, index, ...(grouped ? { clusters: Uint32Array.from(of), groups } : {}) };
}

const same = (a: ArrayLike<unknown>, b: ArrayLike<unknown>) => {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false;
  return true;
};
/** Keeps the links of `before` when only names changed, so that the picture stays where it is. */
export function steady(before: LinkGraph | undefined, next: LinkGraph): LinkGraph {
  if (!before || !same(before.ids, next.ids) || !same(before.edges, next.edges)) return next;
  if (same(before.names, next.names) && same(before.clusters ?? [], next.clusters ?? []) && same(before.groups ?? [], next.groups ?? [])) return before;
  return { ...next, edges: before.edges, sizes: before.sizes, index: before.index };
}

export const PLACE = 'place:';
export interface Placed { id: string; name: string; path: readonly (string | undefined)[] }
/** Rooms, the shelves and bins in them, and what lies there. `around` adds the places of some of the things. */
export function placesGraph(things: readonly Placed[]): { graph: LinkGraph; around: (ids: Iterable<string>) => string[] } {
  const nodes = new Map<string, LinkNode>(), links: [string, string][] = [], above = new Map<string, string>();
  const join = (child: string, parent: string) => { if (!above.has(child)) { above.set(child, parent); links.push([child, parent]); } };
  for (const thing of things) {
    const path = thing.path.map((part) => part?.trim()).filter((part): part is string => !!part);
    if (!path.length) path.push('No place given');
    let place = '';
    for (const part of path) {
      const next = place ? `${place} / ${part}` : `${PLACE}${part}`;
      if (!nodes.has(next)) nodes.set(next, { id: next, name: part, group: 'Places' });
      if (place) join(next, place);
      place = next;
    }
    nodes.set(thing.id, { id: thing.id, name: thing.name, group: 'Things' });
    join(thing.id, place);
  }
  return {
    graph: linkGraph(nodes.values(), links),
    around: (ids) => {
      const all = new Set<string>();
      for (const id of ids) for (let at: string | undefined = id; at && !all.has(at); at = above.get(at)) all.add(at);
      return [...all];
    },
  };
}
