// Maintenance helpers: duplicate sources and how to merge them, and which saved pages need a link
// check or an archived copy.
import type { LifeRecord } from './lifeStore';

const canonical = (url: string | undefined) => { if (!url) return ''; try { const parsed = new URL(url); parsed.hash = ''; parsed.searchParams.forEach((_value, key) => { if (/^utm_|^(fbclid|gclid|ref)$/.test(key)) parsed.searchParams.delete(key); }); return parsed.href.replace(/\/$/, '').replace(/^http:/, 'https:'); } catch { return ''; } };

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
