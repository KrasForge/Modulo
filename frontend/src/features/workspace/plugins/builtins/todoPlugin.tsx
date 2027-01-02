import { useOperationalCollection } from '../../useOperationalCollection';
import { TODO_COLLECTION } from '../../operationalSchemas';
import { OperationalStateNotice } from '../OperationalStateNotice';
// Todo lists (#371) — tasks with due dates, priorities, lists, and note
// links; Productivity hub tab plus a note panel showing (and adding) the
// current note's tasks. Records use the shared server-authoritative workspace state.
import { useState } from 'react';
import { ListTodo, Plus, Trash2 } from 'lucide-react';
import { Button, Checkbox, Input } from '@/ui';
import { TaskAgentButton } from '../../../praxis/TaskAgentButton';
import { TodoView } from '../../TodoView';
import {
  DEFAULT_LIST,
  newTodoId,
  todosForNote,
} from '../../todos';
import type { NotePanelProps, PluginModule, WorkspaceViewProps } from '../types';

function TodoSurface(p: WorkspaceViewProps) {
  return <TodoView {...p} />;
}

function NoteTasksPanel({ note }: NotePanelProps) {
  const synced = useOperationalCollection(TODO_COLLECTION);
  const [title, setTitle] = useState('');
  const todos = synced.value;
  const linked = todosForNote(todos, note.id);

  const add = () => {
    if (!synced.ready) return;
    if (!title.trim()) return;
    synced.set([
      { id: newTodoId(), title: title.trim(), priority: 'MEDIUM', done: false, list: DEFAULT_LIST, noteId: note.id },
      ...todos,
    ]);
    setTitle('');
  };

  const toggle = (id: string) => {
    synced.set(todos.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));
  };

  const remove = (id: string) => {
    synced.set(todos.filter((t) => t.id !== id));
  };

  return (
    <div className="flex flex-col gap-2">
      <OperationalStateNotice label="Tasks" {...synced} />
      <form
        className="flex items-center gap-1.5"
        onSubmit={(e) => {
          e.preventDefault();
          add();
        }}
      >
        <Input
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Add task for this note…"
          disabled={!synced.ready}
          className="h-8 flex-1 text-xs"
        />
        <Button type="submit" size="icon-sm" variant="outline" disabled={!synced.ready || !title.trim()} aria-label="Add task">
          <Plus className="size-3.5" aria-hidden="true" />
        </Button>
      </form>
      {linked.length === 0 ? (
        <p className="px-0.5 text-xs text-muted-foreground">No tasks linked to this note yet.</p>
      ) : (
        <div className="space-y-1">
          {linked.map((t) => (
            <div key={t.id} className="group flex items-center gap-2 rounded-md px-1.5 py-1 hover:bg-surface-2/60">
              <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-xs">
                <Checkbox checked={t.done} onCheckedChange={() => toggle(t.id)} aria-label={t.title} />
                <span className={t.done ? 'truncate text-muted-foreground line-through' : 'truncate text-foreground'}>{t.title}</span>
              </label>
              {t.dueDate && <span className="shrink-0 font-mono text-xxs text-muted-foreground">{t.dueDate}</span>}
              <TaskAgentButton source="todo" id={t.id} title={t.title} done={t.done} />
              <button
                type="button"
                aria-label={`Delete task ${t.title}`}
                onClick={() => remove(t.id)}
                className="rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100 coarse:opacity-100"
              >
                <Trash2 className="size-3" aria-hidden="true" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

const todoPlugin: PluginModule = {
  activate(ctx) {
    ctx.addView({ id: 'todo', label: 'Todo', icon: ListTodo, order: 65, mode: 'productivity', component: TodoSurface });
    ctx.addNotePanel({ id: 'note-tasks', title: 'Tasks', order: 30, component: NoteTasksPanel });
  },
};

export default todoPlugin;
