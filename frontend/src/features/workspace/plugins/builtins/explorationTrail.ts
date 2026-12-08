// Exploration trail model: which page led to which, within one session (the trail tree) and across all
// sessions (the map in History).
//
// Lineage comes from Noesis: a page added while another was open carries `from_visit_id`; a followed
// related-reading suggestion carries `discovered_via`, whose recorded action names the anchor page.
// Visits captured before Noesis recorded `from_visit_id` have no lineage for manual additions; those
// are linked to the previous visit and marked as inferred.

export const LINEAGE_RECORDED_SINCE = Date.parse('2026-11-22T17:30:00Z');

export interface SourceRef { kind: string; id: string; namespace?: string; version: number; locator?: { url?: string } }
export interface TrailVisit {
  source_id: string; url: string; title: string; version: number; note?: string; saved: boolean;
  visit_id?: string; from_visit_id?: string; discovered_via?: string; visited_at_ms?: number;
}
export interface SuggestionAction { decision: string; at_ms?: number; anchor: SourceRef; candidate: SourceRef; shared_terms?: string[] }
export interface ExplorationSession {
  session_id: string; mode: string; status: string; revision?: number; duration_minutes: number;
  remaining_minutes?: number; created_at_ms?: number; updated_at_ms?: number;
  inputs: { intent?: string };
  data: { trail?: TrailVisit[]; suggestion_actions?: Record<string, SuggestionAction>; escalation_reason?: string };
}

export type EdgeKind = 'opened-from' | 'suggested' | 'inferred';
export interface TrailNode { visit: TrailVisit; index: number; key: string; parent: number | null; edge: EdgeKind | null; depth: number; children: number[] }

export const visitKey = (visit: TrailVisit, index: number) => visit.visit_id ?? `${visit.source_id}#${index}`;

/** Parent of each visit: recorded lineage first, then the suggestion's anchor, then (old visits) the previous visit. */
export function trailTree(trail: TrailVisit[], actions: Record<string, SuggestionAction> = {}): TrailNode[] {
  const nodes: TrailNode[] = trail.map((visit, index) => ({ visit, index, key: visitKey(visit, index), parent: null, edge: null, depth: 0, children: [] }));
  const latestBefore = (index: number, match: (visit: TrailVisit) => boolean) => {
    for (let at = index - 1; at >= 0; at -= 1) if (match(trail[at])) return at;
    return -1;
  };
  nodes.forEach((node, index) => {
    const { visit } = node;
    let parent = -1; let edge: EdgeKind | null = null;
    if (visit.from_visit_id) { parent = latestBefore(index, (item) => item.visit_id === visit.from_visit_id); edge = 'opened-from'; }
    if (parent < 0 && visit.discovered_via) {
      const anchor = actions[visit.discovered_via]?.anchor?.id;
      if (anchor) { parent = latestBefore(index, (item) => item.source_id === anchor); edge = 'suggested'; }
    }
    if (parent < 0 && index > 0 && !visit.from_visit_id && (visit.visited_at_ms ?? 0) < LINEAGE_RECORDED_SINCE) { parent = index - 1; edge = 'inferred'; }
    if (parent >= 0) { node.parent = parent; node.edge = edge; nodes[parent].children.push(index); }
  });
  for (const node of nodes) node.depth = node.parent === null ? 0 : nodes[node.parent].depth + 1;
  return nodes;
}

/** Depth-first order for display: each branch under the page it came from. */
export function treeOrder(nodes: TrailNode[]): TrailNode[] {
  const out: TrailNode[] = [];
  const walk = (index: number) => { out.push(nodes[index]); for (const child of nodes[index].children) walk(child); };
  nodes.filter((node) => node.parent === null).forEach((node) => walk(node.index));
  return out;
}

export const isLeaf = (node: TrailNode) => node.children.length === 0;

// ── History: all sessions ─────────────────────────────────────────────────

export type Outcome = 'research' | 'decision' | 'bookmarked' | 'saved' | 'visited' | 'dead-end';
export const OUTCOME_LABEL: Record<Outcome, string> = { research: 'Escalated to research', decision: 'Sent to a decision', bookmarked: 'Bookmarked', saved: 'Saved', visited: 'Visited', 'dead-end': 'Dead end' };

export interface MapNode { id: string; kind: 'question' | 'page'; label: string; url?: string; sessions: string[]; visits: number; outcome?: Outcome; sessionId?: string; lastAt?: number }
export interface MapEdge { id: string; source: string; target: string; kind: 'asked' | EdgeKind; sessionId: string }
export interface TrailMap { nodes: MapNode[]; edges: MapEdge[]; themes: { term: string; sessions: number }[] }

const OUTCOME_RANK: Outcome[] = ['research', 'decision', 'bookmarked', 'saved', 'dead-end', 'visited'];
const better = (a: Outcome | undefined, b: Outcome) => (!a || OUTCOME_RANK.indexOf(b) < OUTCOME_RANK.indexOf(a) ? b : a);
export const canonicalPageUrl = (url: string) => { try { const parsed = new URL(url); parsed.hash = ''; return parsed.href.replace(/\/$/, ''); } catch { return url; } };

