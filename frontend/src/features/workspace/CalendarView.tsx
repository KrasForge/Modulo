// Calendar with Month and Year overview views plus a docked Day Inspector panel.
// Clicking a date inspects its events, scheduled tasks, timeblocks and notes;
// double-clicking or choosing "Open day" jumps straight into the Planner's Day timeline.
import { useMemo, useState } from 'react';
import {
  ArrowLeft, ArrowUpRight, CalendarDays, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  Circle, FileText, MapPin, NotebookPen, Plus, X,
} from 'lucide-react';
import { Button, Checkbox, Input, ScrollArea, cn } from '@/ui';
import type { CoreNote } from '@modulo/core';
import type { WorkspaceData } from './useCoreWorkspace';
import { Segmented } from './Segmented';
import { DAY_BLOCKS, dayBlockName, type DayBlockId } from './dayBlocks';
import { PlannerCalendarSelect, PlannerEventLine } from './PlannerCalendars';
import { usePlannerCalendars, type PlannerEvent } from './plannerCalendarEvents';
import { calendarBlockOverview } from './calendarPlanner';
import { BLOCK_TONE } from './plannerDayUtils';
import { LIFE_PLUGIN_CONFIGS, type LifePluginConfig } from './lifeConfigs';
import { DOMAIN_COLLECTION_CONFIGS } from './domainConfigs';
import { REMINDERS_CONFIG } from './foundationTools';
import {
  BUSINESS_OBLIGATIONS_PLUGIN_ID, BUSINESS_OPERATIONS_PLUGIN_ID, ELECTRONICS_LAB_PLUGIN_ID,
  HOBBY_PRACTICE_PLUGIN_ID, HOMELAB_OPERATIONS_PLUGIN_ID, MUSIC_PRACTICE_PLUGIN_ID,
  PARA_CORE_PLUGIN_ID, ROUTINES_PLUGIN_ID, STYLE_STUDIO_PLUGIN_ID, TTRPG_SESSIONS_PLUGIN_ID,
} from './plugins';
import { usePlugins } from './plugins/pluginsContext';
import { useParaStore } from './useParaStore';
import { newParaId, type ParaTask } from './para';
import { useEducationStore } from './useEducationStore';
import { useRoutinesStore } from './useRoutinesStore';
import { useHobbyStore } from './useHobbyStore';
import { useMusicStore } from './useMusicStore';
import { useElectronicsStore } from './useElectronicsStore';
import { useHomelabStore } from './useHomelabStore';
import { useWardrobeStore } from './useWardrobeStore';
import { useTtrpgStore } from './useTtrpgStore';
import { useBusinessAdminStore } from './useBusinessAdminStore';
import { useLifeCollections } from './useLifeCollection';
import {
  useHealthTrackerStore, useHouseholdStore, useJobApplicationsStore,
  useMealPlannerStore, useWorkoutPlannerStore,
} from './usePluginDataStores';
import {
  MONTH_NAMES,
  WEEKDAY_SHORT,
  dayKey,
  monthGrid,
  noteScheduledDay,
  sameDay,
  yearGrid,
} from './noteDates';
import { dailyTemplate, findDailyNote, isDailyTitle } from './planner';

interface CalendarViewProps {
  data: WorkspaceData;
  onOpenNote: (id: number) => void;
  layout?: CalendarLayout;
  onLayoutChange?: (layout: CalendarLayout) => void;
  anchor?: string;
  onAnchorChange?: (date: string) => void;
  onOpenDayView?: (date: string, blockId?: DayBlockId) => void;
  embedded?: boolean;
}

export type CalendarLayout = 'year' | 'month';
const addDays = (date: Date, count: number) => new Date(date.getFullYear(), date.getMonth(), date.getDate() + count);
const dateFromKey = (value: string) => {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
};

const PRIORITY_DOT: Record<ParaTask['priority'], string> = {
  P1: 'bg-destructive',
  P2: 'bg-warning',
  P3: 'bg-primary',
  P4: 'bg-muted-foreground/50',
};

