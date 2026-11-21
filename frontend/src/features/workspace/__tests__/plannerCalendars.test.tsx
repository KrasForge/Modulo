import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { PlannerCalendarSelect } from '../PlannerCalendars';
import { ALL_CALENDARS, NO_CALENDARS, blockAt, visiblePlannerEvents, type PlannerCalendars } from '../plannerCalendarEvents';
import type { LifeRecord } from '../lifeStore';

const record = (id: string, title: string, calendarName: string, calendarUrl: string, startsAt: string, endsAt = ''): LifeRecord => ({
  id, title, status: 'Synced', category: 'Event', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
  date: startsAt.slice(0, 10), values: { calendarName, calendarUrl, startsAt, endsAt, calendarColor: '#123456' },
} as unknown as LifeRecord);

const blocks = 'http://r/ik/blocks/'; const appts = 'http://r/ik/appts/';
const records = [
  record('1', 'Morning', '01 Time Blocks', blocks, '2026-11-24T06:15:00+01:00', '2026-11-24T08:45:00+01:00'),
  record('2', 'Dentist', '02 Appointments', appts, '2026-11-24T10:00:00+01:00', '2026-11-24T11:00:00+01:00'),
  record('3', 'Trip', '05 Events & Travel', 'http://r/ik/travel/', '2026-11-24'),
];

describe('Planner & Calendar calendars', () => {
  it('places an event in the block that covers its start time', () => {
    expect(blockAt('06:15')).toBe('morning-prime');
    expect(blockAt('10:00')).toBe('deep-work-a');
    expect(blockAt('16:30')).toBe('early-evening');
    expect(blockAt('23:30')).toBe('sleep');
    expect(blockAt('02:00')).toBe('sleep');
  });

  it('shows every calendar except the day blocks one under "All calendars"', () => {
    const all = visiblePlannerEvents(records, ALL_CALENDARS);
    expect(all.map((event) => event.title)).toEqual(['Trip', 'Dentist']);
    expect(all.find((event) => event.title === 'Dentist')).toMatchObject({ start: '10:00', end: '11:00', blockId: 'deep-work-a', allDay: false });
    expect(all.find((event) => event.title === 'Trip')).toMatchObject({ allDay: true, blockId: undefined });
  });

  it('shows one calendar, the day-blocks one included, or none', () => {
    expect(visiblePlannerEvents(records, blocks).map((event) => event.title)).toEqual(['Morning']);
    expect(visiblePlannerEvents(records, appts).map((event) => event.title)).toEqual(['Dentist']);
    expect(visiblePlannerEvents(records, NO_CALENDARS)).toEqual([]);
    expect(visiblePlannerEvents(records, ALL_CALENDARS, appts).map((event) => event.title)).toEqual(['Trip', 'Morning']);
  });

  it('renders the selector with every calendar and reports the choice', () => {
    const setSelection = vi.fn();
    const planner: PlannerCalendars = { enabled: true, selection: ALL_CALENDARS, setSelection, eventsOn: () => [],
      calendars: [{ url: blocks, name: '01 Time Blocks', color: '#f00' }, { url: appts, name: '02 Appointments', color: '#00f' }] };
    render(<PlannerCalendarSelect planner={planner} />);
    const trigger = screen.getByRole('combobox', { name: 'Calendar' });
    expect(trigger.textContent).toContain('All calendars');
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole('option', { name: /02 Appointments/ }));
    expect(setSelection).toHaveBeenCalledWith(appts);
  });

  it('hides the selector when CalDAV Sync is not enabled', () => {
    const { container } = render(<PlannerCalendarSelect planner={{ enabled: false, selection: ALL_CALENDARS, setSelection: vi.fn(), eventsOn: () => [], calendars: [] }} />);
    expect(container.textContent).toBe('');
  });
});

describe('stored calendar list', () => {
  it('lists calendars without events and adds ones only seen in events', async () => {
    const { mergeCalendars, parseStoredCalendars } = await import('../plannerCalendarEvents');
    const stored = parseStoredCalendars(JSON.stringify([
      { url: 'u5', name: '05 Events & Travel', color: '#51db1f' }, { url: 'u2', name: '02 Appointments' }, { bad: true },
    ]));
    const records = [{ id: 'r', title: 'X', values: { calendarUrl: 'u3', calendarName: '03 Social', calendarColor: '#3caa50' } }] as never;
    expect(mergeCalendars(stored, records).map((c) => c.name)).toEqual(['02 Appointments', '03 Social', '05 Events & Travel']);
    expect(parseStoredCalendars('not json')).toEqual([]);
  });
});
