// PARA inside Planner & Calendar (2026-11-23): quick capture, the next tasks to plan, focus sessions on
// tasks, the day's journal and the arcs strip. Each panel reads the shared PARA record directly.
import { TaskAgentButton } from '../praxis/TaskAgentButton';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRight, Box, CalendarPlus, Check, ChevronDown, Clock, FolderKanban, Inbox, ListTodo, Map as MapIcon, Pause, Play, Plus, Square, Timer, X } from 'lucide-react';
import { Button, Input, Popover, PopoverContent, PopoverTrigger, Progress, ToastAction, cn, useToast } from '@/ui';
import { ChoiceInline } from './viewkit';
import { DAY_BLOCKS, dayBlockName, type DayBlockId } from './dayBlocks';
import { BLOCK_TONE, dateOf } from './plannerDayUtils';
import { newParaId, type InboxKind, type ParaData, type ParaInboxItem, type ParaTask } from './para';
import { routeCapture, type ParaDestination } from '../../packs/para/paraRouting';
import { useParaStore } from './useParaStore';
import { addFocusSession, focusMinutesOn, formatMinutes, useFocusSessions } from './focusSessions';
import { nextUpTasks, activeArcs } from './plannerParaModel';

const KINDS: InboxKind[] = ['Thought', 'Task', 'Idea', 'Link'];
const DESTINATIONS: { value: ParaDestination; label: string; icon: typeof ListTodo; key: keyof Pick<ParaData, 'tasks' | 'projects' | 'areas' | 'resources'> }[] = [
  { value: 'task', label: 'Task', icon: ListTodo, key: 'tasks' },
  { value: 'project', label: 'Project', icon: FolderKanban, key: 'projects' },
  { value: 'area', label: 'Area', icon: MapIcon, key: 'areas' },
  { value: 'resource', label: 'Resource', icon: Box, key: 'resources' },
];

const PRIORITY_DOT: Record<ParaTask['priority'], string> = {
  P1: 'bg-destructive',
  P2: 'bg-warning',
  P3: 'bg-primary',
  P4: 'bg-muted-foreground/50',
};

/** Toolbar capture box: drops thoughts, tasks, ideas and links into the PARA inbox and files them inline. */
export function PlannerCapture() {
  const [para, persist, ready] = useParaStore();
  const { toast } = useToast();
  const [title, setTitle] = useState('');
  const [kind, setKind] = useState<InboxKind>('Thought');
  const capture = () => {
    const text = title.trim();
    if (!text) return;
    // A link typed into the box keeps its URL as the detail, which is what routing reads.
    const detail = kind === 'Link' && /^https?:\/\//i.test(text) ? text : undefined;
    const item: ParaInboxItem = { id: newParaId('capture'), title: text, kind, detail, capturedAt: new Date().toISOString() };
    if (persist((current) => ({ ...current, inbox: [item, ...current.inbox] }))) setTitle('');
  };
  const route = (item: ParaInboxItem, destination: (typeof DESTINATIONS)[number]) => {
    let createdId: string | undefined;
    const filed = persist((current) => {
      const next = routeCapture(current, item, destination.value);
      createdId = (next[destination.key] as Array<{ id: string }>)[0]?.id;
      return next;
    });
    if (!filed) return;
    // Undo reverses only this filing, so edits made meanwhile (for example a day-note sync) are kept.
    const undo = () => persist((current) => ({
      ...current,
      inbox: [item, ...current.inbox.filter((entry) => entry.id !== item.id)],
      [destination.key]: (current[destination.key] as Array<{ id: string }>).filter((entry) => entry.id !== createdId),
    }));
    toast({
      title: `Filed as ${destination.label.toLowerCase()}`,
      description: `“${item.title}” left the inbox.`,
      action: <ToastAction altText={`Undo filing ${item.title}`} onClick={undo}>Undo</ToastAction>,
    });
  };
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 px-2.5 text-xs shadow-none hover:bg-surface">
          <Inbox className="size-3.5 text-muted-foreground" aria-hidden="true" />
          <span>Capture</span>
          {para.inbox.length > 0 && (
            <span className="rounded-full bg-primary/15 px-1.5 py-px text-xxs font-medium tabular-nums text-primary">
              {para.inbox.length}
            </span>
          )}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-96 flex-col gap-3 rounded-xl border-border/80 p-3 shadow-lg">
        <div className="flex gap-1.5">
          <Input
            autoFocus
            value={title}
            disabled={!ready}
            onChange={(event) => setTitle(event.target.value)}
            onKeyDown={(event) => { if (event.key === 'Enter') capture(); }}
            placeholder="Capture a thought, task, idea or link…"
            aria-label="Capture"
            className="h-8 rounded-lg text-sm"
          />
          <Button size="sm" variant="primary" className="h-8 px-2.5" disabled={!ready || !title.trim()} onClick={capture} aria-label="Add to inbox">
            <Plus className="size-4" />
          </Button>
        </div>

        <div className="flex rounded-lg bg-surface-2/80 p-0.5" role="radiogroup" aria-label="Capture kind">
          {KINDS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={kind === value}
              onClick={() => setKind(value)}
              className={cn(
                'flex-1 rounded-md py-1 text-xxs font-medium transition-colors',
                kind === value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {value}
            </button>
          ))}
        </div>

        <div className="flex max-h-72 flex-col gap-1.5 overflow-y-auto">
          {para.inbox.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">Inbox is clear.</p>
          ) : (
            para.inbox.map((item) => (
              <div key={item.id} className="flex flex-col gap-1.5 rounded-lg border border-border/60 bg-surface/50 p-2">
                <div className="flex items-center gap-2">
                  <span className="shrink-0 rounded-full bg-surface-2 px-1.5 py-0.5 text-xxs font-medium text-muted-foreground">{item.kind}</span>
                  <span className="min-w-0 flex-1 truncate text-xs font-medium">{item.title}</span>
                </div>
                <div className="flex flex-wrap gap-1" role="group" aria-label={`File ${item.title}`}>
                  {DESTINATIONS.map((destination) => (
                    <Button
                      key={destination.value}
                      size="sm"
                      variant={destination.value === 'task' ? 'primary' : 'outline'}
                      className="h-6 rounded-md px-2 text-xxs"
                      onClick={() => route(item, destination)}
                    >
                      <destination.icon className="size-3" aria-hidden="true" />
                      {destination.label}
                    </Button>
                  ))}
                </div>
              </div>
            ))
          )}
        </div>
      </PopoverContent>
    </Popover>
  );
}


