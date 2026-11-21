// The calendar selector and event line used by Planner & Calendar (logic: plannerCalendarEvents.ts).
import { CalendarDays } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui';
import { ALL_CALENDARS, NO_CALENDARS, type PlannerCalendars, type PlannerEvent } from './plannerCalendarEvents';

/** The "which calendar" selector shown next to Day / Week / Month / Year. */
export function PlannerCalendarSelect({ planner, className }: { planner: PlannerCalendars; className?: string }) {
  if (!planner.enabled) return null;
  return (
    <Select value={planner.selection} onValueChange={planner.setSelection}>
      <SelectTrigger className={className ?? 'h-7 w-52 text-xs'} aria-label="Calendar">
        <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_CALENDARS}>All calendars</SelectItem>
        {planner.calendars.map((calendar) => (
          <SelectItem key={calendar.url} value={calendar.url}>
            <span className="inline-flex items-center gap-1.5">
              <span className="size-2 rounded-full" style={{ backgroundColor: calendar.color || 'var(--muted-foreground)' }} aria-hidden="true" />
              {calendar.name}
            </span>
          </SelectItem>
        ))}
        <SelectItem value={NO_CALENDARS}>No calendar events</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** One event as a compact line (time, colored dot, title). */
export function PlannerEventLine({ event, compact = false, onClick }: { event: PlannerEvent; compact?: boolean; onClick?: () => void }) {
  const time = event.allDay ? 'All day' : event.start;
  const content = (
    <>
      <span className="size-1.5 shrink-0 rounded-full" style={{ backgroundColor: event.color || 'var(--muted-foreground)' }} aria-hidden="true" />
      {!compact && <span className="shrink-0 font-mono text-muted-foreground">{time}</span>}
      <span className="min-w-0 truncate">{compact && !event.allDay ? `${event.start} ` : ''}{event.title}</span>
    </>
  );
  const title = `${event.allDay ? 'All day' : `${event.start}–${event.end ?? ''}`} ${event.title} (${event.calendarName})${event.location ? ` · ${event.location}` : ''}`;
  return onClick
    ? <button type="button" title={title} onClick={onClick} className="flex min-w-0 items-center gap-1.5 rounded px-1 py-0.5 text-left text-xs hover:bg-muted">{content}</button>
    : <span title={title} className="flex min-w-0 items-center gap-1 rounded bg-muted/60 px-1 py-0.5 text-xxs">{content}</span>;
}
