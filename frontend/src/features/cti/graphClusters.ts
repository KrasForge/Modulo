/**
 * Community detection and hulls for the CTI graph.
 *
 * A case graph is usually one connected lump around a campaign, so splitting it by connected
 * component shows nothing. Community detection finds the groups *inside* that lump — the records
 * that talk mostly to each other — which is what an analyst means by a cluster.
 */

export interface ClusterInput { id: string }
export interface ClusterEdge { source: string; target: string }

/**
 * Greedy modularity optimisation (the local-moving phase of Louvain): each record joins the
 * neighbouring community that most improves modularity, until nothing improves.
 *
 * Label propagation was tried first and collapsed: a single edge between two groups is enough
 * for one label to flood across and swallow both, which is exactly the structure a case graph
 * has. Modularity compares the edges inside a community against what random wiring would give,
 * so two triangles joined by one bridge stay two communities.
 *
 * Nodes are visited in input order and ties break on the lowest community, so the same graph
 * always yields the same grouping.
 */
export function detectCommunities(nodes: ClusterInput[], edges: ClusterEdge[], passes = 12): Map<string, number> {
  const neighbours = new Map<string, string[]>();
  for (const node of nodes) neighbours.set(node.id, []);
  let m = 0;
  for (const edge of edges) {
    if (!neighbours.has(edge.source) || !neighbours.has(edge.target) || edge.source === edge.target) continue;
    neighbours.get(edge.source)!.push(edge.target);
    neighbours.get(edge.target)!.push(edge.source);
    m++;
  }
  const community = new Map<string, number>();
  nodes.forEach((node, index) => community.set(node.id, index));
  if (m === 0) return renumber(nodes, community);

  const degree = new Map<string, number>(nodes.map(node => [node.id, neighbours.get(node.id)!.length]));
  const total = new Map<number, number>();
  for (const node of nodes) total.set(community.get(node.id)!, degree.get(node.id)!);
  const twoM = 2 * m;

  for (let pass = 0; pass < passes; pass++) {
    let moved = false;
    for (const node of nodes) {
      const id = node.id;
      const own = community.get(id)!;
      const k = degree.get(id)!;
      if (k === 0) continue;
      total.set(own, total.get(own)! - k);

      const weight = new Map<number, number>();
      for (const other of neighbours.get(id)!) {
        const group = community.get(other)!;
        weight.set(group, (weight.get(group) ?? 0) + 1);
      }
      let best = own;
      let bestGain = (weight.get(own) ?? 0) - (total.get(own) ?? 0) * k / twoM;
      for (const group of [...weight.keys()].sort((a, b) => a - b)) {
        const gain = weight.get(group)! - (total.get(group) ?? 0) * k / twoM;
        if (gain > bestGain + 1e-9) { bestGain = gain; best = group; }
      }
      total.set(best, (total.get(best) ?? 0) + k);
      if (best !== own) { community.set(id, best); moved = true; }
    }
    if (!moved) break;
  }
  return renumber(nodes, community);
}

/** Labels become 0..n-1 in first-appearance order, which keeps the hull colours stable. */
function renumber(nodes: ClusterInput[], community: Map<string, number>): Map<string, number> {
  const seen = new Map<number, number>();
  const out = new Map<string, number>();
  for (const node of nodes) {
    const raw = community.get(node.id)!;
    if (!seen.has(raw)) seen.set(raw, seen.size);
    out.set(node.id, seen.get(raw)!);
  }
  return out;
}

export interface Point { x: number; y: number }

/** Convex hull, Andrew's monotone chain. Returns the points in order, or [] for fewer than 3. */
export function convexHull(points: Point[]): Point[] {
  if (points.length < 3) return [];
  const sorted = [...points].sort((a, b) => (a.x === b.x ? a.y - b.y : a.x - b.x));
  const cross = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (input: Point[]) => {
    const out: Point[] = [];
    for (const point of input) {
      while (out.length >= 2 && cross(out[out.length - 2], out[out.length - 1], point) <= 0) out.pop();
      out.push(point);
    }
    out.pop();
    return out;
  };
  return [...half(sorted), ...half([...sorted].reverse())];
}

/** Pushes a hull outwards from its centroid so it reads as a region around the nodes, not through them. */
export function padHull(hull: Point[], padding: number): Point[] {
  if (hull.length === 0) return hull;
  const cx = hull.reduce((sum, point) => sum + point.x, 0) / hull.length;
  const cy = hull.reduce((sum, point) => sum + point.y, 0) / hull.length;
  return hull.map(point => {
    const dx = point.x - cx;
    const dy = point.y - cy;
    const length = Math.hypot(dx, dy) || 1;
    return { x: point.x + (dx / length) * padding, y: point.y + (dy / length) * padding };
  });
}

/** A stable, well-spaced hue per community, so neighbouring clusters never share a tint. */
export const clusterHue = (index: number) => (index * 137.508) % 360;
