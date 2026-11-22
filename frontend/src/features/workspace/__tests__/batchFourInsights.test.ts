import { describe, expect, it } from 'vitest';
import type { LifeRecord } from '../lifeStore';
import { newHandoff } from '../knowledgeFlow';
import { duplicateSources, linksToCheck, mergeSources, needsArchive, sourceScores } from '../batchFourInsights';

const rec = (id: string, values: Record<string, string> = {}, extra: Partial<LifeRecord> = {}): LifeRecord =>
  ({ id, title: id, status: 'Inbox', category: 'Web', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values, ...extra });

describe('source signal', () => {
  it('scores feeds and newsletters by what you acted on', () => {
    const feeds = Array.from({ length: 10 }, (_, index) => rec(`f${index}`, { feedUrl: 'https://noise.example/feed', url: `https://noise.example/${index}` }));
    feeds.push(rec('g1', { feedUrl: 'https://good.example/rss', url: 'https://good.example/a' }), rec('g2', { feedUrl: 'https://good.example/rss', url: 'https://good.example/b' }, { status: 'Saved' }));
    const handoff = newHandoff({ from: 'Awareness', to: 'Exploration', kind: 'story', title: 'a', url: 'https://good.example/a?utm_source=x', origin: 'feeds' });
    const scores = sourceScores({ feeds, newsletters: [{ id: 'n', title: 't', sender: 'Weekly', body: '', url: '', receivedAt: '2026-11-01', messageId: 'm', status: 'Unread' }], handoffs: [handoff], bookmarks: [] });
    const byLabel = Object.fromEntries(scores.map((score) => [score.label, score]));
    expect(byLabel['noise.example']).toMatchObject({ seen: 10, acted: 0, hint: 'Nothing acted on in 10 items: unsubscribe?' });
    expect(byLabel['good.example']).toMatchObject({ seen: 2, acted: 2, rate: 1 });
    expect(byLabel.Weekly).toMatchObject({ kind: 'Newsletter', seen: 1, acted: 0 });
  });
});

describe('maintenance', () => {
  it('finds and merges duplicate sources, remapping claims', () => {
    const a = rec('a', { doi: '10.1/x', url: 'https://a.example/paper' }, { title: 'Urban heat islands review', status: 'Cited' });
    const b = rec('b', { doi: 'https://doi.org/10.1/X', year: '2020', citationKey: 'smith2020' }, { title: 'Urban heat islands review (preprint)' });
    const c = rec('c', { url: 'https://a.example/paper/#section' }, { title: 'Another copy entirely' });
    const d = rec('d', {}, { title: 'Something different here' });
    const groups = duplicateSources([a, b, c, d]);
    expect(groups.map((group) => group.map((item) => item.id).sort())).toEqual([['a', 'b', 'c']]);
    const merged = mergeSources(groups[0], [rec('claim', { sourceIds: 'smith2020, d' }), rec('other', { sourceIds: 'd' })]);
    expect(merged.kept.id).toBe('a');
    expect(merged.kept.values).toMatchObject({ year: '2020', citationKey: 'smith2020' });
    expect(merged.removed.sort()).toEqual(['b', 'c']);
    expect(merged.claims.map((claim) => claim.values.sourceIds)).toEqual(['a, d', 'd']);
  });

  it('picks links to check and important pages to archive', () => {
    const now = Date.parse('2026-11-22T00:00:00Z');
    const fresh = rec('fresh', { url: 'https://x.example', linkCheckedAt: '2026-11-20T00:00:00Z' });
    const stale = rec('stale', { url: 'https://y.example', linkCheckedAt: '2026-09-01T00:00:00Z' });
    expect(linksToCheck([fresh, stale, rec('never', { url: 'https://z.example' }), rec('nourl')], now).map((item) => item.id)).toEqual(['stale', 'never']);
    const cited = rec('cited', { url: 'https://c.example', citationKey: 'k' });
    const archived = rec('archived', { url: 'https://d.example', archiveFileId: 'f' }, { status: 'Cited' });
    expect(needsArchive([cited, archived, rec('loose', { url: 'https://e.example' })], [rec('fav', { url: 'https://f.example' }, { favorite: true })], [rec('claim', { sourceIds: 'k' }, { status: 'Supported' })]).map((item) => item.id)).toEqual(['cited', 'fav']);
  });
});
