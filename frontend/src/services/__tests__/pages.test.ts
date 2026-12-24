import { describe, expect, it, vi } from 'vitest';
import { allPages, linkPage, notePage } from '../pages';

const items = (from: number, count: number) => Array.from({ length: count }, (_, i) => ({ id: from - i }));
const server = (all: { id: number }[]) => vi.fn(async (size: number, before?: number) =>
  all.filter(item => before === undefined || item.id < before).slice(0, size));

describe('allPages', () => {
  it('shows the first page and returns every item once', async () => {
    const load = server(items(24, 24)); const first = vi.fn();
    expect(await allPages(load, { first: 5, rest: 10 }, first)).toEqual(items(24, 24));
    expect(load.mock.calls).toEqual([[5, undefined], [10, 20], [10, 10]]);
    expect(first.mock.calls).toEqual([[items(24, 5)]]);
  });
  it('needs one request for a small list, and shows no part of it', async () => {
    const load = server(items(4, 4)); const first = vi.fn();
    expect(await allPages(load, { first: 5, rest: 10 }, first)).toHaveLength(4);
    expect(load).toHaveBeenCalledTimes(1); expect(first).not.toHaveBeenCalled();
  });
  it.each([5, 12])('ends with a server that always answers with all %i items', async count => {
    const load = vi.fn(async () => items(count, count));
    expect(await allPages(load, { first: 5, rest: 5 })).toHaveLength(count);
    expect(load.mock.calls.length).toBeLessThan(3);
  });
  it('fails as a whole if a later page fails', async () => {
    const load = vi.fn(async (_size: number, before?: number) => { if (before) throw new Error('gone'); return items(9, 5); });
    await expect(allPages(load, { first: 5, rest: 5 })).rejects.toThrow('gone');
  });
  it('writes the addresses', () => {
    expect([notePage(100), notePage(1000, 7), linkPage(5000, 'a b')]).toEqual(['?limit=100', '?limit=1000&before=7', '?limit=5000&after=a%20b']);
  });
});
