// Awareness and Maintenance helpers: how much each feed or newsletter is worth acting on, duplicate
// sources and how to merge them, and which saved pages need a link check or an archived copy.
import type { LifeRecord } from './lifeStore';
import type { Newsletter } from './awareness/model';
import type { Handoff } from './knowledgeFlow';

const canonical = (url: string | undefined) => { if (!url) return ''; try { const parsed = new URL(url); parsed.hash = ''; parsed.searchParams.forEach((_value, key) => { if (/^utm_|^(fbclid|gclid|ref)$/.test(key)) parsed.searchParams.delete(key); }); return parsed.href.replace(/\/$/, '').replace(/^http:/, 'https:'); } catch { return ''; } };
const host = (url: string | undefined) => { try { return new URL(url ?? '').hostname.replace(/^www\./, ''); } catch { return ''; } };

// ── Awareness: source signal score ─────────────────────────────────────────
export interface SourceScore { key: string; label: string; kind: 'Feed' | 'Newsletter'; seen: number; acted: number; rate: number; lastAt: string; hint?: string }

/**
 * Per feed (by feed address) and per newsletter sender: how many items arrived and how many you acted on
 * (saved, bookmarked, or handed to Exploration, Deep Research or Problem-Solving and not dropped).
 */
export function sourceScores({ feeds, newsletters, handoffs, bookmarks }: { feeds: LifeRecord[]; newsletters: Newsletter[]; handoffs: Handoff[]; bookmarks: LifeRecord[] }): SourceScore[] {
  const actedUrls = new Set([
    ...handoffs.filter((handoff) => handoff.from === 'Awareness' && handoff.status !== 'dropped').map((handoff) => canonical(handoff.url)),
    ...bookmarks.map((record) => canonical(record.values.url)),
  ].filter(Boolean));
  const scores = new Map<string, SourceScore>();
  const count = (key: string, label: string, kind: SourceScore['kind'], acted: boolean, at: string) => {
    const score = scores.get(key) ?? { key, label, kind, seen: 0, acted: 0, rate: 0, lastAt: '' };
    score.seen += 1; if (acted) score.acted += 1; if (at > score.lastAt) score.lastAt = at;
    scores.set(key, score);
  };
  for (const item of feeds) {
    const feed = item.values.feedUrl || item.values.feed || '';
    count(`feed:${feed || host(item.values.url)}`, item.values.source || host(feed) || host(item.values.url) || 'Unknown feed', 'Feed', item.status === 'Saved' || actedUrls.has(canonical(item.values.url)), item.values.publishedAt ?? '');
  }
  for (const item of newsletters) count(`newsletter:${item.sender.toLowerCase()}`, item.sender || 'Unknown sender', 'Newsletter', item.status === 'Saved' || actedUrls.has(canonical(item.url)), item.receivedAt);
  return [...scores.values()].map((score) => {
    const rate = score.seen ? score.acted / score.seen : 0;
    const hint = score.seen >= 10 && rate < 0.05 ? `Nothing acted on in ${score.seen} items: unsubscribe?` : score.seen >= 10 && rate >= 0.3 ? 'High signal: consider a watchlist for it' : undefined;
    return { ...score, rate, hint };
  }).sort((a, b) => a.rate - b.rate || b.seen - a.seen);
}

