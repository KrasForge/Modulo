import { describe, expect, it } from 'vitest';
import { applyWatchUpdates, desktopWatches, isWatched, newWatchedPage, serverChecks, setWatch, stripCopiedWatches, watchCopies } from '../bookmarkWatch';
import type { LifeRecord } from '../lifeStore';

const bookmark = (values: Record<string, string> = { url: 'https://example.org/page' }): LifeRecord => ({
  id: 'b1', title: 'Example', status: 'Reading', category: 'Web page', recurrence: 'Once', favorite: false, tags: [], values, checklist: [], log: [],
});

describe('watching bookmarks for changes', () => {
  it('starts, checks and stops a watch without touching the read-queue status', () => {
    const watched = setWatch(bookmark(), 'start');
    expect(isWatched(watched)).toBe(true);
    expect(watched.values).toMatchObject({ watchState: 'Active', frequencyMinutes: '60' });
    expect(serverChecks([watched, bookmark({ url: 'https://other.org' })]).map((item) => item.url)).toEqual(['https://example.org/page']);
    const [changed] = applyWatchUpdates([watched], [{ id: 'b1', status: 'Changed', changeSummary: '2 added lines', addedLines: ['New price'] }]);
    expect(changed.status).toBe('Reading');
    expect(changed.values).toMatchObject({ watchState: 'Changed', changeSummary: '2 added lines', addedLines: '["New price"]' });
    expect(desktopWatches([changed])[0]).toMatchObject({ status: 'Changed', addedLines: ['New price'], frequencyMinutes: 60 });
    expect(setWatch(changed, 'seen').values.watchState).toBe('Active');
    const stopped = setWatch(changed, 'stop');
    expect(isWatched(stopped)).toBe(false);
    expect(stopped.values).toEqual({ url: 'https://example.org/page' });
  });
  it('skips paused watches in server checks', () => {
    expect(serverChecks([setWatch(setWatch(bookmark(), 'start'), 'pause')])).toEqual([]);
  });

  it('moves watches off bookmarks in two idempotent steps, dropping watch-only bookmarks', () => {
    const reading = { ...applyWatchUpdates([setWatch(bookmark({ url: 'https://example.org/page', whySaved: 'Pricing' }), 'start')], [{ id: 'b1', status: 'Changed', changeSummary: '3 lines changed', lastHash: 'h' }])[0] };
    const watchOnly = { ...setWatch(bookmark({ url: 'https://example.org/docs' }), 'start'), id: 'b2', status: 'Inbox' };
    const plain = { ...bookmark(), id: 'b3' };
    const copies = watchCopies([reading, watchOnly, plain], []);
    expect(copies.map((copy) => [copy.values.sourceBookmarkId, copy.values.watchState, copy.values.url])).toEqual([['b1', 'Changed', 'https://example.org/page'], ['b2', 'Active', 'https://example.org/docs']]);
    expect(copies[0].values.changeSummary).toBe('3 lines changed');
    expect(watchCopies([reading, watchOnly], copies)).toEqual([]);
    const stripped = stripCopiedWatches([reading, watchOnly, plain], copies);
    expect(stripped.changed).toBe(true);
    expect(stripped.records.map((record) => record.id)).toEqual(['b1', 'b3']);
    expect(stripped.records[0].values).toEqual({ url: 'https://example.org/page', whySaved: 'Pricing' });
    expect(stripCopiedWatches(stripped.records, copies).changed).toBe(false);
    // Without a copy nothing is stripped.
    expect(stripCopiedWatches([watchOnly], []).changed).toBe(false);
  });

  it('creates a watched page with the watch started', () => {
    const page = newWatchedPage('https://example.org/cfp', 'CFP', 1440, '#deadline');
    expect(isWatched(page)).toBe(true);
    expect(page.values).toMatchObject({ frequencyMinutes: '1440', selector: '#deadline', watchState: 'Active' });
  });
});
