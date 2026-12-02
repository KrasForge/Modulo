import { describe, expect, it } from 'vitest';
import type { Signal, Story } from '../model';
import { briefingCutoff, isCurrent } from '../triage';

const story = (key: string, signal: Partial<Signal>): Story => ({ key, revision: key, title: key, signals: [{
  id: key, source: 'Feeds', title: key, body: '', url: '', date: '', route: 'feeds-reading-inbox', ...signal }] });

describe('briefing day window', () => {
  it('keeps the 24 hours before the newest synced feed item', () => {
    const fresh = story('fresh', { ingestedAt: '2026-12-02T05:00:00Z' });
    const late = story('late', { ingestedAt: '2026-12-01T06:00:00Z' });
    const old = story('old', { ingestedAt: '2026-11-30T05:00:00Z' });
    const cutoff = briefingCutoff([fresh, late, old]);
    expect([fresh, late, old].map((item) => isCurrent(item, cutoff))).toEqual([true, true, false]);
  });
  it('falls back to the publish date and always keeps newsletters and undated items', () => {
    const cutoff = briefingCutoff([story('fresh', { date: 'Wed, 02 Dec 2026 05:00:00 +0000' })]);
    expect(isCurrent(story('old', { date: 'Sun, 29 Nov 2026 05:00:00 +0000' }), cutoff)).toBe(false);
    expect(isCurrent(story('mail', { source: 'Newsletters', date: '2026-11-01' }), cutoff)).toBe(true);
    expect(isCurrent(story('undated', {}), cutoff)).toBe(true);
    expect(briefingCutoff([])).toBe(0);
  });
});