const BLOCK_OPTIONS = DAY_BLOCKS.map((block) => ({ value: block.id, label: block.label }));

/** "Plan" button: pick the do date and day block of a task. Used by Next up and the Tasks sheet. */
export function PlanTaskControl({ task, defaultDate, onPlan }: { task: ParaTask; defaultDate: string; onPlan: (doDate: string | undefined, blockId: DayBlockId | undefined) => void }) {
  const [open, setOpen] = useState(false);
  const [date, setDate] = useState(task.doDate ?? defaultDate);
  const [block, setBlock] = useState<string>(task.blockId ?? '');
  return (
    <Popover open={open} onOpenChange={(next) => { setOpen(next); if (next) { setDate(task.doDate ?? defaultDate); setBlock(task.blockId ?? ''); } }}>
      <PopoverTrigger asChild>
        <Button size="sm" variant="outline" className="h-7 px-2 text-xs" aria-label={`Plan ${task.title}`}><CalendarPlus aria-hidden="true" />Plan</Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="flex w-72 flex-col gap-2 rounded-xl border-border/80 p-3 shadow-lg">
        <label className="flex flex-col gap-1 text-xs text-muted-foreground">Do date
          <Input type="date" value={date} onChange={(event) => setDate(event.target.value)} className="h-8 text-sm text-foreground" />
        </label>
        <ChoiceInline label="Day block" value={block} onChange={setBlock} options={BLOCK_OPTIONS} clearable clearLabel="No block" placeholder="No block" className="w-full" />
        <div className="flex justify-between gap-2 pt-1">
          {task.doDate && <Button size="sm" variant="ghost" onClick={() => { onPlan(undefined, undefined); setOpen(false); }}>Unplan</Button>}
          <Button size="sm" variant="primary" className="ml-auto" disabled={!date} onClick={() => { onPlan(date, (block || undefined) as DayBlockId | undefined); setOpen(false); }}>Plan</Button>
        </div>
      </PopoverContent>
    </Popover>
  );
}


