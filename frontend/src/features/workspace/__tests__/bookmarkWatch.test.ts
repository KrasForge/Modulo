import { describe, expect, it } from 'vitest';
import { applyWatchUpdates, desktopWatches, isWatched, serverChecks, setWatch } from '../bookmarkWatch';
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
});
