// The Planner's week view: seven full-height day columns on a time grid. Day blocks are coloured
// bands with their planned items; calendar events sit on top as blocks sized by their duration.
import { CalendarPlus } from 'lucide-react';
import { cn } from '@/ui';
import { DAY_BLOCKS, dayBlockName, type DayBlockId, type DayBlockPlan } from './dayBlocks';
import type { PlannerEvent } from './plannerCalendarEvents';
import { PlannerEventLine } from './PlannerCalendars';
import { BLOCK_TONE, DAY_MINUTES, daySegments, minutesOf, overlapLanes } from './plannerDayUtils';

export interface PlannerWeekDay {
  date: string;
  weekday: string;
  today: boolean;
  hasNote: boolean;
  /** Short line under the date, e.g. "5 planned · 2 other open". */
  summary?: string;
  times: Record<DayBlockId, { start: string; end: string }>;
  plan: DayBlockPlan;
  events: PlannerEvent[];
}

const COLUMNS = 'grid grid-cols-[3.25rem_repeat(7,minmax(0,1fr))]';
const DEFAULT_START = 5 * 60;

function eventRange(event: PlannerEvent): [number, number] {
  const from = minutesOf(event.start ?? '00:00');
  const to = event.end ? minutesOf(event.end) : from + 30;
  return [from, to > from ? to : DAY_MINUTES];
}