/** What became of one visited page: its state elsewhere in Modulo, a dead-end mark, saved, or just visited. */
export function pageOutcome(sessionId: string, node: TrailNode, outcomeOf: (url: string) => Outcome | undefined, deadEnds: Set<string>): Outcome {
  const own: Outcome = deadEnds.has(`${sessionId}|${node.key}`) ? 'dead-end' : node.visit.saved ? 'saved' : 'visited';
  const elsewhere = outcomeOf(node.visit.url);
  return elsewhere ? better(own, elsewhere) : own;
}

export interface HistoryFilter { query: string; since: number; hidden: ReadonlySet<Outcome> }
/**
 * The sessions History shows, for the list and the map alike. The query matches questions, page titles and
 * notes. Hiding outcomes drops a session once none of its pages is left.
 */
export function filterSessions(sessions: ExplorationSession[], { query, since, hidden }: HistoryFilter, outcomeOf: (url: string) => Outcome | undefined, deadEnds: Set<string>): ExplorationSession[] {
  const text = query.trim().toLowerCase();
  return sessions.filter((session) => {
    const trail = session.data.trail ?? [];
    if (since && (session.updated_at_ms ?? session.created_at_ms ?? Date.now()) < since) return false;
    if (text && ![session.inputs.intent, ...trail.flatMap((visit) => [visit.title, visit.note])].some((value) => value?.toLowerCase().includes(text))) return false;
    return !hidden.size || trailTree(trail, session.data.suggestion_actions).some((node) => !hidden.has(pageOutcome(session.session_id, node, outcomeOf, deadEnds)));
  });
}

/**
 * Questions and pages across sessions. Pages are merged by URL, so a page reached in several sessions is
 * one node (a recurring theme). `outcomeOf` reports what became of a page elsewhere in Modulo.
 */
export function trailMap(sessions: ExplorationSession[], outcomeOf: (url: string) => Outcome | undefined = () => undefined, deadEnds: Set<string> = new Set()): TrailMap {
  const nodes = new Map<string, MapNode>(); const edges = new Map<string, MapEdge>();
  const termSessions = new Map<string, Set<string>>();
  for (const session of sessions) {
    if (session.mode !== 'Exploration') continue;
    const trail = session.data.trail ?? [];
    const questionId = `q:${session.session_id}`;
    nodes.set(questionId, { id: questionId, kind: 'question', label: session.inputs.intent?.trim() || 'Browse freely', sessions: [session.session_id], visits: trail.length, sessionId: session.session_id, lastAt: trail.at(-1)?.visited_at_ms ?? session.updated_at_ms });
    const tree = trailTree(trail, session.data.suggestion_actions);
    const pageId = (visit: TrailVisit) => `p:${canonicalPageUrl(visit.url)}`;
    for (const node of tree) {
      const id = pageId(node.visit);
      const existing = nodes.get(id);
      const outcome = pageOutcome(session.session_id, node, outcomeOf, deadEnds);
      if (existing) {
        if (!existing.sessions.includes(session.session_id)) existing.sessions.push(session.session_id);
        existing.visits += 1; existing.outcome = better(existing.outcome, outcome);
        existing.lastAt = Math.max(existing.lastAt ?? 0, node.visit.visited_at_ms ?? 0);
      } else nodes.set(id, { id, kind: 'page', label: node.visit.title || node.visit.url, url: node.visit.url, sessions: [session.session_id], visits: 1, outcome, lastAt: node.visit.visited_at_ms });
      const source = node.parent === null ? questionId : pageId(tree[node.parent].visit);
      if (source === id) continue;
      const kind = node.parent === null ? 'asked' : node.edge!;
      const edgeId = `${source}>${id}`;
      if (!edges.has(edgeId)) edges.set(edgeId, { id: edgeId, source, target: id, kind, sessionId: session.session_id });
    }
    for (const action of Object.values(session.data.suggestion_actions ?? {})) for (const term of action.shared_terms ?? []) {
      const seen = termSessions.get(term) ?? new Set<string>(); seen.add(session.session_id); termSessions.set(term, seen);
    }
  }
  const themes = [...termSessions].map(([term, seen]) => ({ term, sessions: seen.size })).filter((item) => item.sessions > 1)
    .sort((a, b) => b.sessions - a.sessions || a.term.localeCompare(b.term)).slice(0, 12);
  return { nodes: [...nodes.values()], edges: [...edges.values()], themes };
}

/** A past session, summarised for the History list. */
export interface SessionSummary { id: string; question: string; status: string; minutes: number; pages: number; saved: number; branches: number; startedAt?: number; endedAt?: number; escalation?: string }
export function summarise(session: ExplorationSession): SessionSummary {
  const trail = session.data.trail ?? [];
  const tree = trailTree(trail, session.data.suggestion_actions);
  const times = trail.map((visit) => visit.visited_at_ms).filter((value): value is number => typeof value === 'number');
  return {
    id: session.session_id, question: session.inputs.intent?.trim() || 'Browse freely', status: session.status,
    minutes: session.duration_minutes, pages: trail.length, saved: trail.filter((visit) => visit.saved).length,
    branches: tree.filter((node) => node.children.length > 1).length,
    startedAt: times.length ? Math.min(...times) : session.created_at_ms, endedAt: times.length ? Math.max(...times) : session.updated_at_ms,
    escalation: session.data.escalation_reason,
  };
}
