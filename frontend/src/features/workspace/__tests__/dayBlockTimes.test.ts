import { describe, expect, it } from 'vitest';
import {
  DAY_BLOCKS, dayBlockIdFromLabel, dayBlockName, dayBlockPlanOf, dayBlockTimesOf, dayBlocksMarkdown,
  effectiveDayBlockTimes, emptyDayBlockPlan, replaceDayBlockPlan,
} from '../dayBlocks';

describe('day block names and per-day times', () => {
  it('uses colon labels without em-dashes', () => {
    expect(DAY_BLOCKS.map((block) => block.label)).toContain('Block 2: Morning Prime');
    expect(DAY_BLOCKS.every((block) => !block.label.includes('—'))).toBe(true);
    expect(dayBlockName(DAY_BLOCKS[1])).toBe('Morning Prime');
    expect(dayBlocksMarkdown()).not.toContain('—');
  });

  it('still reads notes and labels written with em-dashes', () => {
    const legacy = '## Day blocks\n\n### Block 3 — Deep Work A (08:45–11:45)\n- [ ] Ship it\n\n## Notes';
    expect(dayBlockPlanOf(legacy)['deep-work-a']).toEqual([{ text: 'Ship it', done: false }]);
    expect(dayBlockIdFromLabel('Block 6 — Ops & People')).toBe('ops-people');
    expect(dayBlockIdFromLabel('Block 6: Ops & People')).toBe('ops-people');
  });

  it('reads per-day times only where they differ from the defaults', () => {
    const body = '## Day blocks\n\n### Block 3: Deep Work A (09:00–12:00)\n\n### Block 4: Deep Work B (11:45–13:45)\n\n## Notes';
    expect(dayBlockTimesOf(body)).toEqual({ 'deep-work-a': { start: '09:00', end: '12:00' } });
    expect(effectiveDayBlockTimes(dayBlockTimesOf(body))['deep-work-b']).toEqual({ start: '11:45', end: '13:45' });
  });

  it('keeps a day’s times when its items change', () => {
    const plan = emptyDayBlockPlan();
    const withTime = replaceDayBlockPlan('## Plan: 2026-11-24\n\n## Notes', plan, { reset: { start: '14:00', end: '14:45' } });
    expect(withTime).toContain('### Block 5: Reset (14:00–14:45)');
    const withItem = replaceDayBlockPlan(withTime, { ...plan, reset: [{ text: 'Walk', done: false }] });
    expect(withItem).toContain('### Block 5: Reset (14:00–14:45)');
    expect(dayBlockPlanOf(withItem).reset).toEqual([{ text: 'Walk', done: false }]);
    expect(withItem.indexOf('## Day blocks')).toBeLessThan(withItem.indexOf('## Notes'));
  });
});
