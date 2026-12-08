import { describe, expect, it } from 'vitest';
import { filterSessions, LINEAGE_RECORDED_SINCE, summarise, trailMap, trailTree, treeOrder, type ExplorationSession, type TrailVisit } from '../explorationTrail';

const after = LINEAGE_RECORDED_SINCE + 1000;
const visit = (id: string, extra: Partial<TrailVisit> = {}): TrailVisit =>
  ({ source_id: `explore:${id}`, url: `https://example.org/${id}`, title: id.toUpperCase(), version: 1, saved: false, visit_id: `visit:${id}`, visited_at_ms: after, ...extra });

describe('exploration trail', () => {
  it('builds branches from recorded lineage and followed suggestions', () => {
    const trail = [visit('a'), visit('b', { from_visit_id: 'visit:a' }), visit('c'), visit('d', { discovered_via: 's1' }), visit('e', { from_visit_id: 'visit:a' })];
    const actions = { s1: { decision: 'follow', anchor: { kind: 'exploration_source', id: 'explore:b', version: 1 }, candidate: { kind: 'exploration_source', id: 'explore:d', version: 1 }, shared_terms: ['heat'] } };
    const tree = trailTree(trail, actions);
    expect(tree.map((node) => [node.parent, node.edge])).toEqual([[null, null], [0, 'opened-from'], [null, null], [1, 'suggested'], [0, 'opened-from']]);
    expect(treeOrder(tree).map((node) => node.visit.title)).toEqual(['A', 'B', 'D', 'E', 'C']);
    expect(tree[3].depth).toBe(2);
  });

  it('links old visits without lineage to the previous one, marked inferred', () => {
    const old = LINEAGE_RECORDED_SINCE - 1000;
    const tree = trailTree([visit('a', { visited_at_ms: old }), visit('b', { visited_at_ms: old })]);
    expect(tree[1]).toMatchObject({ parent: 0, edge: 'inferred' });
  });

  it('merges pages across sessions and ranks outcomes', () => {
    const session = (id: string, trail: TrailVisit[], intent: string): ExplorationSession =>
      ({ session_id: id, mode: 'Exploration', status: 'completed', duration_minutes: 60, inputs: { intent }, data: { trail, suggestion_actions: { s: { decision: 'follow', anchor: { kind: 'x', id: 'x', version: 1 }, candidate: { kind: 'x', id: 'y', version: 1 }, shared_terms: ['cities'] } } } });
    const map = trailMap([
      session('s1', [visit('a'), visit('b', { from_visit_id: 'visit:a', saved: true })], 'Heat'),
      session('s2', [visit('b', { url: 'https://example.org/b#top' })], 'Cities'),
    ], (url) => url.endsWith('/a') ? 'research' : undefined, new Set(['s1|visit:b']));
    const page = (suffix: string) => map.nodes.find((node) => node.id === `p:https://example.org/${suffix}`)!;
    expect(page('b')).toMatchObject({ sessions: ['s1', 's2'], visits: 2, outcome: 'dead-end' });
    expect(page('a').outcome).toBe('research');
    expect(map.edges.map((edge) => `${edge.source}>${edge.target}:${edge.kind}`)).toEqual([
      'q:s1>p:https://example.org/a:asked', 'p:https://example.org/a>p:https://example.org/b:opened-from', 'q:s2>p:https://example.org/b:asked']);
    expect(map.themes).toEqual([{ term: 'cities', sessions: 2 }]);
  });

  it('summarises a session for the list', () => {
    const summary = summarise({ session_id: 's', mode: 'Exploration', status: 'completed', duration_minutes: 90, inputs: {}, data: { trail: [visit('a'), visit('b', { from_visit_id: 'visit:a', saved: true }), visit('c', { from_visit_id: 'visit:a' })] } });
    expect(summary).toMatchObject({ question: 'Browse freely', pages: 3, saved: 1, branches: 1 });
  });
});

describe('filterSessions', () => {
  const session = (id: string, intent: string, trail: TrailVisit[], at = after): ExplorationSession =>
    ({ session_id: id, mode: 'Exploration', status: 'completed', duration_minutes: 60, created_at_ms: at, updated_at_ms: at, inputs: { intent }, data: { trail } });
  const sessions = [session('s1', 'Urban heat', [visit('a', { note: 'Albedo matters' })]), session('s2', 'Tea', [visit('b', { saved: true }), visit('c')], after + 5000), session('s3', 'Empty', [])];
  const ids = (filter: Partial<Parameters<typeof filterSessions>[1]>, deadEnds = new Set<string>()) =>
    filterSessions(sessions, { query: '', since: 0, hidden: new Set(), ...filter }, (url) => (url.endsWith('/a') ? 'bookmarked' : undefined), deadEnds).map((item) => item.session_id);

  it('matches questions, page titles and notes', () => {
    expect(ids({})).toEqual(['s1', 's2', 's3']);
    expect(ids({ query: ' HEAT ' })).toEqual(['s1']);
    expect(ids({ query: 'albedo' })).toEqual(['s1']);
    expect(ids({ query: 'c' })).toEqual(['s2']);
  });
  it('limits by period', () => expect(ids({ since: after + 1 })).toEqual(['s2']));
  it('drops a session once none of its pages is left', () => {
    expect(ids({ hidden: new Set(['visited']) })).toEqual(['s1', 's2']);
    expect(ids({ hidden: new Set(['visited', 'saved']) })).toEqual(['s1']);
    expect(ids({ hidden: new Set(['visited', 'saved']) }, new Set(['s2|visit:c']))).toEqual(['s1', 's2']);
  });
});
