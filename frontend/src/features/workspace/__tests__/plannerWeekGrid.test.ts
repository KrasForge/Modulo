import { describe, expect, it } from 'vitest';
import { daySegments, minutesOf, overlapLanes } from '../plannerDayUtils';

describe('week time grid helpers', () => {
  it('splits a range past midnight into two segments', () => {
    expect(daySegments('08:45', '11:45')).toEqual([[525, 705]]);
    expect(daySegments('23:00', '06:15')).toEqual([[0, 375], [1380, 1440]]);
    expect(minutesOf('13:45')).toBe(825);
  });

  it('puts overlapping entries side by side', () => {
    const lanes = overlapLanes([[600, 660], [630, 700], [720, 780]], (range) => range as [number, number]);
    expect(lanes.map(({ lane, lanes: count }) => [lane, count])).toEqual([[0, 2], [1, 2], [0, 1]]);
  });
});
