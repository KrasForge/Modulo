// One task list (2026-11-23): every `- [ ]` line in a day note is a PARA task. The line carries a
// hidden marker `<!-- task:<id> open|done -->` with the done state at the last sync, so a tick on
// either side can be told apart: a changed line updates the task, a changed task updates the line,
// and when both changed the note wins. Task ids derive from the date and line text, so a repeated
// pass never creates a second task for the same line. Tasks are only created from today's and
// later notes; older notes keep their plain checkboxes until a line is linked by hand.
import { dayBlockOfHeading, splitTaskMarker, withTaskMarker, type DayBlockId } from './dayBlocks';
import type { ParaTask } from './para';

const CHECKBOX_RE = /^(\s*[-*]\s+\[)([ xX])(\]\s+)(.+?)\s*$/;

export interface DayNoteTaskSync {
  body: string;
  created: ParaTask[];
  patches: Array<{ id: string; update: Partial<ParaTask> }>;
  /** True when the body, a task or both must be written. */
  changed: boolean;
}

/** Small stable hash (FNV-1a) for task ids; collisions only matter within one day's note. */
function hash(text: string): string {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return (value >>> 0).toString(36);
}

export function noteTaskId(date: string, text: string, occurrence: number): string {
  return `task-note-${date.replace(/-/g, '')}-${hash(text.toLowerCase())}${occurrence > 0 ? `-${occurrence}` : ''}`;
}

export const taskLink = (id: string, done: boolean): string => `task:${id} ${done ? 'done' : 'open'}`;
export function parseTaskLink(link: string | undefined): { id: string; done: boolean } | undefined {
  const match = link ? /^task:([A-Za-z0-9_-]+) (open|done)$/.exec(link) : null;
  return match ? { id: match[1], done: match[2] === 'done' } : undefined;
}

/** Linked task id of a day-block item, when that task still exists. */
export function linkedTaskId(link: string | undefined, tasks: readonly ParaTask[]): string | undefined {
  const parsed = parseTaskLink(link);
  return parsed && tasks.some((task) => task.id === parsed.id) ? parsed.id : undefined;
}

const isDone = (task: ParaTask): boolean => task.status === 'Done';

export function syncDayNoteTasks(body: string, date: string, tasks: readonly ParaTask[], options: { createTasks: boolean }): DayNoteTaskSync {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const created: ParaTask[] = [];
  const patches: DayNoteTaskSync['patches'] = [];
  const seen = new Map<string, number>();
  let inFence = false; let inDayBlocks = false; let block: DayBlockId | undefined;
  const lines = body.split('\n').map((line) => {
    const trimmed = line.trim();
    if (/^(```|~~~)/.test(trimmed)) { inFence = !inFence; return line; }
    if (inFence) return line;
    if (/^##\s+/.test(trimmed)) { inDayBlocks = /^##\s+day blocks\s*$/i.test(trimmed); block = undefined; return line; }
    if (inDayBlocks && /^###\s+/.test(trimmed)) { block = dayBlockOfHeading(trimmed); return line; }
    const match = CHECKBOX_RE.exec(line);
    if (!match) return line;
    const [, open, mark, close, rest] = match;
    const { text, link } = splitTaskMarker(rest);
    if (!text) return line;
    const lineDone = mark.toLowerCase() === 'x';
    const write = (done: boolean, nextLink?: string) => `${open}${done ? 'x' : ' '}${close}${withTaskMarker(text, nextLink)}`;
    const parsed = parseTaskLink(link);
    if (parsed) {
      const task = byId.get(parsed.id);
      if (!task) return write(lineDone); // the task was deleted: keep a plain checkbox
      const noteChanged = lineDone !== parsed.done;
      const taskChanged = isDone(task) !== parsed.done;
      if (noteChanged) {
        if (isDone(task) !== lineDone) patches.push({ id: task.id, update: { status: lineDone ? 'Done' : 'Scheduled' } });
        return write(lineDone, taskLink(task.id, lineDone));
      }
      if (taskChanged) return write(isDone(task), taskLink(task.id, isDone(task)));
      return line;
    }
    if (!options.createTasks) return line;
    const key = text.toLowerCase();
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    const id = noteTaskId(date, text, occurrence);
    const existing = byId.get(id) ?? created.find((task) => task.id === id);
    if (existing) return write(isDone(existing), taskLink(id, isDone(existing)));
    const task: ParaTask = {
      id, title: text, status: lineDone ? 'Done' : 'Scheduled', priority: 'P3', energy: 'Medium', doDate: date,
      ...(block ? { blockId: block } : {}),
      externalRefs: [{ pluginId: 'planner', entityType: 'day-note', entityId: date }],
    };
    created.push(task);
    return write(lineDone, taskLink(id, lineDone));
  });
  const next = lines.join('\n');
  return { body: next, created, patches, changed: next !== body || created.length > 0 || patches.length > 0 };
}

/** Applies a sync result to the PARA data, ignoring tasks another pass already created. */
export function applyDayNoteTaskSync<T extends { tasks: ParaTask[] }>(data: T, sync: Pick<DayNoteTaskSync, 'created' | 'patches'>): T {
  const ids = new Set(data.tasks.map((task) => task.id));
  const patched = data.tasks.map((task) => {
    const update = sync.patches.filter((patch) => patch.id === task.id).reduce((acc, patch) => ({ ...acc, ...patch.update }), {});
    return Object.keys(update).length ? { ...task, ...update } : task;
  });
  return { ...data, tasks: [...sync.created.filter((task) => !ids.has(task.id)), ...patched] };
}
