// CalDAV calendars inside Planner & Calendar: which calendar's events to show (a setting stored on
// the server, shared with every device) and the visible events per day. The day-blocks calendar is
// left out of "All calendars" because its events are already the Planner's day blocks.
import { useMemo } from 'react';
import { usePlugins } from './plugins/PluginProvider';
import { useLifeCollection } from './useLifeCollection';
import { CALDAV_SYNC_PLUGIN_ID } from './selfHostedTools';
import { recordInstance, useSelfHostedSetting } from './dayBlockEditor';
import { inBlocksCalendar, localTime } from './caldavDayBlocks';
import { DAY_BLOCKS, type DayBlockId } from './dayBlocks';
import type { LifeRecord } from './lifeStore';

export const ALL_CALENDARS = 'all';
export const NO_CALENDARS = 'none';

export interface PlannerCalendar { url: string; name: string; color: string }
export interface PlannerEvent {
  id: string; title: string; date: string; start?: string; end?: string; allDay: boolean;
  color: string; calendarName: string; calendarUrl: string; blockId?: DayBlockId; location: string;
}

/** The default block whose time range contains {@code time} ("HH:MM"); Sleep wraps past midnight. */
export function blockAt(time: string): DayBlockId | undefined {
  return DAY_BLOCKS.find((block) => block.start < block.end
    ? time >= block.start && time < block.end
    : time >= block.start || time < block.end)?.id;
}

export function plannerEvent(record: LifeRecord): PlannerEvent {
  const v = record.values;
  const start = localTime(v.startsAt || ''); const end = localTime(v.endsAt || '');
  return {
    id: record.id, title: record.title, date: (v.startsAt || record.date || '').slice(0, 10), start, end, allDay: !start,
    color: v.calendarColor || '', calendarName: v.calendarName || '', calendarUrl: v.calendarUrl || '',
    blockId: start ? blockAt(start) : undefined, location: v.location || '',
  };
}

/** Events of the selected calendar(s), filtered exactly like the Planner shows them. */
export function visiblePlannerEvents(records: LifeRecord[], selection: string, blocksCalendar?: string): PlannerEvent[] {
  if (selection === NO_CALENDARS) return [];
  return records
    .filter((record) => selection === ALL_CALENDARS
      ? !inBlocksCalendar(recordInstance(record), blocksCalendar || undefined)
      : record.values.calendarUrl === selection)
    .map(plannerEvent)
    .sort((a, b) => (a.start ?? '').localeCompare(b.start ?? ''));
}

export interface PlannerCalendars {
  enabled: boolean;
  calendars: PlannerCalendar[];
  selection: string;
  setSelection: (value: string) => void;
  eventsOn: (date: string) => PlannerEvent[];
}

export function usePlannerCalendars(): PlannerCalendars {
  const { isEnabled } = usePlugins();
  const enabled = isEnabled(CALDAV_SYNC_PLUGIN_ID);
  const [collection] = useLifeCollection(CALDAV_SYNC_PLUGIN_ID);
  const [selection, setSelection] = useSelfHostedSetting('plannerCalendar', ALL_CALENDARS);
  const [blocksCalendar] = useSelfHostedSetting('caldavBlocksCalendar');
  const calendars = useMemo(() => {
    const byUrl = new Map<string, PlannerCalendar>();
    for (const record of collection.records) {
      const url = record.values.calendarUrl;
      if (url && !byUrl.has(url)) byUrl.set(url, { url, name: record.values.calendarName || url, color: record.values.calendarColor || '' });
    }
    return [...byUrl.values()].sort((a, b) => a.name.localeCompare(b.name));
  }, [collection.records]);
  const byDate = useMemo(() => {
    const map = new Map<string, PlannerEvent[]>();
    if (!enabled) return map;
    for (const event of visiblePlannerEvents(collection.records, selection, blocksCalendar)) {
      const list = map.get(event.date) ?? [];
      list.push(event);
      map.set(event.date, list);
    }
    return map;
  }, [enabled, collection.records, selection, blocksCalendar]);
  return { enabled, calendars, selection, setSelection, eventsOn: (date: string) => byDate.get(date) ?? [] };
}

