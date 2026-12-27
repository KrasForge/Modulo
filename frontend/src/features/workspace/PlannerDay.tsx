// Building blocks of the Planner's day view (shadcn primitives): the date picker, the timeline of
// day blocks, one row per planned item, calendar events, and the day overview panel.
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, MapPin, Plus, Trash2 } from 'lucide-react';
import {
  Button, Checkbox, Input, Popover, PopoverContent, PopoverTrigger, Progress, cn,
} from '@/ui';
import { dayBlockName, type DayBlockDefinition, type DayBlockId } from './dayBlocks';
import { BLOCK_TONE, dateOf, formatDay } from './plannerDayUtils';
import { DayBlockTimeEditor } from './DayBlockTimeEditor';
import type { PlannerEvent } from './plannerCalendarEvents';
import { MONTH_NAMES, WEEKDAY_SHORT, dayKey, monthGrid } from './noteDates';

/** Previous / date picker / next, for one day or one week at a time. */
export function PlannerDateNav({ value, onChange, step, label, marked }: {
  value: string; onChange: (date: string) => void; step: number; label: string; marked?: (date: string) => boolean;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => dateOf(value));
  useEffect(() => { if (open) setMonth(dateOf(value)); }, [open, value]);
  const days = useMemo(() => monthGrid(month.getFullYear(), month.getMonth()), [month]);
  const today = dayKey(new Date());
  const shift = (delta: number) => { const d = dateOf(value); d.setDate(d.getDate() + delta); onChange(dayKey(d)); };
  const unit = step === 7 ? 'week' : 'day';
  return (
    <div className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60">
      <Button
        size="icon-sm"
        variant="ghost"
        className="h-8 w-7 rounded-r-none text-muted-foreground hover:text-foreground"
        aria-label={`Previous ${unit}`}
        onClick={() => shift(-step)}
      >
        <ChevronLeft className="size-4" />
      </Button>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            size="sm"
            variant="ghost"
            className="h-8 rounded-none border-x border-border/70 px-2.5 text-xs font-medium text-foreground hover:bg-surface"
            aria-label="Choose date"
          >
            <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span className="tabular-nums">{label}</span>
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" className="w-auto rounded-xl border-border/80 p-3 shadow-lg">
          <div className="mb-2 flex items-center justify-between">
            <Button size="icon-sm" variant="ghost" aria-label="Previous month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}><ChevronLeft className="size-4" /></Button>
            <span className="text-xs font-semibold">{MONTH_NAMES[month.getMonth()]} {month.getFullYear()}</span>
            <Button size="icon-sm" variant="ghost" aria-label="Next month" onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}><ChevronRight className="size-4" /></Button>
          </div>
          <div className="grid grid-cols-7 gap-0.5 text-center" role="grid" aria-label={`${MONTH_NAMES[month.getMonth()]} ${month.getFullYear()}`}>
            {WEEKDAY_SHORT.map((day) => <span key={day} className="pb-1 text-xxs font-medium text-muted-foreground">{day.slice(0, 2)}</span>)}
            {days.map((day) => {
              const key = dayKey(day);
              const selected = key === value;
              return (
                <button
                  key={key}
                  type="button"
                  aria-label={formatDay(key)}
                  aria-pressed={selected}
                  onClick={() => { onChange(key); setOpen(false); }}
                  className={cn(
                    'relative flex size-8 items-center justify-center rounded-lg text-xs tabular-nums transition-colors hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                    day.getMonth() !== month.getMonth() && 'text-muted-foreground/45',
                    key === today && !selected && 'font-semibold text-primary',
                    selected && 'bg-primary font-semibold text-primary-foreground hover:bg-primary',
                  )}
                >
                  {day.getDate()}
                  {marked?.(key) && <span className={cn('absolute bottom-1 size-1 rounded-full', selected ? 'bg-primary-foreground' : 'bg-primary')} aria-hidden="true" />}
                </button>
              );
            })}
          </div>
          <Button size="sm" variant="outline" className="mt-2.5 h-7 w-full text-xs" onClick={() => { onChange(today); setOpen(false); }}>Today</Button>
        </PopoverContent>
      </Popover>
      <Button
        size="icon-sm"
        variant="ghost"
        className="h-8 w-7 rounded-l-none text-muted-foreground hover:text-foreground"
        aria-label={`Next ${unit}`}
        onClick={() => shift(step)}
      >
        <ChevronRight className="size-4" />
      </Button>
    </div>
  );
}

/** Where an item comes from (PARA, Routine, a plugin, …); clickable when it opens that plugin. */
export interface PlannerItemSource { label: string; dot: string; onClick?: () => void }

export interface PlannerItem {
  key: string;
  label: string;
  done: boolean;
  onToggle: (done: boolean) => void;
  meta?: ReactNode;
  source?: PlannerItemSource;
  action?: ReactNode;
  onDelete?: () => void;
}