export function CalendarView({
  data,
  onOpenNote,
  layout: controlledLayout,
  onLayoutChange,
  anchor,
  onAnchorChange,
  onOpenDayView,
  embedded = false,
}: CalendarViewProps) {
  const { isEnabled } = usePlugins();
  const [para] = useParaStore();
  const [internalLayout, setInternalLayout] = useState<CalendarLayout>('month');
  const [internalCursor, setInternalCursor] = useState<Date>(() => new Date());
  const [selected, setSelected] = useState<Date | null>(null);
  const [selectedBlock, setSelectedBlock] = useState<DayBlockId | null>(null);

  const layout = controlledLayout ?? internalLayout;
  const cursor = useMemo(() => (anchor ? dateFromKey(anchor) : internalCursor), [anchor, internalCursor]);
  const setLayout = (next: CalendarLayout) => {
    setInternalLayout(next);
    onLayoutChange?.(next);
  };
  const setCursor = (next: Date | ((current: Date) => Date)) => {
    const value = typeof next === 'function' ? next(cursor) : next;
    setInternalCursor(value);
    onAnchorChange?.(dayKey(value));
  };

  const today = useMemo(() => new Date(), []);
  const paraEnabled = isEnabled(PARA_CORE_PLUGIN_ID);
  const routinesEnabled = isEnabled(ROUTINES_PLUGIN_ID);
  const hobbiesEnabled = isEnabled(HOBBY_PRACTICE_PLUGIN_ID);
  const musicEnabled = isEnabled(MUSIC_PRACTICE_PLUGIN_ID);
  const electronicsEnabled = isEnabled(ELECTRONICS_LAB_PLUGIN_ID);
  const homelabEnabled = isEnabled(HOMELAB_OPERATIONS_PLUGIN_ID);
  const styleEnabled = isEnabled(STYLE_STUDIO_PLUGIN_ID);
  const ttrpgEnabled = isEnabled(TTRPG_SESSIONS_PLUGIN_ID);
  const businessEnabled = isEnabled(BUSINESS_OBLIGATIONS_PLUGIN_ID) || isEnabled(BUSINESS_OPERATIONS_PLUGIN_ID);
  const enabledLifeConfigs = [...LIFE_PLUGIN_CONFIGS, ...DOMAIN_COLLECTION_CONFIGS, REMINDERS_CONFIG].filter(
    (config) => config.schedule && isEnabled(config.id),
  );
  const plannerCalendars = usePlannerCalendars();

  const byDay = useMemo(() => {
    const map = new Map<string, CoreNote[]>();
    for (const note of data.notes) {
      const key = noteScheduledDay(note);
      if (!key) continue;
      const list = map.get(key);
      if (list) list.push(note);
      else map.set(key, [note]);
    }
    return map;
  }, [data.notes]);

  const tasksByDay = useMemo(() => {
    const map = new Map<string, ParaTask[]>();
    for (const task of para.tasks) {
      if (task.archivedAt || !task.doDate) continue;
      const list = map.get(task.doDate);
      if (list) list.push(task);
      else map.set(task.doDate, [task]);
    }
    return map;
  }, [para.tasks]);

  const days = useMemo(() => (layout === 'month' ? monthGrid(cursor.getFullYear(), cursor.getMonth()) : []), [layout, cursor]);
  const months = useMemo(() => yearGrid(cursor.getFullYear()), [cursor]);
  const title = useMemo(() => {
    if (layout === 'year') return String(cursor.getFullYear());
    return `${MONTH_NAMES[cursor.getMonth()]} ${cursor.getFullYear()}`;
  }, [layout, cursor]);

  const shift = (direction: number) => setCursor((current) => {
    if (layout === 'year') return new Date(current.getFullYear() + direction, 0, 1);
    return new Date(current.getFullYear(), current.getMonth() + direction, 1);
  });
  const openDay = (date: Date) => { setSelected(date); setSelectedBlock(null); onAnchorChange?.(dayKey(date)); };
  const closeDay = () => { setSelected(null); setSelectedBlock(null); };
  const goToday = () => { const date = new Date(); setCursor(date); openDay(date); };
  const moveSelection = (delta: number) => {
    const next = addDays(selected ?? today, delta);
    openDay(next);
    if (layout === 'year' && next.getFullYear() !== cursor.getFullYear()) setCursor(new Date(next.getFullYear(), 0, 1));
    if (layout === 'month' && next.getMonth() !== cursor.getMonth()) setCursor(new Date(next.getFullYear(), next.getMonth(), 1));
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if ((event.target as HTMLElement)?.tagName === 'INPUT') return;
    const deltas: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (event.key in deltas) { event.preventDefault(); moveSelection(deltas[event.key]); }
    else if (event.key === 'Escape' && selected) { event.preventDefault(); closeDay(); }
    else if (event.key === 'Enter' && selected && onOpenDayView) { event.preventDefault(); onOpenDayView(dayKey(selected)); }
  };

  return (
    <div className={cn('flex min-h-0 flex-1 animate-fade-in flex-col overflow-hidden bg-background', !embedded && 'min-w-0')}>
      {/* Standalone header only — when embedded inside PlannerView, the single unified top toolbar owns navigation */}
      {!embedded && (
        <header className="flex h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 px-4">
          <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
          <span className="min-w-[8.5rem] text-sm font-semibold tabular-nums">{title}</span>
          <div className="inline-flex items-center rounded-lg border border-border/80 bg-surface/60">
            <Button variant="ghost" size="icon-sm" className="h-7 w-7 rounded-r-none" onClick={() => shift(-1)} aria-label="Previous"><ChevronLeft className="size-4" /></Button>
            <Button variant="ghost" size="icon-sm" className="h-7 w-7 rounded-l-none border-l border-border/70" onClick={() => shift(1)} aria-label="Next"><ChevronRight className="size-4" /></Button>
          </div>
          <Button variant="outline" size="sm" className="h-7 rounded-lg text-xs" onClick={goToday}>Today</Button>
          <div className="ml-auto flex items-center gap-2">
            <PlannerCalendarSelect planner={plannerCalendars} />
            <Segmented value={layout} onChange={setLayout} options={[['month', 'Month'], ['year', 'Year']] as const} />
          </div>
        </header>
      )}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Main Month or Year canvas */}
        <div
          className="flex min-w-0 flex-1 flex-col overflow-hidden p-3 lg:p-4"
          role="grid"
          tabIndex={0}
          aria-label={title}
          onKeyDown={onKeyDown}
        >
          {layout === 'year' ? (
            <ScrollArea className="flex-1">
              <div className="grid gap-3.5 pb-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
                {months.map((monthDays, month) => {
                  const monthEvents = monthDays.reduce(
                    (sum, date) => sum + (date.getMonth() === month ? plannerCalendars.eventsOn(dayKey(date)).length : 0),
                    0,
                  );
                  const monthTasks = monthDays.reduce(
                    (sum, date) => sum + (date.getMonth() === month ? (tasksByDay.get(dayKey(date))?.length ?? 0) : 0),
                    0,
                  );
                  const isCurrentMonth = cursor.getFullYear() === today.getFullYear() && month === today.getMonth();
                  return (
                    <section
                      key={month}
                      className={cn(
                        'rounded-xl border bg-card/65 p-3.5 transition-colors',
                        isCurrentMonth ? 'border-primary/45 bg-card' : 'border-border/70 hover:border-border',
                      )}
                    >
                      <div className="mb-2.5 flex items-baseline justify-between gap-2">
                        <button
                          type="button"
                          className={cn(
                            'text-sm font-semibold tracking-tight transition-colors hover:text-primary',
                            isCurrentMonth && 'text-primary',
                          )}
                          onClick={() => { setCursor(new Date(cursor.getFullYear(), month, 1)); setLayout('month'); }}
                        >
                          {MONTH_NAMES[month]}
                        </button>
                        {(monthEvents > 0 || monthTasks > 0) && (
                          <span className="text-xxs tabular-nums text-muted-foreground">
                            {[
                              monthEvents > 0 ? `${monthEvents} ev` : '',
                              monthTasks > 0 ? `${monthTasks} task${monthTasks === 1 ? '' : 's'}` : '',
                            ].filter(Boolean).join(' · ')}
                          </span>
                        )}
                      </div>

                      <div className="grid grid-cols-7 gap-1">
                        {WEEKDAY_SHORT.map((weekday, idx) => (
                          <span
                            key={weekday}
                            className={cn(
                              'pb-1 text-center text-[10px] font-medium',
                              idx >= 5 ? 'text-muted-foreground/60' : 'text-muted-foreground',
                            )}
                          >
                            {weekday.slice(0, 1)}
                          </span>
                        ))}
                        {monthDays.map((date) => {
                          const key = dayKey(date);
                          if (date.getMonth() !== month) return <span key={key} className="h-7" />;
                          const dayNotes = byDay.get(key) ?? [];
                          const dayEvents = plannerCalendars.eventsOn(key);
                          const dayTasks = tasksByDay.get(key) ?? [];
                          const activity = dayNotes.length + dayEvents.length + dayTasks.length;
                          const isTodayCell = sameDay(date, today);
                          const isSelected = selected != null && sameDay(date, selected);
                          const heat =
                            activity === 0 ? '' :
                            activity === 1 ? 'bg-primary/[0.08]' :
                            activity <= 3 ? 'bg-primary/[0.16]' : 'bg-primary/[0.26]';
                          return (
                            <button
                              key={key}
                              type="button"
                              onClick={() => openDay(date)}
                              onDoubleClick={() => onOpenDayView?.(key)}
                              aria-label={`Open planner for ${key}`}
                              aria-pressed={isSelected}
                              className={cn(
                                'relative flex h-7 items-center justify-center rounded-md text-xxs tabular-nums transition-all hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
                                !isTodayCell && heat,
                                isTodayCell && 'bg-primary font-semibold text-primary-foreground shadow-xs hover:bg-primary/90',
                                isSelected && !isTodayCell && 'ring-2 ring-primary/80',
                                isSelected && isTodayCell && 'ring-2 ring-ring ring-offset-1 ring-offset-background',
                              )}
                            >
                              {date.getDate()}
                              {dayEvents.length > 0 && (
                                <span
                                  className={cn(
                                    'absolute bottom-0.5 size-1 rounded-full',
                                    isTodayCell ? 'bg-primary-foreground' : 'bg-primary',
                                  )}
                                  aria-hidden="true"
                                />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </section>
                  );
                })}
              </div>
            </ScrollArea>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden rounded-xl border border-border/75 bg-card/45">
              {/* Weekday strip */}
              <div className="grid shrink-0 grid-cols-7 border-b border-border/70 bg-background/85">
                {WEEKDAY_SHORT.map((weekday, idx) => (
                  <div
                    key={weekday}
                    className={cn(
                      'px-2.5 py-2 text-xxs font-semibold uppercase tracking-wider',
                      idx > 0 && 'border-l border-border/45',
                      idx >= 5 ? 'bg-surface/30 text-muted-foreground/75' : 'text-muted-foreground',
                    )}
                  >
                    {weekday}
                  </div>
                ))}
              </div>

              {/* 6-week month matrix */}
              <div className="grid min-h-0 flex-1 grid-cols-7 grid-rows-6 overflow-y-auto">
                {days.map((date, idx) => {
                  const key = dayKey(date);
                  const dayNotes = byDay.get(key) ?? [];
                  const dayEvents = plannerCalendars.eventsOn(key);
                  const dayTasks = tasksByDay.get(key) ?? [];
                  const hasDailyNote = dayNotes.some((note) => isDailyTitle(note.title));
                  const otherNotes = dayNotes.filter((note) => !isDailyTitle(note.title));
                  const inMonth = date.getMonth() === cursor.getMonth();
                  const isTodayCell = sameDay(date, today);
                  const isSelected = selected != null && sameDay(date, selected);
                  const col = idx % 7;
                  const row = Math.floor(idx / 7);
                  const weekend = col >= 5;
                  const doneTasks = dayTasks.filter((task) => task.status === 'Done').length;

                  // Fit up to 3 compact rows inside each month cell cleanly: events -> tasks -> notes.
                  const maxSlots = 3;
                  const shownEvents = dayEvents.slice(0, maxSlots);
                  const shownTasks = dayTasks.slice(0, Math.max(0, maxSlots - shownEvents.length));
                  const shownNotes = otherNotes.slice(0, Math.max(0, maxSlots - shownEvents.length - shownTasks.length));
                  const hiddenCount =
                    (dayEvents.length - shownEvents.length) +
                    (dayTasks.length - shownTasks.length) +
                    (otherNotes.length - shownNotes.length);

                  return (
                    <div
                      key={key}
                      role="gridcell"
                      aria-selected={isSelected}
                      onClick={() => openDay(date)}
                      onDoubleClick={() => onOpenDayView?.(key)}
                      className={cn(
                        'group relative flex min-h-0 cursor-pointer flex-col gap-1 p-1.5 transition-colors',
                        col > 0 && 'border-l border-border/50',
                        row > 0 && 'border-t border-border/50',
                        !inMonth
                          ? 'bg-background/40 opacity-50 hover:opacity-75'
                          : weekend
                            ? 'bg-surface/30 hover:bg-surface/60'
                            : 'bg-transparent hover:bg-surface/50',
                        isTodayCell && 'bg-primary/[0.04]',
                        isSelected && 'bg-primary/[0.07] ring-1 ring-inset ring-primary/70',
                      )}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span
                          className={cn(
                            'inline-flex size-6 items-center justify-center rounded-full text-xs tabular-nums transition-colors',
                            isTodayCell
                              ? 'bg-primary font-semibold text-primary-foreground shadow-xs'
                              : inMonth
                                ? 'font-medium text-foreground'
                                : 'text-muted-foreground',
                          )}
                        >
                          {date.getDate()}
                        </span>
                        <div className="flex items-center gap-1">
                          {dayTasks.length > 0 && (
                            <span
                              className={cn(
                                'rounded-full px-1.5 py-px font-mono text-[10px] tabular-nums',
                                doneTasks === dayTasks.length
                                  ? 'bg-success/15 text-success'
                                  : 'bg-surface-2/90 text-muted-foreground',
                              )}
                              title={`${doneTasks} of ${dayTasks.length} tasks done`}
                            >
                              {doneTasks}/{dayTasks.length}
                            </span>
                          )}
                          {hasDailyNote && (
                            <span
                              className="size-1.5 rounded-full bg-primary/70"
                              title="Daily note exists"
                              aria-label="Daily note exists"
                            />
                          )}
                        </div>
                      </div>

                      <div className="flex min-h-0 flex-1 flex-col gap-0.5 overflow-hidden">
                        {shownEvents.map((event) => <PlannerEventLine key={event.id} event={event} compact />)}
                        {shownTasks.map((task) => (
                          <div
                            key={task.id}
                            title={task.title}
                            className="flex min-w-0 items-center gap-1.5 rounded-md bg-surface-2/60 px-1.5 py-0.5 text-xxs leading-tight"
                          >
                            <span
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                task.status === 'Done' ? 'bg-success' : PRIORITY_DOT[task.priority],
                              )}
                              aria-hidden="true"
                            />
                            <span className={cn('min-w-0 truncate', task.status === 'Done' ? 'text-muted-foreground line-through' : 'text-foreground/90')}>
                              {task.title}
                            </span>
                          </div>
                        ))}
                        {shownNotes.map((note) => (
                          <button
                            key={note.id}
                            type="button"
                            onClick={(event) => { event.stopPropagation(); onOpenNote(note.id); }}
                            title={note.title || 'Untitled'}
                            className="flex min-w-0 items-center gap-1 rounded-md bg-primary/10 px-1.5 py-0.5 text-left text-xxs leading-tight text-foreground transition-colors hover:bg-primary/20"
                          >
                            <FileText className="size-2.5 shrink-0 text-primary/80" aria-hidden="true" />
                            <span className="truncate">{note.title || 'Untitled'}</span>
                          </button>
                        ))}
                        {hiddenCount > 0 && (
                          <span className="px-1.5 text-xxs font-medium text-muted-foreground">+{hiddenCount} more</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        {/* Docked Day Inspector panel — replaces cramped floating popovers */}
        {selected && (
          <aside
            aria-label={`Day inspector for ${dayKey(selected)}`}
            className="flex w-80 shrink-0 flex-col border-l border-border/75 bg-card/75 lg:w-[22rem]"
          >
            <DayInspectorPanel
              date={selected}
              isToday={sameDay(selected, today)}
              dayNotes={byDay.get(dayKey(selected)) ?? []}
              dayEvents={plannerCalendars.eventsOn(dayKey(selected))}
              data={data}
              onOpenNote={onOpenNote}
              onOpenDayView={onOpenDayView}
              onClose={closeDay}
              blockId={selectedBlock}
              onSelectBlock={setSelectedBlock}
              paraEnabled={paraEnabled}
              routinesEnabled={routinesEnabled}
              hobbiesEnabled={hobbiesEnabled}
              musicEnabled={musicEnabled}
              electronicsEnabled={electronicsEnabled}
              homelabEnabled={homelabEnabled}
              styleEnabled={styleEnabled}
              ttrpgEnabled={ttrpgEnabled}
              businessEnabled={businessEnabled}
              lifeConfigs={enabledLifeConfigs}
            />
          </aside>
        )}
      </div>
    </div>
  );
}

function DayInspectorPanel({
  date,
  isToday,
  dayNotes,
  dayEvents,
  data,
  onOpenNote,
  onOpenDayView,
  onClose,
  blockId,
  onSelectBlock,
  paraEnabled,
  routinesEnabled,
  hobbiesEnabled,
  musicEnabled,
  electronicsEnabled,
  homelabEnabled,
  styleEnabled,
  ttrpgEnabled,
  businessEnabled,
  lifeConfigs,
}: {
  date: Date;
  isToday: boolean;
  dayNotes: CoreNote[];
  dayEvents: PlannerEvent[];
  data: WorkspaceData;
  onOpenNote: (id: number) => void;
  onOpenDayView?: (date: string, blockId?: DayBlockId) => void;
  onClose: () => void;
  blockId: DayBlockId | null;
  onSelectBlock: (id: DayBlockId | null) => void;
  paraEnabled: boolean;
  routinesEnabled: boolean;
  hobbiesEnabled: boolean;
  musicEnabled: boolean;
  electronicsEnabled: boolean;
  homelabEnabled: boolean;
  styleEnabled: boolean;
  ttrpgEnabled: boolean;
  businessEnabled: boolean;
  lifeConfigs: LifePluginConfig[];
}) {
  const [para, persistPara] = useParaStore();
  const [meals] = useMealPlannerStore();
  const [workouts] = useWorkoutPlannerStore();
  const [health] = useHealthTrackerStore();
  const [household] = useHouseholdStore();
  const [applications] = useJobApplicationsStore();
  const [education] = useEducationStore();
  const [routines] = useRoutinesStore();
  const [hobbies] = useHobbyStore();
  const [music] = useMusicStore();
  const [electronics] = useElectronicsStore();
  const [homelab] = useHomelabStore();
  const [wardrobe] = useWardrobeStore();
  const [ttrpg] = useTtrpgStore();
  const [business] = useBusinessAdminStore();
  const lifeCollections = useLifeCollections(lifeConfigs.map((config) => config.id));

  const [quickTitle, setQuickTitle] = useState('');
  const [showEmptyBlocks, setShowEmptyBlocks] = useState(false);

  const dateId = dayKey(date);
  const dailyNote = findDailyNote(data.notes, dateId);
  const body = dailyNote?.markdownContent ?? dailyNote?.content ?? '';
  const overview = calendarBlockOverview(
    dateId,
    body,
    para,
    meals,
    workouts,
    education,
    routinesEnabled ? routines : undefined,
    lifeConfigs.map((config) => ({ config, data: lifeCollections[config.id] })),
    hobbiesEnabled ? hobbies : undefined,
    musicEnabled ? music : undefined,
    electronicsEnabled ? electronics : undefined,
    homelabEnabled ? homelab : undefined,
    styleEnabled ? wardrobe : undefined,
    ttrpgEnabled ? ttrpg : undefined,
    businessEnabled ? business : undefined,
    lifeConfigs.some((config) => config.id === 'health-tracker') ? health : undefined,
    lifeConfigs.some((config) => config.id === 'home-maintenance') ? household : undefined,
    applications,
  );

  const scheduledTasks = useMemo(
    () => para.tasks.filter((task) => !task.archivedAt && task.doDate === dateId),
    [para.tasks, dateId],
  );
  const unblockedTasks = useMemo(
    () => scheduledTasks.filter((task) => !task.blockId),
    [scheduledTasks],
  );

  const addQuickTask = () => {
    const title = quickTitle.trim();
    if (!title) return;
    const task: ParaTask = {
      id: newParaId('task'),
      title,
      status: 'Scheduled',
      priority: 'P2',
      energy: 'Medium',
      doDate: dateId,
      tags: [],
    };
    if (persistPara((current) => ({ ...current, tasks: [task, ...current.tasks] }))) {
      setQuickTitle('');
    }
  };

  const toggleTask = (id: string, done: boolean) => {
    persistPara((current) => ({
      ...current,
      tasks: current.tasks.map((task) => (task.id === id ? { ...task, status: done ? 'Done' : 'Next' } : task)),
    }));
  };

  const openDayNote = async () => {
    const note = dailyNote ?? (await data.createNote(dateId, dailyTemplate(dateId)));
    if (note) onOpenNote(note.id);
  };

  const selectedBlockDef = DAY_BLOCKS.find((block) => block.id === blockId);

  if (selectedBlockDef) {
    const items = overview[selectedBlockDef.id];
    const tone = BLOCK_TONE[selectedBlockDef.color];
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <header className="flex flex-col gap-2 border-b border-border/75 p-3.5">
          <div className="flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => onSelectBlock(null)}
              className="inline-flex items-center gap-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
            >
              <ArrowLeft className="size-3.5" aria-hidden="true" />
              Back to day
            </button>
            <Button size="icon-sm" variant="ghost" className="h-7 w-7" onClick={onClose} aria-label="Close inspector">
              <X className="size-4" />
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <span className={cn('size-2.5 shrink-0 rounded-full', tone.dot)} aria-hidden="true" />
            <h3 className="min-w-0 flex-1 truncate text-sm font-semibold">{dayBlockName(selectedBlockDef)}</h3>
            <span className="shrink-0 font-mono text-xs tabular-nums text-muted-foreground">
              {selectedBlockDef.start}–{selectedBlockDef.end}
            </span>
          </div>
          <p className="text-xs text-muted-foreground">{selectedBlockDef.taskTypes}</p>
          {onOpenDayView && (
            <Button
              size="sm"
              variant="outline"
              className="h-7 self-start rounded-lg text-xs"
              onClick={() => onOpenDayView(dateId, selectedBlockDef.id)}
            >
              Edit in Day view
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Button>
          )}
        </header>

        <ScrollArea className="flex-1">
          {items.length === 0 ? (
            <p className="p-4 text-xs text-muted-foreground">Nothing assigned to this block.</p>
          ) : (
            <ul className="flex flex-col gap-1 p-2.5">
              {items.map((item) => (
                <li
                  key={`${item.source}-${item.id}`}
                  className="flex items-start gap-2.5 rounded-lg border border-border/50 bg-surface/40 px-2.5 py-2"
                >
                  {item.done
                    ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-success" aria-label="Done" />
                    : <Circle className="mt-0.5 size-4 shrink-0 text-muted-foreground/60" aria-label="Open" />}
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate text-xs font-medium', item.done && 'text-muted-foreground line-through')}>
                      {item.title}
                    </p>
                    {item.detail && <p className="truncate text-xxs text-muted-foreground">{item.detail}</p>}
                  </div>
                  <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 text-xxs text-muted-foreground">
                    {item.source}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </ScrollArea>
      </div>
    );
  }

  const populatedBlocks = DAY_BLOCKS.filter((block) => overview[block.id].length > 0);
  const emptyBlocks = DAY_BLOCKS.filter((block) => overview[block.id].length === 0);
  const totalBlocked = populatedBlocks.reduce((sum, block) => sum + overview[block.id].length, 0);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Header */}
      <header className="flex flex-col gap-2.5 border-b border-border/75 p-3.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                {date.toLocaleDateString('en-GB', { weekday: 'long' })}
              </span>
              {isToday && (
                <span className="rounded-full bg-primary/15 px-1.5 py-px text-xxs font-medium text-primary">Today</span>
              )}
            </div>
            <h3 className="text-base font-semibold tracking-tight">
              {date.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}
            </h3>
            <p className="text-xxs text-muted-foreground">
              {dayEvents.length} event{dayEvents.length === 1 ? '' : 's'} · {totalBlocked + unblockedTasks.length} item{totalBlocked + unblockedTasks.length === 1 ? '' : 's'} · {dayNotes.length} note{dayNotes.length === 1 ? '' : 's'}
            </p>
          </div>
          <Button size="icon-sm" variant="ghost" className="h-7 w-7 shrink-0" onClick={onClose} aria-label="Close inspector">
            <X className="size-4" />
          </Button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {onOpenDayView && (
            <Button size="sm" variant="primary" className="h-7 flex-1 rounded-lg text-xs" onClick={() => onOpenDayView(dateId)}>
              Open Day view
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Button>
          )}
          <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" onClick={() => void openDayNote()}>
            <NotebookPen className="size-3.5" aria-hidden="true" />
            {dailyNote ? 'Day note' : 'Create note'}
          </Button>
        </div>

        {/* Inline quick-add task for this date */}
        {paraEnabled && (
          <div className="flex items-center gap-1.5 pt-0.5">
            <div className="relative min-w-0 flex-1">
              <Plus className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={quickTitle}
                onChange={(event) => setQuickTitle(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Enter') addQuickTask(); if (event.key === 'Escape') setQuickTitle(''); }}
                placeholder="Schedule a task for this day…"
                aria-label={`Schedule task for ${dateId}`}
                className="h-8 rounded-lg border-border/75 bg-background/80 pl-8 text-xs shadow-none"
              />
            </div>
            {quickTitle.trim() && (
              <Button size="sm" variant="primary" className="h-8 rounded-lg px-2.5 text-xs" onClick={addQuickTask}>
                Add
              </Button>
            )}
          </div>
        )}
      </header>

      <ScrollArea className="flex-1">
        <div className="flex flex-col gap-4 p-3.5">
          {/* Calendar Events */}
          {dayEvents.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Events</h4>
              {dayEvents.map((event) => (
                <div
                  key={event.id}
                  className="flex items-center gap-2.5 rounded-lg border border-border/60 bg-surface/55 px-2.5 py-2"
                >
                  <span
                    className="h-7 w-1 shrink-0 rounded-full"
                    style={{ backgroundColor: event.color || 'var(--muted-foreground)' }}
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-medium">{event.title}</p>
                    <p className="flex items-center gap-1.5 truncate text-xxs text-muted-foreground">
                      <span className="font-mono tabular-nums">
                        {event.allDay ? 'All day' : `${event.start}${event.end ? `–${event.end}` : ''}`}
                      </span>
                      <span className="truncate">· {event.calendarName}</span>
                      {event.location && <><MapPin className="size-2.5 shrink-0" aria-hidden="true" /><span className="truncate">{event.location}</span></>}
                    </p>
                  </div>
                </div>
              ))}
            </section>
          )}

          {/* Unblocked scheduled tasks */}
          {unblockedTasks.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Scheduled tasks</h4>
              {unblockedTasks.map((task) => (
                <div
                  key={task.id}
                  className="flex items-center gap-2 rounded-lg border border-border/55 bg-surface/45 px-2.5 py-1.5"
                >
                  <Checkbox
                    checked={task.status === 'Done'}
                    aria-label={`Mark ${task.title} ${task.status === 'Done' ? 'open' : 'done'}`}
                    onCheckedChange={(checked) => toggleTask(task.id, checked === true)}
                  />
                  <span className={cn('min-w-0 flex-1 truncate text-xs', task.status === 'Done' && 'text-muted-foreground line-through')}>
                    {task.title}
                  </span>
                  <span className={cn('size-1.5 shrink-0 rounded-full', PRIORITY_DOT[task.priority])} title={task.priority} aria-hidden="true" />
                </div>
              ))}
            </section>
          )}

          {/* Timeblocks */}
          <section className="flex flex-col gap-1.5">
            <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Timeblocks</h4>
            {populatedBlocks.length === 0 ? (
              <p className="rounded-lg border border-dashed border-border/60 px-3 py-2.5 text-xs text-muted-foreground">
                No items planned in timeblocks yet.
              </p>
            ) : (
              populatedBlocks.map((block) => {
                const items = overview[block.id];
                const done = items.filter((item) => item.done).length;
                const tone = BLOCK_TONE[block.color];
                return (
                  <button
                    key={block.id}
                    type="button"
                    onClick={() => onSelectBlock(block.id)}
                    className="flex w-full items-center gap-2.5 rounded-lg border border-border/65 bg-surface/55 px-2.5 py-2 text-left transition-colors hover:border-border hover:bg-surface-2/60"
                  >
                    <span className={cn('size-2 shrink-0 rounded-full', tone.dot)} aria-hidden="true" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium">{dayBlockName(block)}</p>
                      <p className="font-mono text-xxs tabular-nums text-muted-foreground">{block.start}–{block.end}</p>
                    </div>
                    <span className="rounded-full bg-surface-2 px-1.5 py-0.5 font-mono text-xxs tabular-nums text-muted-foreground">
                      {done}/{items.length}
                    </span>
                    <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  </button>
                );
              })
            )}

            {emptyBlocks.length > 0 && (
              <div className="pt-1">
                <button
                  type="button"
                  onClick={() => setShowEmptyBlocks((current) => !current)}
                  className="inline-flex items-center gap-1 text-xxs font-medium text-muted-foreground transition-colors hover:text-foreground"
                >
                  <ChevronDown className={cn('size-3 transition-transform', !showEmptyBlocks && '-rotate-90')} aria-hidden="true" />
                  {showEmptyBlocks ? 'Hide empty blocks' : `Empty blocks (${emptyBlocks.length})`}
                </button>
                {showEmptyBlocks && (
                  <div className="mt-1.5 flex flex-col gap-1">
                    {emptyBlocks.map((block) => (
                      <button
                        key={block.id}
                        type="button"
                        onClick={() => onSelectBlock(block.id)}
                        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-2/60 hover:text-foreground"
                      >
                        <span className={cn('size-1.5 shrink-0 rounded-full opacity-75', BLOCK_TONE[block.color].dot)} aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{dayBlockName(block)}</span>
                        <span className="font-mono text-xxs tabular-nums opacity-75">{block.start}–{block.end}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}
          </section>

          {/* Linked Notes */}
          {dayNotes.length > 0 && (
            <section className="flex flex-col gap-1.5">
              <h4 className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">Notes</h4>
              {dayNotes.map((note) => (
                <button
                  key={note.id}
                  type="button"
                  onClick={() => onOpenNote(note.id)}
                  className="flex items-center gap-2 rounded-lg border border-border/55 bg-surface/45 px-2.5 py-1.5 text-left text-xs transition-colors hover:border-border hover:bg-surface-2/70"
                >
                  <FileText className="size-3.5 shrink-0 text-primary/80" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate font-medium">{note.title || 'Untitled'}</span>
                  <ArrowUpRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
                </button>
              ))}
            </section>
          )}
        </div>
      </ScrollArea>
    </div>
  );
}
