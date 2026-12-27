// The calendar selector and event line used by Planner & Calendar (logic: plannerCalendarEvents.ts).
import { CalendarDays } from 'lucide-react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue, cn } from '@/ui';
import { ALL_CALENDARS, NO_CALENDARS, type PlannerCalendars, type PlannerEvent } from './plannerCalendarEvents';

/** The "which calendar" selector shown next to Day / Week / Month / Year. */
export function PlannerCalendarSelect({ planner, className }: { planner: PlannerCalendars; className?: string }) {
  if (!planner.enabled) return null;
  return (
    <Select value={planner.selection} onValueChange={planner.setSelection}>
      <SelectTrigger
        className={cn('h-8 w-44 rounded-lg border-border/80 bg-surface/60 text-xs shadow-none hover:bg-surface', className)}
        aria-label="Calendar"
      >
        <CalendarDays className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_CALENDARS}>All calendars</SelectItem>
        {planner.calendars.map((calendar) => (
          <SelectItem key={calendar.url} value={calendar.url}>
            <span className="inline-flex items-center gap-2">
              <span className="size-2 shrink-0 rounded-full" style={{ backgroundColor: calendar.color || 'var(--muted-foreground)' }} aria-hidden="true" />
              <span className="truncate">{calendar.name}</span>
            </span>
          </SelectItem>
        ))}
        <SelectItem value={NO_CALENDARS}>No calendar events</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** One event as a compact pill (color indicator, optional start time, title). */
export function PlannerEventLine({ event, compact = false, onClick, className }: {
  event: PlannerEvent;
  compact?: boolean;
  onClick?: () => void;
  className?: string;
}) {
  const time = event.allDay ? 'All day' : event.start;
  const content = (
    <>
      <span
        className={cn('shrink-0 rounded-full', compact ? 'h-2.5 w-0.5' : 'size-1.5')}
        style={{ backgroundColor: event.color || 'var(--muted-foreground)' }}
        aria-hidden="true"
      />
      {!compact && <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{time}</span>}
      {compact && !event.allDay && event.start && (
        <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{event.start}</span>
      )}
      <span className="min-w-0 truncate font-medium text-foreground/90">{event.title}</span>
    </>
  );
  const title = `${event.allDay ? 'All day' : `${event.start}${event.end ? `–${event.end}` : ''}`} ${event.title} (${event.calendarName})${event.location ? ` · ${event.location}` : ''}`;
  const baseClass = cn(
    'flex min-w-0 items-center gap-1.5 rounded-md px-1.5 py-0.5 text-left transition-colors',
    compact ? 'bg-surface-2/75 text-xxs leading-tight' : 'text-xs',
    onClick && 'hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
    className,
  );
  return onClick
    ? <button type="button" title={title} onClick={onClick} className={baseClass}>{content}</button>
    : <span title={title} className={baseClass}>{content}</span>;
}
