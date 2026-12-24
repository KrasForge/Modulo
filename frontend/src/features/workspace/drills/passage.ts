/** A stretch of a note, with what stood around it, so that it is found again after the note was edited. */
export interface Passage { start: number; quote: string; before: string; after: string }
export interface Range { start: number; end: number }
/** `changed`: the text is no longer there. The range is then what stands in its place, or null. */
export type Located = { state: 'same'; range: Range } | { state: 'changed'; range: Range | null };

const CONTEXT = 60;

export const passageAt = (text: string, start: number, end: number): Passage =>
  ({ start, quote: text.slice(start, end), before: text.slice(Math.max(0, start - CONTEXT), start), after: text.slice(end, end + CONTEXT) });

/** How many characters agree, read away from the passage. */
function agreeing(a: string, b: string, backwards: boolean): number {
  let count = 0;
  while (count < a.length && count < b.length
    && (backwards ? a[a.length - 1 - count] === b[b.length - 1 - count] : a[count] === b[count])) count++;
  return count;
}

export function locate(text: string, passage: Passage): Located {
  const { start, quote, before, after } = passage;
  let best: { range: Range; score: number } | null = null;
  for (let at = quote ? text.indexOf(quote) : -1; at >= 0; at = text.indexOf(quote, at + 1)) {
    const end = at + quote.length;
    const score = agreeing(text.slice(Math.max(0, at - CONTEXT), at), before, true) + agreeing(text.slice(end, end + CONTEXT), after, false);
    if (!best || score > best.score || (score === best.score && Math.abs(at - start) < Math.abs(best.range.start - start))) best = { range: { start: at, end }, score };
  }
  if (best) return { state: 'same', range: best.range };
  // Between what stood before and after it. Without either of them nobody can say where it was.
  const from = before.trim() ? text.indexOf(before) : 0;
  if (from < 0) return { state: 'changed', range: null };
  const begin = from + before.length;
  const end = after.trim() ? text.indexOf(after, begin) : text.length;
  return { state: 'changed', range: end > begin ? { start: begin, end } : null };
}

export const notePath = (noteId: number, range: Range | null): string =>
  `/app/notes?note=${noteId}${range ? `&passage=${range.start}-${range.end}` : ''}`;

/** `120-164` from an address, or null. */
export function readRange(value: string | null): Range | null {
  const [, start, end] = /^(\d{1,9})-(\d{1,9})$/.exec(value ?? '') ?? [];
  return start !== undefined && Number(end) > Number(start) ? { start: Number(start), end: Number(end) } : null;
}
