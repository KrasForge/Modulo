/** Items of the first page, which is on screen while the rest is on its way, and of each later one. */
export interface PageSizes { first: number; rest: number }

/**
 * Loads a list page by page. `onFirst` gets the first page if more follow. A server that does not know
 * pages answers with everything at once, which counts as the only page.
 */
export async function allPages<T extends { id: number | string }>(
  load: (size: number, last?: T['id']) => Promise<T[]>, sizes: PageSizes, onFirst?: (page: T[]) => void,
): Promise<T[]> {
  const found = new Map<T['id'], T>();
  for (let size = sizes.first, last: T['id'] | undefined; ; size = sizes.rest) {
    const page = await load(size, last);
    if (!Array.isArray(page)) return [...found.values()];
    const before = found.size;
    for (const item of page) if (!found.has(item.id)) found.set(item.id, item);
    if (page.length !== size || found.size === before) return [...found.values()];
    if (last === undefined) onFirst?.(page);
    last = page[page.length - 1]!.id;
  }
}

// Each page has to be read in 180 ms with 100,000 notes; k6-tests/slo-gate.js asks for the same sizes.
export const NOTE_PAGES: PageSizes = { first: 100, rest: 300 };
export const LINK_PAGES: PageSizes = { first: 1000, rest: 1000 };
export const notePage = (size: number, before?: number) => `?limit=${size}${before === undefined ? '' : `&before=${before}`}`;
export const linkPage = (size: number, after?: string) => `?limit=${size}${after === undefined ? '' : `&after=${encodeURIComponent(after)}`}`;
