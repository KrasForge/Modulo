// One day's blocks, shared by the Planner and the CalDAV Agenda so both always show the same thing.
// Items live in the day's note (as before) and are mirrored into that day's block occurrence in the
// time-block calendar. Times come from that occurrence when there is one, else from the note.
import { useMemo } from 'react';
import { caldavServer } from '@/platform';
import type { WorkspaceData } from './useCoreWorkspace';
import {
  DAY_BLOCKS, dayBlockPlanOf, dayBlockTimesOf, effectiveDayBlockTimes, replaceDayBlockPlan,
  type DayBlockId, type DayBlockItem, type DayBlockPlan, type DayBlockTimes,
} from './dayBlocks';
import { addDays, dailyTemplate, findDailyNote } from './planner';
import { blockOccurrencesOn, itemsToDescription, localTime, type CalendarInstance } from './caldavDayBlocks';
import type { LifeRecord } from './lifeStore';
import { useLifeCollection } from './useLifeCollection';
import { useServerWorkspaceStore } from './useWorkspaceStore';
import { CALDAV_SYNC_PLUGIN_ID } from './selfHostedTools';

export const CALDAV_ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone || 'Europe/Berlin';
const SETTINGS_KEY = 'modulo-self-hosted-settings-v1';
type Settings = Record<string, string>;

function parseSettings(value: unknown): Settings {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value as Record<string, unknown>).flatMap(([key, raw]) =>
    typeof raw === 'string' ? [[key, raw]] : []));
}

/** A string setting of the self-hosted tools, stored on the server. */
export function useSelfHostedSetting(key: string, initial = ''): [string, (value: string) => void] {
  const [settings, setSettings] = useServerWorkspaceStore(
    'self-hosted-settings', 'settings', 'modulo.workspace.self-hosted.settings', {}, parseSettings, SETTINGS_KEY,
    'Self-hosted tool settings',
  );
  const update = (next: string) => { setSettings((current) => ({ ...current, [key]: next })); };
  return [settings[key] || initial, update];
}

/** A synced CalDAV record (see the caldav-sync plugin) as a calendar instance. */
export function recordInstance(record: LifeRecord): CalendarInstance & { writable: string; location: string } {
  const v = record.values;
  return {
    title: record.title, startsAt: v.startsAt || '', endsAt: v.endsAt || '', recurring: v.recurring || 'false',
    href: v.href || '', etag: v.etag || '', calendarName: v.calendarName || '', calendarUrl: v.calendarUrl || '',
    uid: v.uid, recurrenceId: v.recurrenceId || '', remoteId: v.remoteId, description: v.description || '',
    writable: v.writable || 'true', location: v.location || '',
  };
}

export interface DayBlockEditor {
  plan: DayBlockPlan;
  /** Effective times for every block on this day. */
  times: Record<DayBlockId, { start: string; end: string }>;
  /** The day's occurrence of a block in the time-block calendar, if synced. */
  occurrences: Partial<Record<DayBlockId, CalendarInstance>>;
  setItems: (blockId: DayBlockId, items: DayBlockItem[]) => Promise<void>;
  setTime: (blockId: DayBlockId, start: string, end: string) => Promise<void>;
}

/** Note times, overridden by the block's occurrence in the time-block calendar when there is one. */
function mergeBlockTimes(noteTimes: DayBlockTimes, occurrences: Partial<Record<DayBlockId, CalendarInstance>>): DayBlockTimes {
  const merged: DayBlockTimes = { ...noteTimes };
  for (const block of DAY_BLOCKS) {
    const occurrence = occurrences[block.id];
    const start = occurrence && localTime(occurrence.startsAt); const end = occurrence && localTime(occurrence.endsAt);
    if (start && end) merged[block.id] = { start, end };
  }
  return merged;
}

/** Effective block times and note items for several days (the week view), same rules as the day editor. */
export function useBlocksForDates(data: WorkspaceData | undefined, dates: string[]): Record<string, { times: Record<DayBlockId, { start: string; end: string }>; plan: DayBlockPlan }> {
  const [collection] = useLifeCollection(CALDAV_SYNC_PLUGIN_ID);
  const [blocksCalendar] = useSelfHostedSetting('caldavBlocksCalendar');
  const instances = useMemo(() => collection.records.map(recordInstance), [collection.records]);
  return useMemo(() => Object.fromEntries(dates.map((date) => {
    const note = data ? findDailyNote(data.notes, date) : undefined;
    const body = note?.markdownContent ?? note?.content ?? '';
    const occurrences = blockOccurrencesOn(instances, date, blocksCalendar || undefined);
    return [date, { times: effectiveDayBlockTimes(mergeBlockTimes(dayBlockTimesOf(body), occurrences)), plan: dayBlockPlanOf(body) }];
  })), [data, dates, instances, blocksCalendar]);
}

