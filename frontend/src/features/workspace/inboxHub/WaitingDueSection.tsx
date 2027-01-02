import { useCallback, useMemo, useState } from 'react';
import { Bell, Check, Clock, Play, Plus } from 'lucide-react';
import { Button, Input, cn } from '@/ui';
import { dayKey } from '../noteDates';
import type { ParaTask } from '../para';
import { useLifeCollection } from '../useLifeCollection';
import { REMINDERS_PLUGIN_ID } from '../foundationTools';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';

export interface WaitingDueSectionProps {
  tasks: ParaTask[];
  searchQuery?: string;
  onAddWaitingTask: (title: string, dueDate?: string) => void;
  onMoveTaskToNext: (taskId: string) => void;
  onCompleteTask: (taskId: string) => void;
  onNavigateReminders: () => void;
}

/**
 * Real Waiting & Due view backed directly by PARA tasks (Waiting + Overdue/Due today)
 * and Modulo's Reminders collection.
 */
export function WaitingDueSection({
  tasks,
  searchQuery = '',
  onAddWaitingTask,
  onMoveTaskToNext,
  onCompleteTask,
  onNavigateReminders,
}: WaitingDueSectionProps) {
  const [remindersData] = useLifeCollection(REMINDERS_PLUGIN_ID);
  const [title, setTitle] = useState('');
  const [dueDate, setDueDate] = useState('');
  const today = dayKey(new Date());
  const q = searchQuery.trim().toLowerCase();

  const matches = useCallback((text: string) => !q || text.toLowerCase().includes(q), [q]);

  const dueTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            !t.archivedAt &&
            t.status !== 'Done' &&
            t.status !== 'Waiting' &&
            ((t.deadline && t.deadline <= today) || (t.doDate && t.doDate <= today)) &&
            matches(`${t.title} ${t.context ?? ''}`),
        )
        .sort((a, b) => (a.deadline ?? a.doDate ?? '').localeCompare(b.deadline ?? b.doDate ?? '')),
    [tasks, today, matches],
  );

  const waitingTasks = useMemo(
    () =>
      tasks
        .filter(
          (t) =>
            !t.archivedAt &&
            t.status === 'Waiting' &&
            matches(`${t.title} ${t.context ?? ''}`),
        )
        .sort((a, b) => (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999')),
    [tasks, matches],
  );

  const activeReminders = useMemo(
    () =>
      (remindersData?.records ?? []).filter(
        (r) =>
          r.status !== 'Done' &&
          r.status !== 'Archived' &&
          matches(`${r.title} ${r.notes ?? ''}`),
      ),
    [remindersData, matches],
  );

  function handleAdd(e: React.FormEvent) {
    e.preventDefault();
    if (!title.trim()) return;
    onAddWaitingTask(title.trim(), dueDate || undefined);
    setTitle('');
    setDueDate('');
  }

  return (
    <div data-testid="waiting-due-view" className="mx-auto w-full max-w-4xl space-y-6 px-6 py-6">
      {/* Inline add waiting-for task */}
      <form
        onSubmit={handleAdd}
        className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-card p-3"
      >
        <Input
          aria-label="Add waiting-for item"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Track something you're waiting on…"
          className="h-8 min-w-52 flex-1 bg-background text-xs"
        />
        <Input
          aria-label="Follow-up date"
          type="date"
          value={dueDate}
          onChange={(e) => setDueDate(e.target.value)}
          className="h-8 w-36 bg-background text-xs"
        />
        <Button type="submit" size="sm" disabled={!title.trim()} className="h-8 gap-1 text-xs">
          <Plus className="size-3.5" />
          Add
        </Button>
      </form>

      {/* Overdue & Due Today */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-medium text-muted-foreground">
          Overdue &amp; due today ({dueTasks.length})
        </h2>
        {dueTasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
            Nothing overdue or due today.
          </p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {dueTasks.map((task) => {
              const overdue = Boolean(task.deadline && task.deadline < today);
              return (
                <div
                  key={task.id}
                  className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-foreground">{task.title}</p>
                    <p
                      className={cn(
                        'mt-0.5 text-xs',
                        overdue ? 'text-destructive' : 'text-muted-foreground',
                      )}
                    >
                      {overdue ? `Overdue · ${task.deadline}` : `Due ${task.deadline ?? task.doDate}`}
                      {task.priority ? ` · ${task.priority}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} />
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => onCompleteTask(task.id)}
                      className="h-7 gap-1 px-2.5 text-xs"
                    >
                      <Check className="size-3.5" />
                      Done
                    </Button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Waiting For */}
      <section className="space-y-2">
        <h2 className="px-1 text-xs font-medium text-muted-foreground">
          Waiting for ({waitingTasks.length})
        </h2>
        {waitingTasks.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
            No delegated or waiting-for tasks.
          </p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {waitingTasks.map((task) => (
              <div
                key={task.id}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="flex min-w-0 flex-1 items-start gap-2.5">
                  <Clock className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-medium text-foreground">{task.title}</p>
                    {(task.context || task.deadline) && (
                      <p className="mt-0.5 truncate text-xs text-muted-foreground">
                        {[task.deadline ? `Follow up ${task.deadline}` : null, task.context]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <TaskAgentButton source="para" id={task.id} title={task.title} details={task.context} />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => onMoveTaskToNext(task.id)}
                    className="h-7 gap-1 px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    <Play className="size-3" />
                    Move to Next
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => onCompleteTask(task.id)}
                    className="h-7 gap-1 px-2 text-xs"
                  >
                    <Check className="size-3.5" />
                    Done
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Active Reminders */}
      <section className="space-y-2">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-xs font-medium text-muted-foreground">
            Reminders ({activeReminders.length})
          </h2>
          <button
            type="button"
            onClick={onNavigateReminders}
            className="text-xs text-muted-foreground hover:text-foreground"
          >
            Manage in Planner →
          </button>
        </div>
        {activeReminders.length === 0 ? (
          <p className="rounded-lg border border-dashed border-border px-4 py-6 text-center text-xs text-muted-foreground">
            No active reminders.
          </p>
        ) : (
          <div className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-card">
            {activeReminders.map((rem) => (
              <div
                key={rem.id}
                className="flex items-center justify-between gap-3 px-4 py-3 text-sm"
              >
                <div className="flex min-w-0 flex-1 items-center gap-2.5">
                  <Bell className="size-4 shrink-0 text-muted-foreground" />
                  <span className="truncate font-medium text-foreground">{rem.title}</span>
                </div>
                {rem.date && (
                  <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                    {rem.date}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