function SourceTag({ source }: { source: PlannerItemSource }) {
  const content = (
    <>
      <span className={cn('size-1.5 shrink-0 rounded-full', source.dot)} aria-hidden="true" />
      <span>{source.label}</span>
    </>
  );
  const cls = 'inline-flex shrink-0 items-center gap-1.5 rounded-full bg-surface-2/75 px-2 py-0.5 text-xxs font-medium text-muted-foreground';
  return source.onClick
    ? <button type="button" onClick={source.onClick} className={cn(cls, 'transition-colors hover:bg-surface-2 hover:text-foreground')}>{content}</button>
    : <span className={cls}>{content}</span>;
}

export function PlannerItemRow({ item }: { item: PlannerItem }) {
  return (
    <div className="group flex min-h-8 min-w-0 items-center gap-2.5 rounded-lg px-2 py-1 transition-colors hover:bg-surface-2/60">
      <Checkbox
        checked={item.done}
        aria-label={`Mark ${item.label} ${item.done ? 'open' : 'done'}`}
        onCheckedChange={(checked) => item.onToggle(checked === true)}
      />
      <span className={cn('min-w-0 flex-1 truncate text-sm', item.done && 'text-muted-foreground line-through')}>
        {item.label}
      </span>
      {item.meta && <span className="shrink-0 text-xxs tabular-nums text-muted-foreground">{item.meta}</span>}
      {item.action && (
        <span className="shrink-0 opacity-0 transition-opacity focus-within:opacity-100 group-hover:opacity-100 coarse:opacity-100">
          {item.action}
        </span>
      )}
      {item.source && <SourceTag source={item.source} />}
      {item.onDelete && (
        <Button
          size="icon-sm"
          variant="ghost"
          className="h-6 w-6 text-muted-foreground opacity-0 transition-opacity hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 coarse:opacity-100"
          aria-label={`Delete ${item.label}`}
          onClick={item.onDelete}
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}

/** A calendar event inside a block: time, calendar colour, title and place. */
export function PlannerEventRow({ event, onOpen }: { event: PlannerEvent; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      title={`${event.title} (${event.calendarName})`}
      className="flex min-w-0 items-center gap-2.5 rounded-lg border border-border/60 bg-surface/70 px-2.5 py-1.5 text-left transition-colors hover:border-border hover:bg-surface-2/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <span className="h-7 w-1 shrink-0 rounded-full" style={{ backgroundColor: event.color || 'var(--muted-foreground)' }} aria-hidden="true" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{event.title}</span>
        <span className="flex min-w-0 items-center gap-1.5 text-xxs text-muted-foreground">
          <span className="font-mono tabular-nums">{event.allDay ? 'All day' : `${event.start}${event.end ? `–${event.end}` : ''}`}</span>
          <span className="truncate">· {event.calendarName}</span>
          {event.location && <><MapPin className="size-3 shrink-0" aria-hidden="true" /><span className="truncate">{event.location}</span></>}
        </span>
      </span>
    </button>
  );
}

/** One day block on the timeline: time rail, header with progress, items, events and the add field. */
export function PlannerBlockCard({ block, times, synced, onSaveTime, now, items, events, onOpenEvent, onAdd, last }: {
  block: DayBlockDefinition;
  times: { start: string; end: string };
  synced: boolean;
  onSaveTime: (start: string, end: string) => Promise<void> | void;
  /** Set when the day is today and the current time falls in this block. */
  now: boolean;
  items: PlannerItem[];
  events: PlannerEvent[];
  onOpenEvent: () => void;
  onAdd: (text: string) => void;
  last: boolean;
}) {
  const [draft, setDraft] = useState('');
  const tone = BLOCK_TONE[block.color];
  const done = items.filter((item) => item.done).length;
  const allDone = items.length > 0 && done === items.length;
  const add = () => { const text = draft.trim(); if (!text) return; onAdd(text); setDraft(''); };
  const empty = items.length === 0 && events.length === 0;

  return (
    <li id={`block-${block.id}`} className="relative grid grid-cols-[4rem_1fr] gap-3 scroll-mt-16">
      {/* Time rail (preserved) */}
      <div className="relative flex flex-col items-end pr-3.5 pt-3.5">
        <span className={cn('font-mono text-xs tabular-nums', now ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
          {times.start}
        </span>
        <span className={cn('absolute -right-[0.4rem] top-[1.05rem] z-10 size-2.5 rounded-full ring-4 ring-background', tone.dot)} aria-hidden="true" />
        {!last && <span className="absolute -right-[0.06rem] top-6 h-[calc(100%+0.5rem)] w-px bg-border/80" aria-hidden="true" />}
      </div>

      {/* Block surface */}
      <div
        className={cn(
          'min-w-0 overflow-hidden rounded-xl border bg-card/80 transition-all',
          now
            ? 'border-primary/50 bg-card shadow-sm ring-1 ring-primary/20'
            : empty
              ? 'border-border/55 bg-card/45 hover:border-border/85'
              : 'border-border/75 hover:border-border',
        )}
      >
        <div className={cn('flex flex-col gap-0.5 px-4 py-2.5', !empty && 'border-b border-border/60')}>
          <div className="flex min-w-0 items-center justify-between gap-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <h4 className="text-sm font-semibold tracking-tight">{dayBlockName(block)}</h4>
              {now && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary/15 px-2 py-0.5 text-xxs font-medium text-primary">
                  <span className="size-1.5 animate-pulse rounded-full bg-primary" aria-hidden="true" />
                  Now
                </span>
              )}
              {items.length > 0 && (
                <span
                  className={cn(
                    'rounded-full px-2 py-0.5 text-xxs font-medium tabular-nums',
                    allDone ? 'bg-success/15 text-success' : 'bg-surface-2 text-muted-foreground',
                  )}
                >
                  {done}/{items.length}
                </span>
              )}
            </div>
            <DayBlockTimeEditor className="shrink-0" start={times.start} end={times.end} synced={synced} onSave={onSaveTime} />
          </div>
          <p className="truncate text-xs text-muted-foreground/85">{block.taskTypes}</p>
        </div>

        {!empty && (
          <div className="flex flex-col gap-1 px-2 pb-1 pt-2">
            {events.map((event) => <PlannerEventRow key={event.id} event={event} onOpen={onOpenEvent} />)}
            {items.map((item) => <PlannerItemRow key={item.key} item={item} />)}
          </div>
        )}

        <div className={cn('flex items-center gap-1.5 px-2 pb-2', empty && 'pt-0.5')}>
          <div className="relative min-w-0 flex-1">
            <Plus className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground/70" aria-hidden="true" />
            <Input
              value={draft}
              onChange={(event) => setDraft(event.target.value)}
              onKeyDown={(event) => { if (event.key === 'Enter') add(); if (event.key === 'Escape') setDraft(''); }}
              placeholder="Add an item…"
              aria-label={`Add item to ${block.label}`}
              className="h-8 border-transparent bg-transparent pl-8 text-sm shadow-none placeholder:text-muted-foreground/60 hover:bg-surface-2/50 focus-visible:border-border-strong focus-visible:bg-background"
            />
          </div>
          {draft.trim() && <Button size="sm" variant="primary" className="h-7 px-2.5 text-xs" onClick={add}>Add</Button>}
        </div>
      </div>
    </li>
  );
}

/** The side panel: progress over all blocks with a jump list, and the day's all-day events. */
export function PlannerDayOverview({ progress, allDay, onOpenEvent, children }: {
  progress: Array<{ block: DayBlockDefinition; done: number; total: number; now: boolean }>;
  allDay: PlannerEvent[];
  onOpenEvent: () => void;
  children?: ReactNode;
}) {
  const done = progress.reduce((sum, entry) => sum + entry.done, 0);
  const total = progress.reduce((sum, entry) => sum + entry.total, 0);
  const percent = total ? Math.round((done / total) * 100) : 0;
  const jump = (id: DayBlockId) => document.getElementById(`block-${id}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  return (
    <div className="flex flex-col gap-3">
      <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold tracking-tight text-foreground">Day progress</h3>
          <span className="text-xs tabular-nums text-muted-foreground">
            {total > 0 ? `${done}/${total} · ${percent}%` : 'Nothing planned'}
          </span>
        </div>
        <Progress value={percent} className="mt-2 h-1.5" aria-label={`${percent}% of the day's items done`} />
        <div className="mt-2.5 flex flex-col gap-0.5">
          {progress.map(({ block, done: blockDone, total: blockTotal, now }) => (
            <button
              key={block.id}
              type="button"
              onClick={() => jump(block.id)}
              className={cn(
                'flex items-center gap-2 rounded-lg px-2 py-1 text-left text-xs transition-colors hover:bg-surface-2/80',
                now ? 'bg-primary/10 font-medium text-foreground' : blockTotal === 0 ? 'text-muted-foreground/75' : 'text-foreground/90',
              )}
            >
              <span className={cn('size-2 shrink-0 rounded-full', BLOCK_TONE[block.color].dot)} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{dayBlockName(block)}</span>
              <span className={cn(
                'text-xxs tabular-nums',
                blockTotal > 0 && blockDone === blockTotal ? 'font-medium text-success' : 'text-muted-foreground',
              )}>
                {blockTotal ? `${blockDone}/${blockTotal}` : '—'}
              </span>
            </button>
          ))}
        </div>
      </section>

      {allDay.length > 0 && (
        <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
          <h3 className="mb-2 text-xs font-semibold tracking-tight text-foreground">All day</h3>
          <div className="flex flex-col gap-1.5">
            {allDay.map((event) => <PlannerEventRow key={event.id} event={event} onOpen={onOpenEvent} />)}
          </div>
        </section>
      )}
      {children}
    </div>
  );
}
