// Focus Timer integrated with PARA Tasks & Notes: pick any open task (or jump in
// via `?task=<id>`), run a countdown with progress, stop & log partial blocks,
// mark tasks done on the spot, and browse task-linked focus history.
import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowRight, Check, CheckCircle2, Clock3, FileText, FolderKanban, ListTodo,
  Pause, Play, RefreshCw, Square, Timer, X,
} from 'lucide-react';
import { Button, Checkbox, Combobox, Progress, ScrollArea, cn, useToast } from '@/ui';
import {
  addFocusSession, focusMinutesFor, focusMinutesOn, formatMinutes, useFocusSessions,
} from './focusSessions';
import { useParaStore } from './useParaStore';
import { isoDay, type ParaTask, type Priority } from './para';
import { PluginStateNotice } from './plugins/PluginStateNotice';
import type { WorkspaceViewProps } from './plugins/types';

const PRESETS = [15, 25, 50, 90] as const;

const PRIORITY_RANK: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const PRIORITY_DOT: Record<Priority, string> = {
  P1: 'bg-destructive',
  P2: 'bg-warning',
  P3: 'bg-primary',
  P4: 'bg-muted-foreground/50',
};

export function FocusTimerView({ data, selectedId, navigateView }: WorkspaceViewProps) {
  const { toast } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const [para, persistPara] = useParaStore();
  const record = useFocusSessions();
  const sessions = record.value;
  const today = isoDay();

  const [minutes, setMinutes] = useState(25);
  const [remaining, setRemaining] = useState(25 * 60);
  const [running, setRunning] = useState(false);
  const [taskId, setTaskId] = useState<string>(() => searchParams.get('task') ?? '');
  const [noteId, setNoteId] = useState<string>(() => (selectedId != null ? String(selectedId) : ''));

  const startedFor = useRef(minutes);
  const elapsedSeconds = Math.max(0, startedFor.current * 60 - remaining);

  // Sync `?task=<id>` deep-link (e.g. from ParaTasksView -> Focus).
  const linkedTaskParam = searchParams.get('task');
  useEffect(() => {
    if (!linkedTaskParam) return;
    setTaskId(linkedTaskParam);
    setSearchParams((params) => { params.delete('task'); return params; }, { replace: true });
  }, [linkedTaskParam, setSearchParams]);

  const projectsById = useMemo(
    () => new Map(para.projects.filter((p) => !p.archivedAt).map((p) => [p.id, p.name || 'Untitled project'])),
    [para.projects],
  );

  const openTasks = useMemo(() => {
    return para.tasks
      .filter((task) => !task.archivedAt && task.status !== 'Done')
      .sort((a, b) => {
        const aToday = a.doDate === today ? 0 : a.doDate && a.doDate < today ? 1 : 2;
        const bToday = b.doDate === today ? 0 : b.doDate && b.doDate < today ? 1 : 2;
        return aToday - bToday || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority] || a.title.localeCompare(b.title);
      });
  }, [para.tasks, today]);

  const activeTask: ParaTask | undefined = useMemo(
    () => para.tasks.find((task) => task.id === taskId && !task.archivedAt),
    [para.tasks, taskId],
  );

  const activeNote = useMemo(
    () => (noteId ? data.notes.find((n) => String(n.id) === noteId) : undefined),
    [data.notes, noteId],
  );

  const taskOptions = useMemo(() => [
    { value: '', label: 'No task (free focus)' },
    ...openTasks.map((task) => {
      const proj = task.projectId ? projectsById.get(task.projectId) : undefined;
      return {
        value: task.id,
        label: proj ? `${task.title} · ${proj}` : task.title,
        keywords: [task.title, proj ?? '', task.priority],
      };
    }),
  ], [openTasks, projectsById]);

  const noteOptions = useMemo(() => [
    { value: '', label: 'No note' },
    ...data.notes.map((note) => ({ value: String(note.id), label: note.title || 'Untitled Note' })),
  ], [data.notes]);

  const logSession = (loggedMinutes: number) => {
    if (loggedMinutes < 1) return;
    const next = addFocusSession(sessions, {
      taskId: activeTask?.id,
      taskTitle: activeTask?.title,
      projectId: activeTask?.projectId,
      noteId: activeNote?.id,
      noteTitle: activeNote?.title,
      minutes: loggedMinutes,
    });
    record.set(next);
    toast({
      title: `${formatMinutes(loggedMinutes)} of focus logged`,
      description: activeTask?.title ?? activeNote?.title ?? 'Free focus session',
    });
  };

  const completeRef = useRef<() => void>(() => {});
  completeRef.current = () => {
    logSession(startedFor.current);
    setRunning(false);
    setRemaining(minutes * 60);
    startedFor.current = minutes;
  };

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => {
      setRemaining((value) => {
        if (value <= 1) {
          window.clearInterval(timer);
          queueMicrotask(() => completeRef.current());
          return 0;
        }
        return value - 1;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  const reset = (nextMinutes = minutes) => {
    setRunning(false);
    setRemaining(nextMinutes * 60);
    startedFor.current = nextMinutes;
  };

  const stopAndLog = () => {
    const mins = Math.floor(elapsedSeconds / 60);
    if (mins >= 1) logSession(mins);
    reset(minutes);
  };

  const markTaskDone = (task: ParaTask, done: boolean) => {
    persistPara((current) => ({
      ...current,
      tasks: current.tasks.map((item) => (item.id === task.id ? { ...item, status: done ? 'Done' : 'Next' } : item)),
    }));
    if (done && task.id === taskId) {
      toast({ title: `Completed “${task.title}”` });
    }
  };

  const todayMinutes = useMemo(() => focusMinutesOn(sessions, today), [sessions, today]);
  const activeTaskMinutes = activeTask ? focusMinutesFor(sessions, { taskId: activeTask.id }) : 0;
  const totalSeconds = startedFor.current * 60;
  const progressPct = totalSeconds > 0 ? Math.min(100, Math.round(((totalSeconds - remaining) / totalSeconds) * 100)) : 0;
  const display = `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Header bar */}
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-2 border-b border-border/75 bg-background/95 px-4 py-2 backdrop-blur">
        <Timer className="size-4 text-primary" aria-hidden="true" />
        <h2 className="text-sm font-semibold tracking-tight">Focus</h2>
        {todayMinutes > 0 && (
          <span className="rounded-full bg-primary/15 px-2.5 py-0.5 font-mono text-xxs font-medium tabular-nums text-primary">
            {formatMinutes(todayMinutes)} today
          </span>
        )}
        <div className="ml-auto flex items-center gap-1.5">
          {record.legacy && (
            <Button size="sm" variant="outline" className="h-7 rounded-lg text-xs" onClick={record.importLegacy}>
              Import browser sessions
            </Button>
          )}
          <Button size="sm" variant="ghost" className="h-7 gap-1 rounded-lg px-2 text-xs text-muted-foreground hover:text-foreground" onClick={() => navigateView('para-tasks')}>
            All tasks
            <ArrowRight className="size-3.5" aria-hidden="true" />
          </Button>
        </div>
      </header>

      <ScrollArea className="flex-1">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          {/* Left: Focus Stage + Completed Sessions */}
          <div className="flex min-w-0 flex-col gap-5">
            <PluginStateNotice {...record} />

            {/* Timer Card */}
            <section className="flex flex-col items-center gap-5 rounded-2xl border border-border/75 bg-card/75 p-6 shadow-xs sm:p-8">
              {/* Active Task Banner */}
              {activeTask ? (
                <div className="flex w-full max-w-lg items-center gap-2.5 rounded-xl border border-primary/30 bg-primary/[0.06] px-3.5 py-2.5">
                  <span className={cn('size-2 shrink-0 rounded-full', PRIORITY_DOT[activeTask.priority])} aria-hidden="true" />
                  <div className="min-w-0 flex-1">
                    <p className={cn('truncate text-sm font-semibold', activeTask.status === 'Done' && 'text-muted-foreground line-through')}>
                      {activeTask.title}
                    </p>
                    <p className="flex flex-wrap items-center gap-x-2 text-xxs text-muted-foreground">
                      {activeTask.projectId && projectsById.get(activeTask.projectId) && (
                        <span className="inline-flex items-center gap-1">
                          <FolderKanban className="size-3" aria-hidden="true" />
                          {projectsById.get(activeTask.projectId)}
                        </span>
                      )}
                      {activeTaskMinutes > 0 && (
                        <span className="font-mono tabular-nums">{formatMinutes(activeTaskMinutes)} logged</span>
                      )}
                      {activeTask.estimatedMinutes && (
                        <span className="font-mono tabular-nums">est. {formatMinutes(activeTask.estimatedMinutes)}</span>
                      )}
                    </p>
                  </div>
                  <Button
                    size="sm"
                    variant={activeTask.status === 'Done' ? 'ghost' : 'outline'}
                    className="h-7 shrink-0 gap-1 rounded-lg px-2 text-xs"
                    onClick={() => markTaskDone(activeTask, activeTask.status !== 'Done')}
                  >
                    <Check className="size-3.5 text-success" aria-hidden="true" />
                    {activeTask.status === 'Done' ? 'Done' : 'Complete'}
                  </Button>
                  <Button
                    size="icon-sm"
                    variant="ghost"
                    className="h-7 w-7 shrink-0 text-muted-foreground hover:text-foreground"
                    aria-label="Clear focused task"
                    onClick={() => setTaskId('')}
                  >
                    <X className="size-3.5" />
                  </Button>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">Pick a task below or from the queue to track your focus time against it.</p>
              )}

              {/* Countdown Display */}
              <div className="flex w-full max-w-md flex-col items-center gap-3">
                <div className="font-mono text-6xl font-semibold tracking-tight tabular-nums text-foreground sm:text-7xl" aria-live="polite">
                  {display}
                </div>
                <Progress value={progressPct} className="h-1.5 w-full" aria-label={`${progressPct}% of focus session elapsed`} />
              </div>

              {/* Duration presets */}
              <div className="inline-flex flex-wrap items-center justify-center rounded-xl bg-surface-2/80 p-1">
                {PRESETS.map((value) => (
                  <button
                    key={value}
                    type="button"
                    disabled={running}
                    onClick={() => { setMinutes(value); reset(value); }}
                    className={cn(
                      'rounded-lg px-3 py-1 text-xs font-medium tabular-nums transition-all disabled:opacity-50',
                      minutes === value ? 'bg-background text-foreground shadow-xs' : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {value}m
                  </button>
                ))}
                {activeTask?.estimatedMinutes && !PRESETS.includes(activeTask.estimatedMinutes as (typeof PRESETS)[number]) && activeTask.estimatedMinutes <= 180 && (
                  <button
                    type="button"
                    disabled={running}
                    onClick={() => { setMinutes(activeTask.estimatedMinutes!); reset(activeTask.estimatedMinutes!); }}
                    className={cn(
                      'rounded-lg px-3 py-1 text-xs font-medium tabular-nums transition-all disabled:opacity-50',
                      minutes === activeTask.estimatedMinutes ? 'bg-background text-foreground shadow-xs' : 'text-primary/90 hover:text-primary',
                    )}
                    title="Match task's estimated time"
                  >
                    Est. {formatMinutes(activeTask.estimatedMinutes)}
                  </button>
                )}
              </div>

              {/* Primary controls */}
              <div className="flex flex-wrap items-center justify-center gap-2">
                <Button
                  size="md"
                  variant="primary"
                  className="min-w-28 gap-2 rounded-xl"
                  disabled={!record.ready}
                  onClick={() => {
                    if (!running && remaining === minutes * 60) startedFor.current = minutes;
                    setRunning((value) => !value);
                  }}
                >
                  {running ? <Pause className="size-4" aria-hidden="true" /> : <Play className="size-4" aria-hidden="true" />}
                  {running ? 'Pause' : elapsedSeconds > 0 ? 'Resume' : 'Start focus'}
                </Button>
                {elapsedSeconds >= 60 && (
                  <Button size="md" variant="outline" className="gap-1.5 rounded-xl" onClick={stopAndLog}>
                    <Square className="size-3.5" aria-hidden="true" />
                    Stop &amp; log ({Math.floor(elapsedSeconds / 60)}m)
                  </Button>
                )}
                <Button size="md" variant="ghost" className="gap-1.5 rounded-xl text-muted-foreground" onClick={() => reset()}>
                  <RefreshCw className="size-4" aria-hidden="true" />
                  Reset
                </Button>
              </div>

              {/* Linked Task & Linked Note pickers */}
              <div className="grid w-full max-w-lg gap-3 border-t border-border/60 pt-4 sm:grid-cols-2">
                <div className="flex flex-col gap-1">
                  <span className="text-xxs font-medium text-muted-foreground">Focus task</span>
                  <Combobox
                    value={taskId}
                    onValueChange={setTaskId}
                    aria-label="Focus task"
                    placeholder="Choose a task…"
                    searchPlaceholder="Search open tasks…"
                    className="h-8 w-full text-xs"
                    options={taskOptions}
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <span className="text-xxs font-medium text-muted-foreground">Linked note (optional)</span>
                  <Combobox
                    value={noteId}
                    onValueChange={setNoteId}
                    aria-label="Linked note"
                    placeholder="No note"
                    searchPlaceholder="Search notes…"
                    className="h-8 w-full text-xs"
                    options={noteOptions}
                  />
                </div>
              </div>
            </section>

            {/* Completed Sessions */}
            <section className="flex flex-col gap-2">
              <div className="flex items-baseline justify-between px-1">
                <h3 className="text-xs font-semibold tracking-tight text-foreground">Completed sessions</h3>
                {sessions.length > 0 && (
                  <span className="text-xxs tabular-nums text-muted-foreground">{sessions.length} total</span>
                )}
              </div>
              {sessions.length === 0 ? (
                <p className="rounded-xl border border-dashed border-border/75 px-4 py-6 text-center text-xs text-muted-foreground">
                  No completed sessions yet. Start a focus block above to log time against your tasks.
                </p>
              ) : (
                <div className="flex flex-col divide-y divide-border/55 overflow-hidden rounded-xl border border-border/75 bg-card/70">
                  {sessions.slice(0, 15).map((session) => {
                    const projectName = session.projectId ? projectsById.get(session.projectId) : undefined;
                    return (
                      <div key={session.id} className="flex items-center gap-3 px-3.5 py-2.5 text-xs">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-surface-2 text-primary">
                          {session.taskTitle
                            ? <ListTodo className="size-3.5" aria-hidden="true" />
                            : session.noteTitle
                              ? <FileText className="size-3.5" aria-hidden="true" />
                              : <Clock3 className="size-3.5" aria-hidden="true" />}
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">
                            {session.taskTitle ?? session.noteTitle ?? 'Unlinked focus'}
                          </p>
                          {(projectName || (session.taskTitle && session.noteTitle)) && (
                            <p className="truncate text-xxs text-muted-foreground">
                              {[projectName, session.taskTitle && session.noteTitle ? session.noteTitle : ''].filter(Boolean).join(' · ')}
                            </p>
                          )}
                        </div>
                        <span className="shrink-0 rounded-full bg-surface-2 px-2 py-0.5 font-mono text-xxs font-medium tabular-nums text-foreground">
                          {formatMinutes(session.minutes)}
                        </span>
                        <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">
                          {new Date(session.completedAt).toLocaleDateString()}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </div>

          {/* Right: Open Tasks Queue */}
          <aside className="flex flex-col gap-3" aria-label="Task focus queue">
            <section className="rounded-xl border border-border/75 bg-card/75 p-3.5">
              <div className="mb-2.5 flex items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <h3 className="text-xs font-semibold tracking-tight text-foreground">Tasks to focus on</h3>
                  <span className="rounded-full bg-surface-2 px-1.5 py-px font-mono text-xxs tabular-nums text-muted-foreground">
                    {openTasks.length}
                  </span>
                </div>
              </div>

              {openTasks.length === 0 ? (
                <div className="flex flex-col items-center gap-1.5 py-8 text-center">
                  <CheckCircle2 className="size-5 text-success" aria-hidden="true" />
                  <p className="text-xs font-medium">All tasks completed</p>
                  <Button size="sm" variant="outline" className="mt-1 h-7 rounded-lg text-xs" onClick={() => navigateView('para-tasks')}>
                    Open Tasks
                  </Button>
                </div>
              ) : (
                <div className="-mx-1.5 flex flex-col gap-0.5">
                  {openTasks.slice(0, 14).map((task) => {
                    const selected = task.id === taskId;
                    const proj = task.projectId ? projectsById.get(task.projectId) : undefined;
                    const logged = focusMinutesFor(sessions, { taskId: task.id });
                    const isToday = task.doDate === today;
                    const isOverdue = Boolean(task.doDate && task.doDate < today);
                    return (
                      <div
                        key={task.id}
                        className={cn(
                          'group flex items-center gap-2 rounded-lg px-2 py-1.5 transition-colors',
                          selected ? 'bg-primary/10 ring-1 ring-inset ring-primary/35' : 'hover:bg-surface-2/75',
                        )}
                      >
                        <Checkbox
                          checked={false}
                          aria-label={`Complete ${task.title}`}
                          onCheckedChange={() => markTaskDone(task, true)}
                        />
                        <button
                          type="button"
                          onClick={() => setTaskId(task.id)}
                          className="flex min-w-0 flex-1 flex-col text-left focus-visible:outline-none"
                        >
                          <span className="truncate text-xs font-medium text-foreground">{task.title}</span>
                          {(proj || isToday || isOverdue) && (
                            <span className="flex items-center gap-1 truncate text-xxs text-muted-foreground">
                              {isToday && <span className="font-medium text-primary">Today</span>}
                              {isOverdue && <span className="text-warning">Overdue</span>}
                              {(isToday || isOverdue) && proj && <span aria-hidden="true">·</span>}
                              {proj && <span className="truncate">{proj}</span>}
                            </span>
                          )}
                        </button>
                        {(logged > 0 || task.estimatedMinutes) && (
                          <span className="shrink-0 font-mono text-xxs tabular-nums text-muted-foreground">
                            {logged > 0 && task.estimatedMinutes
                              ? `${formatMinutes(logged)} / ${formatMinutes(task.estimatedMinutes)}`
                              : logged > 0
                                ? formatMinutes(logged)
                                : `~${formatMinutes(task.estimatedMinutes!)}`}
                          </span>
                        )}
                        <span className={cn('size-1.5 shrink-0 rounded-full', PRIORITY_DOT[task.priority])} title={task.priority} aria-hidden="true" />
                      </div>
                    );
                  })}
                </div>
              )}
            </section>
          </aside>
        </div>
      </ScrollArea>
    </div>
  );
}
