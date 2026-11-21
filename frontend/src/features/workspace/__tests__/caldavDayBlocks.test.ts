import { describe, expect, it } from 'vitest';
import { blockOccurrencesOn, findDayBlockMismatches, itemsFromDescription, itemsToDescription, localTime, matchDayBlock, type CalendarInstance } from '../caldavDayBlocks';

const blocks = '01 Time Blocks';
function series(title: string, href: string, days: string[], start: string, end: string, calendarName = blocks): CalendarInstance[] {
  return days.map((day) => ({ title, href, etag: `"${href}"`, calendarName, recurring: 'true',
    startsAt: `${day}T${start}:00+01:00`, endsAt: `${day}T${end}:00+01:00` }));
}
const week = ['2026-11-23', '2026-11-24', '2026-11-25', '2026-11-26', '2026-11-27'];

describe('caldav day blocks', () => {
  it('maps calendar titles to Modulo day blocks', () => {
    expect(matchDayBlock('Morning')?.id).toBe('morning-prime');
    expect(matchDayBlock('Block 3 — Deep Work A')?.id).toBe('deep-work-a');
    expect(matchDayBlock('Block 3: Deep Work A')?.id).toBe('deep-work-a');
    expect(matchDayBlock('Ops & People')?.id).toBe('ops-people');
    expect(matchDayBlock('ops and people')?.id).toBe('ops-people');
    expect(matchDayBlock('Wind down')?.id).toBe('wind-down');
    expect(matchDayBlock('Pre-sleep')).toBeUndefined();
    expect(matchDayBlock('Weekend Open Block')).toBeUndefined();
    expect(matchDayBlock('Commute & Reset')).toBeUndefined();
  });

  it('reads the local time of an offset date-time', () => {
    expect(localTime('2026-11-23T06:15:00+01:00')).toBe('06:15');
    expect(localTime('2026-11-23')).toBeUndefined();
  });

  it('reports series whose usual future times differ from Modulo', () => {
    const events = [
      ...series('Morning', 'm', week, '08:30', '10:00'),
      ...series('Deep Work A', 'a', week, '08:45', '11:45'),
      ...series('Reset', 'r', week, '13:00', '14:30'),
      ...series('Pre-sleep', 'p', week, '23:00', '00:00'),
      ...series('Weekend Open Block', 'w', ['2026-11-28'], '10:00', '14:00'),
      ...series('Morning', 'other-calendar', week, '07:00', '08:00', '03 Social'),
      ...series('Ops & People', 'past', ['2026-11-01'], '17:30', '19:00'),
    ];
    // A one-off exception on one day does not hide that the series is right.
    events.push({ ...events.find((e) => e.href === 'a')!, startsAt: '2026-11-25T09:30:00+01:00' });
    const result = findDayBlockMismatches(events, '2026-11-22');
    expect(result.map((m) => [m.title, m.current, m.target])).toEqual([
      ['Morning', { start: '08:30', end: '10:00' }, { start: '06:15', end: '08:45' }],
      ['Reset', { start: '13:00', end: '14:30' }, { start: '13:45', end: '14:30' }],
    ]);
    expect(result[0]).toMatchObject({ href: 'm', etag: '"m"', blockId: 'morning-prime' });
  });

  it('ignores single events and instances before today', () => {
    const single = { ...series('Morning', 's', ['2026-11-23'], '08:30', '10:00')[0], recurring: 'false' };
    expect(findDayBlockMismatches([single], '2026-11-22')).toEqual([]);
    expect(findDayBlockMismatches(series('Morning', 'm', ['2026-11-20'], '08:30', '10:00'), '2026-11-22')).toEqual([]);
  });

  it('finds a day’s block occurrences in the chosen calendar', () => {
    const blocksUrl = 'http://radicale.zt/ik/blocks/';
    const events = [
      ...series('Morning', 'm', ['2026-11-24'], '06:15', '08:45').map((e) => ({ ...e, calendarUrl: blocksUrl, recurrenceId: '2026-11-24T06:15:00+01:00' })),
      ...series('Reset', 'r-other', ['2026-11-24'], '13:45', '14:30', 'My Blocks').map((e) => ({ ...e, calendarUrl: 'http://radicale.zt/ik/mine/' })),
      ...series('Reset', 'r', ['2026-11-25'], '13:45', '14:30').map((e) => ({ ...e, calendarUrl: blocksUrl })),
    ];
    const byUrl = blockOccurrencesOn(events, '2026-11-24', blocksUrl);
    expect(Object.keys(byUrl)).toEqual(['morning-prime']);
    expect(byUrl['morning-prime']).toMatchObject({ href: 'm', recurrenceId: '2026-11-24T06:15:00+01:00' });
    expect(Object.keys(blockOccurrencesOn(events, '2026-11-24', 'http://radicale.zt/ik/mine/'))).toEqual(['reset']);
    expect(Object.keys(blockOccurrencesOn(events, '2026-11-24'))).toEqual(['morning-prime']);
  });

  it('writes items as a checklist description and reads them back', () => {
    const items = [{ text: 'Gym', done: true }, { text: 'Prep: breakfast', done: false }];
    expect(itemsToDescription(items)).toBe('[x] Gym\n[ ] Prep: breakfast');
    expect(itemsFromDescription(itemsToDescription(items))).toEqual(items);
    expect(itemsFromDescription('Notes\n- [ ] Call\n* [X] Done')).toEqual([{ text: 'Call', done: false }, { text: 'Done', done: true }]);
  });

  it('checks only the chosen day-blocks calendar when one is set', () => {
    const events = series('Morning', 'm', week, '08:30', '10:00', 'Personal').map((e) => ({ ...e, calendarUrl: 'u1' }));
    expect(findDayBlockMismatches(events, '2026-11-22')).toEqual([]);
    expect(findDayBlockMismatches(events, '2026-11-22', 'u1')).toHaveLength(1);
  });
});