export function useDayBlockEditor(data: WorkspaceData | undefined, date: string, onError?: (message: string) => void): DayBlockEditor {
  const [collection, persist] = useLifeCollection(CALDAV_SYNC_PLUGIN_ID);
  const [blocksCalendar] = useSelfHostedSetting('caldavBlocksCalendar');
  const note = data ? findDailyNote(data.notes, date) : undefined;
  const body = note?.markdownContent ?? note?.content ?? '';
  const plan = useMemo(() => dayBlockPlanOf(body), [body]);
  const noteTimes = useMemo(() => dayBlockTimesOf(body), [body]);
  const instances = useMemo(() => collection.records.map(recordInstance), [collection.records]);
  const occurrences = useMemo(() => blockOccurrencesOn(instances, date, blocksCalendar || undefined), [instances, date, blocksCalendar]);
  const overrides = useMemo(() => mergeBlockTimes(noteTimes, occurrences), [noteTimes, occurrences]);
  const times = useMemo(() => effectiveDayBlockTimes(overrides), [overrides]);

  const writeNote = async (nextPlan: DayBlockPlan, nextTimes: DayBlockTimes) => {
    if (!data) return;
    const existing = findDailyNote(data.notes, date) ?? await data.createNote(date, dailyTemplate(date));
    if (!existing) return;
    const current = existing.markdownContent ?? existing.content ?? dailyTemplate(date);
    const next = replaceDayBlockPlan(current, nextPlan, nextTimes);
    await data.updateNote(existing.id, { content: next, markdownContent: next });
  };

  const mirror = async (blockId: DayBlockId, fields: { startsAt?: string; endsAt?: string; description?: string }) => {
    const occurrence = occurrences[blockId] as (CalendarInstance & { writable?: string; location?: string }) | undefined;
    if (!occurrence || occurrence.writable === 'false') return;
    try {
      const result = occurrence.recurring === 'true' && occurrence.recurrenceId
        ? await caldavServer.saveInstance({ href: occurrence.href, etag: occurrence.etag, recurrenceId: occurrence.recurrenceId, ...fields, timezone: CALDAV_ZONE })
        : await caldavServer.save({ href: occurrence.href, etag: occurrence.etag, title: occurrence.title, startsAt: fields.startsAt ?? occurrence.startsAt,
          endsAt: fields.endsAt ?? occurrence.endsAt, description: fields.description ?? occurrence.description, location: occurrence.location, timezone: CALDAV_ZONE });
      // Every occurrence of the resource now has the new ETag; this occurrence also its new fields.
      persist((current) => ({ ...current, records: current.records.map((record) => {
        if (record.values.href !== occurrence.href) return record;
        const values: Record<string, string> = { ...record.values, etag: result.etag || record.values.etag };
        if (record.values.remoteId === occurrence.remoteId) {
          if (fields.startsAt) values.startsAt = fields.startsAt;
          if (fields.endsAt) values.endsAt = fields.endsAt;
          if (fields.description !== undefined) values.description = fields.description;
        }
        return { ...record, values };
      }) }));
    } catch (failure) {
      onError?.(failure instanceof Error ? failure.message : 'The calendar could not be updated.');
    }
  };

  const setItems = async (blockId: DayBlockId, items: DayBlockItem[]) => {
    await writeNote({ ...plan, [blockId]: items }, overrides);
    await mirror(blockId, { description: itemsToDescription(items) });
  };

  const setTime = async (blockId: DayBlockId, start: string, end: string) => {
    await writeNote(plan, { ...overrides, [blockId]: { start, end } });
    const endDate = end <= start ? addDays(date, 1) : date;
    await mirror(blockId, { startsAt: `${date}T${start}`, endsAt: `${endDate}T${end}` });
  };

  return { plan, times, occurrences, setItems, setTime };
}