/** Compact popover that assigns a task to any timeblock (or anytime today) in one click. */
export function DayBlockPicker({
  taskTitle,
  trigger,
  onPickBlock,
  onPickToday,
  onMarkDone,
  align = 'end',
}: {
  taskTitle: string;
  trigger: React.ReactNode;
  onPickBlock: (blockId: DayBlockId) => void;
  onPickToday?: () => void;
  onMarkDone?: () => void;
  align?: 'start' | 'center' | 'end';
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent align={align} className="w-60 rounded-xl border-border/80 p-1.5 shadow-lg">
        <div className="px-2 py-1 text-xxs font-medium text-muted-foreground truncate" title={taskTitle}>
          Schedule “{taskTitle}”
        </div>
        {onPickToday && (
          <>
            <button
              type="button"
              onClick={() => { onPickToday(); setOpen(false); }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-foreground transition-colors hover:bg-surface-2"
            >
              <CalendarPlus className="size-3.5 text-primary" aria-hidden="true" />
              <span>Anytime today</span>
            </button>
            <div className="my-1 h-px bg-border/60" />
          </>
        )}
        <div className="flex flex-col gap-0.5" role="group" aria-label={`Assign ${taskTitle} to a day block`}>
          {DAY_BLOCKS.map((block) => (
            <button
              key={block.id}
              type="button"
              onClick={() => { onPickBlock(block.id); setOpen(false); }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs transition-colors hover:bg-surface-2"
            >
              <span className={cn('size-2 shrink-0 rounded-full', BLOCK_TONE[block.color].dot)} aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate text-foreground/90">{dayBlockName(block)}</span>
              <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{block.start}</span>
            </button>
          ))}
        </div>
        {onMarkDone && (
          <>
            <div className="my-1 h-px bg-border/60" />
            <button
              type="button"
              onClick={() => { onMarkDone(); setOpen(false); }}
              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-muted-foreground transition-colors hover:bg-surface-2 hover:text-foreground"
            >
              <Check className="size-3.5 text-success" aria-hidden="true" />
              <span>Mark done</span>
            </button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

/** Day sidebar card: compact scannable queue of open tasks with 1-click timeblock scheduling. */
export function PlannerNextUp({ date, onOpenTasks }: { date: string; onOpenTasks: () => void }) {
  const [para, persist] = useParaStore();
  const [expanded, setExpanded] = useState(false);
  const tasks = useMemo(() => nextUpTasks(para, date), [para, date]);
  const projectName = (id?: string) => para.projects.find((project) => project.id === id)?.name;
  const plan = (id: string, doDate: string | undefined, blockId: DayBlockId | undefined) =>
    persist((current) => ({ ...current, tasks: current.tasks.map((task) => task.id === id ? { ...task, doDate, blockId, status: doDate && task.status === 'Inbox' ? 'Scheduled' : task.status } : task) }));
  const markDone = (id: string) =>
    persist((current) => ({ ...current, tasks: current.tasks.map((task) => task.id === id ? { ...task, status: 'Done' } : task) }));

  if (tasks.length === 0) return null;
  const visible = expanded ? tasks : tasks.slice(0, 5);
  const hiddenCount = tasks.length - visible.length;

  return (
    <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <h3 className="text-xs font-semibold tracking-tight text-foreground">Next up</h3>
          <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-xxs tabular-nums text-muted-foreground">
            {tasks.length}
          </span>
        </div>
        <Button size="sm" variant="ghost" className="h-6 px-1.5 text-xxs text-muted-foreground hover:text-foreground" onClick={onOpenTasks}>
          All <ArrowRight className="size-3" aria-hidden="true" />
        </Button>
      </div>

      <div className="-mx-1.5 flex flex-col gap-0.5">
        {visible.map((task) => {
          const proj = projectName(task.projectId);
          const overdue = Boolean(task.doDate && task.doDate < date);
          const overdueLabel = overdue && task.doDate
            ? dateOf(task.doDate).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
            : undefined;
          return (
            <div
              key={task.id}
              className="group flex items-center gap-1.5 rounded-lg px-2 py-1.5 transition-colors hover:bg-surface-2/75"
            >
              <DayBlockPicker
                taskTitle={task.title}
                onPickToday={() => plan(task.id, date, undefined)}
                onPickBlock={(blockId) => plan(task.id, date, blockId)}
                onMarkDone={() => markDone(task.id)}
                trigger={
                  <button
                    type="button"
                    className="flex min-w-0 flex-1 items-start gap-2 text-left focus-visible:outline-none"
                    aria-label={`Schedule ${task.title}`}
                  >
                    <span
                      className={cn('mt-1.5 size-1.5 shrink-0 rounded-full', PRIORITY_DOT[task.priority])}
                      title={`${task.priority} priority`}
                      aria-hidden="true"
                    />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate text-xs font-medium text-foreground/95 group-hover:text-foreground" title={task.title}>
                        {task.title}
                      </span>
                      {(overdueLabel || proj || task.estimatedMinutes) && (
                        <span className="flex items-center gap-1 truncate text-xxs text-muted-foreground">
                          {overdueLabel && <span className="text-warning">{overdueLabel}</span>}
                          {overdueLabel && proj && <span aria-hidden="true">·</span>}
                          {proj && <span className="truncate">{proj}</span>}
                          {(overdueLabel || proj) && task.estimatedMinutes && <span aria-hidden="true">·</span>}
                          {task.estimatedMinutes && <span className="shrink-0 font-mono tabular-nums">~{formatMinutes(task.estimatedMinutes)}</span>}
                        </span>
                      )}
                    </span>
                  </button>
                }
              />

              <div className="flex shrink-0 items-center gap-0.5 opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 coarse:opacity-100">
                <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} />
                <Button
                  size="icon-sm"
                  variant="ghost"
                  className="h-6 w-6 text-muted-foreground hover:bg-background/80 hover:text-success"
                  title="Mark done"
                  aria-label={`Mark ${task.title} done`}
                  onClick={() => markDone(task.id)}
                >
                  <Check className="size-3.5" />
                </Button>
                <DayBlockPicker
                  taskTitle={task.title}
                  onPickToday={() => plan(task.id, date, undefined)}
                  onPickBlock={(blockId) => plan(task.id, date, blockId)}
                  onMarkDone={() => markDone(task.id)}
                  trigger={
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      className="h-6 w-6 text-muted-foreground hover:bg-background/80 hover:text-primary"
                      title="Schedule into a timeblock"
                      aria-label={`Put ${task.title} in a day block`}
                    >
                      <Clock className="size-3.5" />
                    </Button>
                  }
                />
              </div>
            </div>
          );
        })}
      </div>

      {(hiddenCount > 0 || expanded) && (
        <button
          type="button"
          onClick={() => setExpanded((current) => !current)}
          className="mt-1.5 inline-flex items-center gap-1 text-xxs font-medium text-muted-foreground transition-colors hover:text-foreground"
        >
          <ChevronDown className={cn('size-3 transition-transform', expanded && 'rotate-180')} aria-hidden="true" />
          {expanded ? 'Show fewer' : `${hiddenCount} more`}
        </button>
      )}
    </section>
  );
}

export interface FocusTarget { taskId?: string; title?: string; projectId?: string }

/** Focus bar under the Planner or Tasks toolbar: a countdown for one task (or none) that logs its minutes. */
export function PlannerFocusBar({ target, onClose, onExpand }: { target: FocusTarget; onClose: () => void; onExpand?: () => void }) {
  const sessions = useFocusSessions();
  const { toast } = useToast();
  const [length, setLength] = useState(25);
  const [startedAt, setStartedAt] = useState<number | null>(() => Date.now());
  const [banked, setBanked] = useState(0); // seconds run before the latest pause
  const [now, setNow] = useState(() => Date.now());
  const logged = useRef(false);
  useEffect(() => {
    if (startedAt === null) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [startedAt]);
  const elapsed = banked + (startedAt === null ? 0 : Math.max(0, Math.floor((now - startedAt) / 1000)));
  const totalSeconds = length * 60;
  const remaining = Math.max(0, totalSeconds - elapsed);
  const pct = totalSeconds > 0 ? Math.min(100, Math.round((elapsed / totalSeconds) * 100)) : 100;
  const log = (minutes: number) => {
    if (logged.current || minutes < 1) return;
    logged.current = true;
    sessions.set(addFocusSession(sessions.value, { taskId: target.taskId, taskTitle: target.title, projectId: target.projectId, minutes }));
    toast({ title: `${formatMinutes(minutes)} of focus logged`, description: target.title });
  };
  // Completes once when the countdown reaches zero; `log` guards against a second entry.
  useEffect(() => {
    if (remaining === 0 && startedAt !== null) { log(length); setStartedAt(null); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- log and length are read at completion time
  }, [remaining, startedAt]);
  const display = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  const pause = () => { setBanked(elapsed); setStartedAt(null); };
  const resume = () => { setNow(Date.now()); setStartedAt(Date.now()); };
  const stop = () => { log(Math.floor(elapsed / 60)); onClose(); };
  const done = remaining === 0;
  return (
    <div className="relative border-b border-border/70 bg-primary/[0.06]" role="region" aria-label="Focus session">
      <div className="flex flex-wrap items-center gap-3 px-4 py-2">
        <span className="inline-flex size-6 items-center justify-center rounded-md bg-primary/15 text-primary">
          <Timer className="size-3.5" aria-hidden="true" />
        </span>
        <span className="min-w-0 truncate text-sm font-medium">{target.title ?? 'Focus session'}</span>
        <span className="rounded-md bg-background/80 px-2 py-0.5 font-mono text-base font-semibold tabular-nums" aria-live="polite">
          {display}
        </span>
        {elapsed === 0 && (
          <div className="inline-flex rounded-lg bg-surface-2/80 p-0.5">
            {[25, 50, 90].map((value) => (
              <button
                key={value}
                type="button"
                onClick={() => setLength(value)}
                className={cn(
                  'rounded-md px-2 py-0.5 text-xs font-medium transition-colors',
                  length === value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {value}m
              </button>
            ))}
          </div>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {onExpand && (
            <Button size="sm" variant="ghost" className="h-7 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground" onClick={onExpand}>
              Full timer
            </Button>
          )}
          {!done && (startedAt === null
            ? <Button size="sm" variant="primary" className="h-7 rounded-lg text-xs" onClick={resume}><Play className="size-3" aria-hidden="true" />Resume</Button>
            : <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" onClick={pause}><Pause className="size-3" aria-hidden="true" />Pause</Button>)}
          {done
            ? <Button size="sm" variant="ghost" className="h-7 w-7 p-0" onClick={onClose} aria-label="Close focus bar"><X className="size-4" /></Button>
            : <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" onClick={stop}><Square className="size-3" aria-hidden="true" />Stop &amp; log</Button>}
        </div>
      </div>
      <div className="h-0.5 w-full bg-border/40" aria-hidden="true">
        <div className="h-full bg-primary transition-[width] duration-700" style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** Day sidebar card: focus time on this day, by task. */
export function PlannerFocusToday({ date }: { date: string }) {
  const sessions = useFocusSessions().value;
  const total = focusMinutesOn(sessions, date);
  const byTask = useMemo(() => {
    const totals = new Map<string, number>();
    for (const session of sessions) {
      const day = new Date(session.completedAt);
      const key = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, '0')}-${String(day.getDate()).padStart(2, '0')}`;
      if (key !== date) continue;
      const label = session.taskTitle ?? session.noteTitle ?? 'Unlinked';
      totals.set(label, (totals.get(label) ?? 0) + session.minutes);
    }
    return [...totals.entries()].sort((a, b) => b[1] - a[1]);
  }, [sessions, date]);
  if (total === 0) return null;
  return (
    <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h3 className="text-xs font-semibold tracking-tight text-foreground">Focus logged</h3>
        <span className="rounded-full bg-primary/15 px-2 py-0.5 text-xxs font-medium tabular-nums text-primary">
          {formatMinutes(total)}
        </span>
      </div>
      <div className="flex flex-col gap-1.5">
        {byTask.map(([label, minutes]) => (
          <div key={label} className="flex items-center justify-between gap-2 text-xs">
            <span className="truncate text-foreground/90">{label}</span>
            <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{formatMinutes(minutes)}</span>
          </div>
        ))}
      </div>
    </section>
  );
}


/** Compact strip above Week, Month and Year: where the active arcs stand. */
export function PlannerArcsStrip({ onOpenArcs }: { onOpenArcs: () => void }) {
  const [para] = useParaStore();
  const arcs = activeArcs(para);
  if (arcs.length === 0) return null;
  return (
    <div className="flex items-center gap-2 overflow-x-auto border-b border-border/60 bg-surface/35 px-4 py-1.5" role="list" aria-label="Active arcs">
      <span className="shrink-0 text-xxs font-medium uppercase tracking-wider text-muted-foreground/80">Arcs</span>
      {arcs.map((arc) => (
        <button
          key={arc.id}
          type="button"
          role="listitem"
          onClick={onOpenArcs}
          title={arc.horizon ? `${arc.title} · ${arc.horizon}` : arc.title}
          className="flex max-w-[14rem] shrink-0 items-center gap-2 rounded-lg border border-border/60 bg-background/70 px-2.5 py-1 text-left transition-colors hover:border-border hover:bg-surface"
        >
          <span className="truncate text-xs font-medium text-foreground/90">{arc.title}</span>
          <Progress value={arc.progress} className="h-1 w-10 shrink-0" aria-label={`${arc.title} progress`} />
          <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">{Math.round(arc.progress)}%</span>
        </button>
      ))}
    </div>
  );
}
