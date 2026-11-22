import { describe, expect, it } from 'vitest';
import { STAGE_RHYTHMS, hasRhythm, rhythmReminder } from '../plugins/stageRhythms';

describe('stage rhythms', () => {
  const today = new Date(2026, 10, 22); // Sunday 22 Nov 2026
  const rhythm = (stage: string) => STAGE_RHYTHMS.find((item) => item.stage === stage)!;
  it('schedules awareness daily from today, exploration on Saturdays, maintenance on the 1st', () => {
    expect(rhythmReminder(rhythm('Awareness'), today)).toMatchObject({ date: '2026-11-22', recurrence: 'Daily', blockId: 'morning-prime' });
    expect(rhythmReminder(rhythm('Exploration'), today)).toMatchObject({ date: '2026-11-28', recurrence: 'Weekly' });
    expect(rhythmReminder(rhythm('Maintenance'), today)).toMatchObject({ date: '2026-12-01', recurrence: 'Monthly', blockId: 'ops-people' });
  });
  it('recognizes an existing rhythm reminder', () => {
    const reminder = rhythmReminder(rhythm('Awareness'), today);
    expect(hasRhythm([reminder], rhythm('Awareness'))).toBe(true);
    expect(hasRhythm([{ ...reminder, status: 'Dismissed' }], rhythm('Awareness'))).toBe(false);
    expect(hasRhythm([reminder], rhythm('Maintenance'))).toBe(false);
  });
});
