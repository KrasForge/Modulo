// Feed subscriptions for Feeds & Reading Inbox: OPML import, and merging synced items into the inbox
// without losing what you read or saved, while keeping the inbox under the 1 MiB state record limit.
// Subscriptions live in the `feed-subscriptions` collection (category = OPML group, values.feedUrl).
import { newLifeId, type LifeRecord } from './lifeStore';

export const SUBSCRIPTIONS = 'feed-subscriptions';
export const ITEMS_PER_FEED = 20;
export const SUMMARY_CHARS = 400;
export const ARCHIVED_KEEP_DAYS = 14;
/** Unread items older than this are archived automatically. */
export const UNREAD_MAX_HOURS = 72;
/** Room left under the 1 MiB record limit for the inbox JSON. */
export const INBOX_BYTE_BUDGET = 850_000;

export interface OpmlFeed { title: string; feedUrl: string; htmlUrl: string; category: string }

const decode = (value: string) => value.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&amp;/g, '&');

/** Feeds in an OPML document, with the title of the enclosing outline as category. Works without a DOM. */
export function parseOpml(xml: string): OpmlFeed[] {
  const feeds: OpmlFeed[] = [];
  const stack: string[] = [];
  const attr = (tag: string, name: string) => { const match = tag.match(new RegExp(`\\s${name}\\s*=\\s*("([^"]*)"|'([^']*)')`, 'i')); return match ? decode(match[2] ?? match[3] ?? '').trim() : ''; };
  for (const match of xml.matchAll(/<\/outline\s*>|<outline\b[^>]*?\/?>/gi)) {
    const tag = match[0];
    if (/^<\/outline/i.test(tag)) { stack.pop(); continue; }
    const feedUrl = attr(tag, 'xmlUrl');
    const title = attr(tag, 'title') || attr(tag, 'text');
    if (feedUrl && /^https?:\/\//i.test(feedUrl)) feeds.push({ title: title || feedUrl, feedUrl, htmlUrl: attr(tag, 'htmlUrl'), category: stack.filter(Boolean).at(-1) ?? 'Uncategorised' });
    if (!tag.endsWith('/>')) stack.push(feedUrl ? '' : title);
  }
  const seen = new Set<string>();
  return feeds.filter((feed) => { const key = feed.feedUrl.toLowerCase(); if (seen.has(key)) return false; seen.add(key); return true; });
}

export const subscriptionRecord = (feed: OpmlFeed): LifeRecord => ({
  id: newLifeId('record'), title: feed.title.slice(0, 300), status: 'Active', category: feed.category.slice(0, 200), recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
  values: { feedUrl: feed.feedUrl, htmlUrl: feed.htmlUrl, addedAt: new Date().toISOString() },
});

/** New subscriptions from an OPML file, skipping feed addresses already subscribed. */
export function importOpml(xml: string, existing: LifeRecord[]): { added: LifeRecord[]; skipped: number } {
  const have = new Set(existing.map((record) => (record.values.feedUrl ?? '').toLowerCase()));
  const feeds = parseOpml(xml);
  const added = feeds.filter((feed) => !have.has(feed.feedUrl.toLowerCase())).map(subscriptionRecord);
  return { added, skipped: feeds.length - added.length };
}

export const toOpml = (subscriptions: LifeRecord[]) => {
  const esc = (value: string) => value.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  const groups = new Map<string, LifeRecord[]>();
  for (const record of subscriptions) groups.set(record.category, [...(groups.get(record.category) ?? []), record]);
  return ['<?xml version="1.0" encoding="utf-8"?>', '<opml version="2.0">', '  <head><title>Modulo feeds</title></head>', '  <body>',
    ...[...groups].flatMap(([category, items]) => [`    <outline text="${esc(category)}" title="${esc(category)}">`,
      ...items.map((item) => `      <outline type="rss" text="${esc(item.title)}" title="${esc(item.title)}" xmlUrl="${esc(item.values.feedUrl ?? '')}"${item.values.htmlUrl ? ` htmlUrl="${esc(item.values.htmlUrl)}"` : ''}/>`), '    </outline>']),
    '  </body>', '</opml>'].join('\n');
};

// ── Merging synced items ───────────────────────────────────────────────────
const time = (record: LifeRecord) => { const parsed = Date.parse(record.values.publishedAt ?? ''); return Number.isFinite(parsed) ? parsed : Date.parse(record.values.syncedAt ?? '') || 0; };
const plain = (text: string) => text.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

/** Feed items as inbox records: the newest few per feed, summary shortened, labelled with the subscription. */
export function itemsFromFeed(subscription: LifeRecord, items: Record<string, string>[], syncedAt = new Date().toISOString()): LifeRecord[] {
  return items.map((item) => ({
    id: newLifeId('record'), title: (item.title || 'Untitled feed item').slice(0, 500), status: 'Unread', category: 'Article', recurrence: 'Once' as const, favorite: false, tags: [], checklist: [], log: [],
    values: { ...item, summary: plain(item.summary ?? '').slice(0, SUMMARY_CHARS), source: subscription.title, feedUrl: subscription.values.feedUrl ?? item.feedUrl ?? '',
      topic: subscription.category, externalId: item.externalId || item.url || `${subscription.values.feedUrl}#${item.title}`, syncedAt },
  })).sort((a, b) => time(b) - time(a)).slice(0, ITEMS_PER_FEED);
}

/** Slow-feed essays (marked by the server's triage, FeedTriage.java) stay unread for ten days. */
export const SLOW_UNREAD_MAX_HOURS = 240;

/** Archives unread items published (or, without a date, synced) more than 72 hours ago, 10 days for slow feeds. */
export function archiveStale(records: LifeRecord[], now = Date.now(), hours = UNREAD_MAX_HOURS): { records: LifeRecord[]; archived: number } {
  let archived = 0;
  const next = records.map((record) => {
    const cutoff = now - (record.values.velocity === 'slow' ? Math.max(hours, SLOW_UNREAD_MAX_HOURS) : hours) * 3_600_000;
    if (record.status !== 'Unread' || !time(record) || time(record) >= cutoff) return record;
    archived += 1;
    return { ...record, status: 'Archived', values: { ...record.values, autoArchivedAt: new Date(now).toISOString() } };
  });
  return { records: archived ? next : records, archived };
}

/**
 * Adds new items and keeps existing ones as they are (read, saved, archived). Then drops archived items
 * older than two weeks and, while the inbox is over its byte budget, the oldest unsaved items.
 */
export function mergeInbox(current: LifeRecord[], incoming: LifeRecord[], now = Date.now(), budget = INBOX_BYTE_BUDGET): { records: LifeRecord[]; added: number; dropped: number } {
  const known = new Set(current.map((record) => record.values.externalId).filter(Boolean));
  const fresh = incoming.filter((record) => !known.has(record.values.externalId));
  let records = archiveStale([...fresh, ...current], now).records;
  const before = records.length;
  const cutoff = now - ARCHIVED_KEEP_DAYS * 86_400_000;
  records = records.filter((record) => !(record.status === 'Archived' && time(record) && time(record) < cutoff));
  const size = (list: LifeRecord[]) => new TextEncoder().encode(JSON.stringify({ version: 1, records: list, occurrenceCompletions: [] })).length;
  if (size(records) > budget) {
    const keep = records.filter((record) => record.status === 'Saved' || record.favorite);
    const rest = records.filter((record) => !(record.status === 'Saved' || record.favorite)).sort((a, b) => time(b) - time(a));
    let low = 0; let high = rest.length;
    while (low < high) { const middle = Math.ceil((low + high) / 2); if (size([...keep, ...rest.slice(0, middle)]) <= budget) low = middle; else high = middle - 1; }
    const kept = new Set([...keep, ...rest.slice(0, low)]);
    records = records.filter((record) => kept.has(record));
  }
  return { records, added: fresh.filter((record) => records.includes(record)).length, dropped: before - records.length };
}

/** Runs `work` over the items with at most `limit` at a time. */
export async function eachLimited<T>(items: T[], limit: number, work: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => { while (next < items.length) { const item = items[next++]; await work(item); } }));
}