// ── Maintenance: duplicate sources ─────────────────────────────────────────
const doiKey = (value: string | undefined) => (value ?? '').toLowerCase().replace(/^https?:\/\/(dx\.)?doi\.org\//, '').replace(/^doi:\s*/, '').trim();
const titleKey = (record: LifeRecord) => `${record.title.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()}|${record.values.year ?? ''}`;

/** Groups of sources that are the same work: same DOI, same address, or same title and year. */
export function duplicateSources(sources: LifeRecord[]): LifeRecord[][] {
  const parent = sources.map((_, index) => index);
  const find = (index: number): number => (parent[index] === index ? index : (parent[index] = find(parent[index])));
  const seen = new Map<string, number>();
  sources.forEach((source, index) => {
    for (const key of [doiKey(source.values.doi) && `doi:${doiKey(source.values.doi)}`, canonical(source.values.url) && `url:${canonical(source.values.url)}`, source.title.trim().length > 12 && `title:${titleKey(source)}`]) {
      if (!key) continue;
      const first = seen.get(key);
      if (first === undefined) seen.set(key, index); else parent[find(index)] = find(first);
    }
  });
  const groups = new Map<number, LifeRecord[]>();
  sources.forEach((source, index) => groups.set(find(index), [...(groups.get(find(index)) ?? []), source]));
  return [...groups.values()].filter((group) => group.length > 1);
}

/** Keep the most complete record; fill its blanks from the others and remap claims that cited them. */
export function mergeSources(group: LifeRecord[], claims: LifeRecord[]): { kept: LifeRecord; removed: string[]; claims: LifeRecord[] } {
  const filled = (record: LifeRecord) => Object.values(record.values).filter((value) => value?.trim()).length + record.log.length + (record.status === 'Cited' ? 5 : 0);
  const [keep, ...rest] = [...group].sort((a, b) => filled(b) - filled(a));
  const values = { ...keep.values };
  for (const other of rest) for (const [key, value] of Object.entries(other.values)) if (value?.trim() && !values[key]?.trim()) values[key] = value;
  const kept: LifeRecord = { ...keep, values, tags: [...new Set([...keep.tags, ...rest.flatMap((item) => item.tags)])], log: [...keep.log, ...rest.flatMap((item) => item.log)], favorite: keep.favorite || rest.some((item) => item.favorite) };
  const removed = rest.map((item) => item.id);
  const aliases = new Set(rest.flatMap((item) => [item.id, item.values.citationKey, item.title].filter((ref): ref is string => Boolean(ref)).map((ref) => ref.toLowerCase())));
  const remapped = claims.map((claim) => {
    const refs = (claim.values.sourceIds ?? '').split(/[,\n]/).map((ref) => ref.trim()).filter(Boolean);
    if (!refs.some((ref) => aliases.has(ref.toLowerCase()))) return claim;
    const next = [...new Set(refs.map((ref) => (aliases.has(ref.toLowerCase()) ? kept.id : ref)))];
    return { ...claim, values: { ...claim.values, sourceIds: next.join(', ') } };
  });
  return { kept, removed, claims: remapped };
}

// ── Maintenance: link rot and archiving ────────────────────────────────────
export const LINK_RECHECK_DAYS = 30;
/** Saved pages whose link was never checked or not checked for a month. */
export function linksToCheck(records: LifeRecord[], now = Date.now()): LifeRecord[] {
  return records.filter((record) => canonical(record.values.url) && record.status !== 'Archived'
    && (!record.values.linkCheckedAt || now - Date.parse(record.values.linkCheckedAt) > LINK_RECHECK_DAYS * 86_400_000));
}
/** Important pages without an archived copy: sources cited by settled claims and favourite bookmarks. */
export function needsArchive(sources: LifeRecord[], bookmarks: LifeRecord[], claims: LifeRecord[]): LifeRecord[] {
  const cited = new Set(claims.filter((claim) => ['Supported', 'Accepted'].includes(claim.status)).flatMap((claim) => (claim.values.sourceIds ?? '').split(/[,\n]/).map((ref) => ref.trim().toLowerCase())));
  const important = [...sources.filter((source) => cited.has(source.id.toLowerCase()) || (source.values.citationKey && cited.has(source.values.citationKey.toLowerCase())) || source.status === 'Cited'), ...bookmarks.filter((bookmark) => bookmark.favorite)];
  return important.filter((record) => canonical(record.values.url) && !record.values.archiveFileId && record.values.linkStatus !== 'dead');
}
