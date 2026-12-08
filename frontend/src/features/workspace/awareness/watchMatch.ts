// How a watchlist keyword matches text. The server's triage uses the same rules (backend WatchTerms.java);
// change both together. Whole words only ("Vite" is not in "invite"), with an optional plural or possessive s.
// - A single capitalised word needs a capital in the text: "React" does not match "react to".
// - A single all-caps word must be all caps: "SPICE" does not match "spice".
// - Lowercase words and phrases ignore case. A trailing * matches word beginnings: "Gewerbe*" finds "Gewerbesteuer".
import { decodeEntities } from './dedupe';

export interface Range { start: number; end: number }
interface Matcher { pattern: RegExp; needsCapital: boolean }

const cache = new Map<string, Matcher | null>();
function matcher(term: string): Matcher | null {
  const known = cache.get(term);
  if (known !== undefined) return known;
  const raw = term.trim();
  const open = raw.endsWith('*');
  const core = open ? raw.slice(0, -1).trim() : raw;
  let result: Matcher | null = null;
  if (core) {
    const single = !/\s/.test(core);
    const allCaps = single && /\p{Lu}.*\p{Lu}/u.test(core) && !/\p{Ll}/u.test(core);
    const body = core.split(/\s+/).map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&')).join('\\s+');
    const tail = open ? '[\\p{L}\\p{N}_]*' : "(?:['’]?s)?(?![\\p{L}\\p{N}_])";
    result = { pattern: new RegExp(`(?<![\\p{L}\\p{N}_])${body}${tail}`, allCaps ? 'gu' : 'giu'), needsCapital: single && !allCaps && /^\p{Lu}/u.test(core) };
  }
  cache.set(term, result);
  return result;
}

/** Where a keyword occurs in a text. */
export function termRanges(term: string, text: string): Range[] {
  const found = matcher(term);
  if (!found) return [];
  return [...text.matchAll(found.pattern)]
    .filter((match) => !found.needsCapital || /^\p{Lu}/u.test(match[0]))
    .map((match) => ({ start: match.index ?? 0, end: (match.index ?? 0) + match[0].length }));
}

/** Feed text as it is shown and searched: no markup, entities decoded, single spaces. */
export const readable = (text: string) => decodeEntities(text.replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();

/** The text cut into plain and highlighted pieces, overlapping keywords merged. */
export function highlight(text: string, terms: string[]): { text: string; hit: boolean }[] {
  const ranges = terms.flatMap((term) => termRanges(term, text)).sort((a, b) => a.start - b.start);
  const pieces: { text: string; hit: boolean }[] = [];
  let at = 0;
  for (const range of ranges) {
    if (range.end <= at) continue;
    const start = Math.max(at, range.start);
    if (start > at) pieces.push({ text: text.slice(at, start), hit: false });
    pieces.push({ text: text.slice(start, range.end), hit: true });
    at = range.end;
  }
  if (at < text.length) pieces.push({ text: text.slice(at), hit: false });
  return pieces;
}

/** A passage of the body around the first keyword, or its beginning when the keyword is only in the title. */
export function excerpt(body: string, terms: string[], length = 220): string {
  const text = readable(body);
  if (text.length <= length) return text;
  const first = Math.min(...terms.flatMap((term) => termRanges(term, text).map((range) => range.start)), text.length);
  const centre = first === text.length ? 0 : first;
  let start = Math.max(0, Math.min(centre - Math.round(length / 3), text.length - length));
  if (start > 0) { const space = text.indexOf(' ', start); if (space >= 0 && space < centre) start = space + 1; }
  const end = Math.min(text.length, start + length);
  return `${start > 0 ? '… ' : ''}${text.slice(start, end).trim()}${end < text.length ? ' …' : ''}`;
}