export function PlannerWeekGrid({ days, nowTime, onOpenDay, onOpenEvent }: {
  days: PlannerWeekDay[];
  nowTime: string;
  onOpenDay: (date: string, blockId?: DayBlockId) => void;
  onOpenEvent: () => void;
}) {
  // Start at 05:00 unless an event is earlier; the night is mostly sleep.
  const earliest = Math.min(DEFAULT_START, ...days.flatMap((day) => day.events.filter((event) => !event.allDay).map((event) => eventRange(event)[0])));
  const rangeStart = Math.floor(earliest / 60) * 60;
  const span = DAY_MINUTES - rangeStart;
  const position = (from: number, to: number) => {
    const top = Math.max(from, rangeStart); const bottom = Math.min(to, DAY_MINUTES);
    return bottom > top ? { top: `${((top - rangeStart) / span) * 100}%`, height: `${((bottom - top) / span) * 100}%` } : null;
  };
  const hours = Array.from({ length: (DAY_MINUTES - rangeStart) / 60 }, (_, index) => rangeStart + index * 60);
  const now = minutesOf(nowTime);

  return (
    <div className="flex min-h-[44rem] flex-1 flex-col overflow-hidden rounded-xl border border-border/75 bg-card/60">
      <div className={cn(COLUMNS, 'border-b border-border/75 bg-background/85')}>
        <div className="flex items-end justify-end pb-2 pr-2 font-mono text-xxs text-muted-foreground/60">
          24h
        </div>
        {days.map((day, index) => {
          const allDay = day.events.filter((event) => event.allDay);
          const weekend = index >= 5;
          return (
            <div
              key={day.date}
              className={cn(
                'flex min-w-0 flex-col gap-1 border-l border-border/60 px-2 py-2',
                day.today ? 'bg-primary/[0.05]' : weekend && 'bg-surface/35',
              )}
            >
              <button
                type="button"
                onClick={() => onOpenDay(day.date)}
                className="group flex items-center gap-1.5 rounded-md text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                aria-label={`Open ${day.weekday} ${day.date}`}
              >
                <span className={cn('text-xxs font-semibold uppercase tracking-wider', day.today ? 'text-primary' : 'text-muted-foreground')}>
                  {day.weekday}
                </span>
                <span
                  className={cn(
                    'flex size-6 items-center justify-center rounded-full text-xs font-semibold tabular-nums transition-colors',
                    day.today
                      ? 'bg-primary text-primary-foreground shadow-xs'
                      : 'text-foreground group-hover:bg-surface-2',
                  )}
                >
                  {Number(day.date.slice(8))}
                </span>
                {!day.hasNote && <CalendarPlus className="ml-auto size-3.5 text-muted-foreground/50 group-hover:text-muted-foreground" aria-label="No day note yet" />}
              </button>
              {day.summary && <span className="truncate text-xxs text-muted-foreground/85">{day.summary}</span>}
              {allDay.length > 0 && (
                <div className="flex flex-col gap-0.5 pt-0.5">
                  {allDay.map((event) => <PlannerEventLine key={event.id} event={event} compact onClick={onOpenEvent} />)}
                </div>
              )}
            </div>
          );
        })}
      </div>

      <div className={cn(COLUMNS, 'relative min-h-0 flex-1')}>
        <div className="relative" aria-hidden="true">
          {hours.filter((minute) => minute > rangeStart && minute % 120 === 0).map((minute) => (
            <span
              key={minute}
              className="absolute right-2 -translate-y-1/2 font-mono text-xxs tabular-nums text-muted-foreground/75"
              style={{ top: `${((minute - rangeStart) / span) * 100}%` }}
            >
              {String(minute / 60).padStart(2, '0')}:00
            </span>
          ))}
        </div>

        {days.map((day, index) => {
          const timed = overlapLanes(day.events.filter((event) => !event.allDay), eventRange);
          const weekend = index >= 5;
          return (
            <div
              key={day.date}
              className={cn(
                'relative min-w-0 border-l border-border/60',
                day.today ? 'bg-primary/[0.03]' : weekend && 'bg-surface/20',
              )}
            >
              {hours.slice(1).map((minute) => (
                <span
                  key={minute}
                  className="pointer-events-none absolute inset-x-0 border-t border-border/35"
                  style={{ top: `${((minute - rangeStart) / span) * 100}%` }}
                  aria-hidden="true"
                />
              ))}

              {DAY_BLOCKS.flatMap((block) => daySegments(day.times[block.id].start, day.times[block.id].end).map(([from, to]) => {
                const style = position(from, to);
                if (!style) return null;
                const items = day.plan[block.id] ?? [];
                const done = items.filter((item) => item.done).length;
                const crowded = timed.some((event) => event.from < to && event.to > from);
                const tone = BLOCK_TONE[block.color];
                return (
                  <button
                    key={`${block.id}-${from}`}
                    type="button"
                    onClick={() => onOpenDay(day.date, block.id)}
                    title={`${dayBlockName(block)} ${day.times[block.id].start}–${day.times[block.id].end}`}
                    className={cn(
                      'absolute inset-x-0.5 flex flex-col overflow-hidden rounded-lg border border-background/90 py-1 pl-2.5 text-left transition-all hover:brightness-110 focus-visible:z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                      tone.soft,
                      crowded ? 'pr-[52%]' : 'pr-1.5',
                    )}
                    style={style}
                  >
                    <span className={cn('absolute inset-y-0 left-0 w-1', tone.dot)} aria-hidden="true" />
                    <span className="flex min-w-0 items-baseline gap-1">
                      <span className="truncate text-xxs font-semibold text-foreground/90">{dayBlockName(block)}</span>
                      {items.length > 0 && <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{done}/{items.length}</span>}
                    </span>
                    {items.map((item, itemIndex) => (
                      <span
                        key={`${item.text}-${itemIndex}`}
                        className={cn('truncate text-xxs leading-snug', item.done ? 'text-muted-foreground/75 line-through' : 'text-foreground/80')}
                      >
                        {item.text}
                      </span>
                    ))}
                  </button>
                );
              }))}

              {timed.map(({ entry: event, from, to, lane, lanes }) => {
                const style = position(from, to);
                if (!style) return null;
                const width = 50 / lanes;
                return (
                  <button
                    key={event.id}
                    type="button"
                    onClick={onOpenEvent}
                    title={`${event.start}${event.end ? `–${event.end}` : ''} ${event.title} (${event.calendarName})${event.location ? ` · ${event.location}` : ''}`}
                    className="absolute z-10 flex min-h-5 flex-col overflow-hidden rounded-lg border border-border/80 bg-surface-2/95 px-1.5 py-0.5 text-left shadow-xs backdrop-blur-xs transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                    style={{
                      ...style,
                      left: `calc(${50 + lane * width}% + 1px)`,
                      width: `calc(${width}% - 3px)`,
                      borderLeft: `3px solid ${event.color || 'var(--muted-foreground)'}`,
                    }}
                  >
                    <span className="line-clamp-2 text-xxs font-semibold leading-tight text-foreground">{event.title}</span>
                    <span className="truncate font-mono text-xxs tabular-nums text-muted-foreground">{event.start}{event.end ? `–${event.end}` : ''}</span>
                  </button>
                );
              })}

              {day.today && now >= rangeStart && (
                <span
                  className="pointer-events-none absolute inset-x-0 z-20 h-0.5 bg-primary"
                  style={{ top: `${((now - rangeStart) / span) * 100}%` }}
                  aria-label={`Now, ${nowTime}`}
                >
                  <span className="absolute -left-1 -top-1 size-2.5 rounded-full bg-primary ring-2 ring-background" />
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
