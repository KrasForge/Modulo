import { describe, expect, it } from 'vitest';
import type { LifeRecord } from '../lifeStore';
import { importOpml, itemsFromFeed, mergeInbox, parseOpml, subscriptionRecord, toOpml } from '../feedSubscriptions';

const OPML = `<?xml version="1.0" encoding="utf-8"?>
<opml version="2.0"><head><title>Radar</title></head><body>
  <outline text="Biotech &amp; Medicine" title="Biotech &amp; Medicine">
    <outline type="rss" text="Asimov Press" title="Asimov Press" xmlUrl="https://www.asimov.press/feed" htmlUrl="https://www.asimov.press/"/>
    <outline type="rss" text="STAT News — Biotech" title="STAT News — Biotech" xmlUrl="https://www.statnews.com/category/biotech/feed/"/>
  </outline>
  <outline text="Systems">
    <outline type="rss" text="LWN" xmlUrl='https://lwn.net/headlines/rss'/>
    <outline type="rss" text="Dup" xmlUrl="https://www.asimov.press/feed"/>
    <outline type="rss" text="Bad" xmlUrl="javascript:alert(1)"/>
  </outline>
  <outline type="rss" text="Loose" xmlUrl="https://example.org/rss"/>
</body></opml>`;

const item = (patch: Partial<LifeRecord> & { values?: Record<string, string> }): LifeRecord =>
  ({ id: patch.id ?? 'x', title: 'Item', status: 'Unread', category: 'Article', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], ...patch, values: patch.values ?? {} });

describe('feed subscriptions', () => {
  it('reads feeds with their category from OPML, skipping duplicates and non-http addresses', () => {
    const feeds = parseOpml(OPML);
    expect(feeds.map((feed) => [feed.title, feed.category])).toEqual([
      ['Asimov Press', 'Biotech & Medicine'], ['STAT News — Biotech', 'Biotech & Medicine'], ['LWN', 'Systems'], ['Loose', 'Uncategorised']]);
    expect(feeds[0].htmlUrl).toBe('https://www.asimov.press/');
  });

  it('imports only feeds not yet subscribed and exports them again', () => {
    const existing = [subscriptionRecord({ title: 'LWN', feedUrl: 'https://LWN.net/headlines/rss', htmlUrl: '', category: 'Systems' })];
    const { added, skipped } = importOpml(OPML, existing);
    expect(added.map((record) => record.title)).toEqual(['Asimov Press', 'STAT News — Biotech', 'Loose']);
    expect(skipped).toBe(1);
    expect(parseOpml(toOpml([...existing, ...added])).map((feed) => feed.category)).toEqual(['Systems', 'Biotech & Medicine', 'Biotech & Medicine', 'Uncategorised']);
  });

  it('keeps read and saved items when the same item arrives again', () => {
    const subscription = subscriptionRecord({ title: 'LWN', feedUrl: 'https://lwn.net/headlines/rss', htmlUrl: '', category: 'Systems' });
    const incoming = itemsFromFeed(subscription, [{ externalId: 'a', title: 'A', summary: '<p>Hello <b>world</b></p>', publishedAt: '2026-11-22T10:00:00Z' }, { externalId: 'b', title: 'B' }]);
    expect(incoming.find((record) => record.values.externalId === 'a')?.values).toMatchObject({ summary: 'Hello world', source: 'LWN', topic: 'Systems', feedUrl: 'https://lwn.net/headlines/rss' });
    const current = [item({ id: 'old', status: 'Saved', values: { externalId: 'a' } })];
    const merged = mergeInbox(current, incoming, Date.parse('2026-11-23T00:00:00Z'));
    expect(merged.added).toBe(1);
    expect(merged.records.find((record) => record.values.externalId === 'a')).toMatchObject({ id: 'old', status: 'Saved' });
  });

  it('drops old archived items and stays under the byte budget, keeping saved ones', () => {
    const now = Date.parse('2026-11-23T00:00:00Z');
    const old = item({ id: 'old', status: 'Archived', values: { externalId: 'o', publishedAt: '2026-10-01T00:00:00Z' } });
    const saved = item({ id: 'saved', status: 'Saved', values: { externalId: 's', publishedAt: '2025-01-01T00:00:00Z', summary: 'x'.repeat(400) } });
    const many = Array.from({ length: 300 }, (_, index) => item({ id: `n${index}`, values: { externalId: `n${index}`, publishedAt: new Date(now - index * 3_600_000).toISOString(), summary: 'y'.repeat(400) } }));
    const merged = mergeInbox([old, saved], many, now, 60_000);
    expect(merged.records.some((record) => record.id === 'old')).toBe(false);
    expect(merged.records.some((record) => record.id === 'saved')).toBe(true);
    expect(merged.records.some((record) => record.id === 'n0')).toBe(true);
    expect(merged.records.some((record) => record.id === 'n299')).toBe(false);
    expect(new TextEncoder().encode(JSON.stringify({ version: 1, records: merged.records, occurrenceCompletions: [] })).length).toBeLessThanOrEqual(60_000);
  });
});
