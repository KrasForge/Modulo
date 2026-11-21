import { DAY_BLOCKS, type DayBlockDefinition, type DayBlockId, type DayBlockItem } from './dayBlocks';

/** The fields of a synced CalDAV event that the day-block check needs. */
export interface CalendarInstance {
  title: string; startsAt: string; endsAt: string; recurring: string; href: string; etag: string;
  calendarName: string; calendarUrl?: string; uid?: string; recurrenceId?: string; remoteId?: string; description?: string;
}

export interface DayBlockMismatch {
  href: string; etag: string; title: string; blockId: DayBlockId; blockLabel: string;
  current: { start: string; end: string }; target: { start: string; end: string };
}

const TIME_BLOCK_CALENDAR = /time\s*-?\s*blocks?/i;

function normalize(text: string): string {
  return text.toLowerCase()
    .replace(/^block\s*\d+\s*[:—–-]\s*/, '')
    .replace(/[–—]/g, '-')
    .replace(/\band\b/g, '&')
    .replace(/\s*&\s*/g, ' & ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ALIASES: Record<string, DayBlockId> = {
  morning: 'morning-prime',
  'wind down': 'wind-down',
  ops: 'ops-people',
};

/** Maps a calendar event title to a Modulo day block, by its name without the "Block N —" prefix. */
export function matchDayBlock(title: string): DayBlockDefinition | undefined {
  const name = normalize(title);
  const direct = DAY_BLOCKS.find((block) => normalize(block.label) === name);
  if (direct) return direct;
  const alias = ALIASES[name];
  return alias ? DAY_BLOCKS.find((block) => block.id === alias) : undefined;
}

/** "HH:MM" from a zone-local ISO date-time; undefined for all-day values. */
export function localTime(iso: string): string | undefined {
  const match = /T(\d{2}):(\d{2})/.exec(iso);
  return match ? `${match[1]}:${match[2]}` : undefined;
}

/** Is the event in the calendar that holds the day blocks (the chosen one, or one named "Time Blocks")? */
export function inBlocksCalendar(event: Pick<CalendarInstance, 'calendarName' | 'calendarUrl'>, blocksCalendarUrl?: string): boolean {
  return blocksCalendarUrl ? event.calendarUrl === blocksCalendarUrl : TIME_BLOCK_CALENDAR.test(event.calendarName);
}

/** The day's occurrence of each Modulo block in the time-block calendar (first match per block). */
export function blockOccurrencesOn(events: CalendarInstance[], date: string, blocksCalendarUrl?: string): Partial<Record<DayBlockId, CalendarInstance>> {
  const found: Partial<Record<DayBlockId, CalendarInstance>> = {};
  for (const event of events) {
    if (!inBlocksCalendar(event, blocksCalendarUrl) || event.startsAt.slice(0, 10) !== date || !localTime(event.startsAt)) continue;
    const block = matchDayBlock(event.title);
    if (block && !found[block.id]) found[block.id] = event;
  }
  return found;
}

/** Block items as a calendar description: one "[ ] text" / "[x] text" line each. */
export function itemsToDescription(items: DayBlockItem[]): string {
  return items.map((item) => `[${item.done ? 'x' : ' '}] ${item.text}`).join('\n');
}

export function itemsFromDescription(text: string): DayBlockItem[] {
  return text.split('\n').flatMap((line) => {
    const match = /^\s*(?:[-*]\s+)?\[([ xX])\]\s+(.+?)\s*$/.exec(line);
    return match ? [{ text: match[2], done: match[1].toLowerCase() === 'x' }] : [];
  });
}

/**
 * Recurring series in a "Time Blocks" calendar whose usual times (the most frequent start/end of
 * their occurrences from {@code today} on) differ from Modulo's day blocks. Past occurrences and
 * one-off exceptions do not count; Modulo is the source of truth for the times.
 */
export function findDayBlockMismatches(events: CalendarInstance[], today: string, blocksCalendarUrl?: string): DayBlockMismatch[] {
  const series = new Map<string, CalendarInstance[]>();
  for (const event of events) {
    if (event.recurring !== 'true' || !inBlocksCalendar(event, blocksCalendarUrl)) continue;
    if (event.startsAt.slice(0, 10) < today || !localTime(event.startsAt)) continue;
    const list = series.get(event.href) ?? [];
    list.push(event);
    series.set(event.href, list);
  }
  const mismatches: DayBlockMismatch[] = [];
  for (const [href, instances] of series) {
    const block = matchDayBlock(instances[0].title);
    if (!block) continue;
    const counts = new Map<string, number>();
    for (const instance of instances) {
      const key = `${localTime(instance.startsAt)}-${localTime(instance.endsAt) ?? ''}`;
      counts.set(key, (counts.get(key) ?? 0) + 1);
    }
    const [usual] = [...counts.entries()].sort((a, b) => b[1] - a[1])[0];
    const [start, end] = usual.split('-');
    if (start === block.start && end === block.end) continue;
    mismatches.push({
      href, etag: instances[0].etag, title: instances[0].title, blockId: block.id, blockLabel: block.label,
      current: { start, end }, target: { start: block.start, end: block.end },
    });
  }
  const order = DAY_BLOCKS.map((block) => block.id);
  return mismatches.sort((a, b) => order.indexOf(a.blockId) - order.indexOf(b.blockId));
}
