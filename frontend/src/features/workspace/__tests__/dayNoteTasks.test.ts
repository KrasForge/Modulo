import { describe, expect, it } from 'vitest';
import { dailyTemplate } from '../planner';
import { applyDayNoteTaskSync, noteTaskId, syncDayNoteTasks } from '../dayNoteTasks';
import { dayBlockPlanOf, dayBlocksMarkdown, emptyDayBlockPlan } from '../dayBlocks';
import type { ParaTask } from '../para';

const DATE = '2026-11-24';
const body = (plan = '- [ ] Write report', block = '- [ ] Fix audit finding') =>
  dailyTemplate(DATE).replace('- [ ]\n', `${plan}\n`).replace('_Priority A shipping; hardest work first_', `_Priority A shipping; hardest work first_\n${block}`);

describe('day note ↔ PARA task sync', () => {
  it('creates one task per checkbox, with the date and the block it sits under', () => {
    const sync = syncDayNoteTasks(body(), DATE, [], { createTasks: true });
    expect(sync.created.map((task) => [task.title, task.doDate, task.blockId, task.status])).toEqual([
      ['Write report', DATE, undefined, 'Scheduled'],
      ['Fix audit finding', DATE, 'deep-work-a', 'Scheduled'],
    ]);
    expect(sync.body).toContain(`- [ ] Write report <!-- task:${noteTaskId(DATE, 'Write report', 0)} open -->`);
    // Markers are invisible to the block parser's text and survive a rewrite.
    const plan = dayBlockPlanOf(sync.body);
    expect(plan['deep-work-a']).toEqual([{ text: 'Fix audit finding', done: false, link: `task:${sync.created[1].id} open` }]);
    expect(dayBlocksMarkdown(plan)).toContain(`Fix audit finding <!-- task:${sync.created[1].id} open -->`);
  });

  it('is idempotent: a second pass over the linked body changes nothing', () => {
    const first = syncDayNoteTasks(body(), DATE, [], { createTasks: true });
    const tasks = applyDayNoteTaskSync({ tasks: [] as ParaTask[] }, first).tasks;
    const second = syncDayNoteTasks(first.body, DATE, tasks, { createTasks: true });
    expect(second.changed).toBe(false);
    // A pass that runs before the body was written links to the same ids instead of duplicating.
    const racing = syncDayNoteTasks(body(), DATE, tasks, { createTasks: true });
    expect(racing.created).toEqual([]);
    expect(racing.body).toBe(first.body);
  });

  it('a tick in the note completes the task, and a completed task ticks the note', () => {
    const first = syncDayNoteTasks(body(), DATE, [], { createTasks: true });
    let tasks = applyDayNoteTaskSync({ tasks: [] as ParaTask[] }, first).tasks;
    const ticked = first.body.replace('- [ ] Write report', '- [x] Write report');
    const fromNote = syncDayNoteTasks(ticked, DATE, tasks, { createTasks: true });
    expect(fromNote.patches).toEqual([{ id: first.created[0].id, update: { status: 'Done' } }]);
    expect(fromNote.body).toContain(`task:${first.created[0].id} done`);
    tasks = applyDayNoteTaskSync({ tasks }, fromNote).tasks;
    expect(tasks.find((task) => task.id === first.created[0].id)?.status).toBe('Done');

    const taskDone = tasks.map((task) => task.title === 'Fix audit finding' ? { ...task, status: 'Done' as const } : task);
    const fromTask = syncDayNoteTasks(fromNote.body, DATE, taskDone, { createTasks: true });
    expect(fromTask.patches).toEqual([]);
    expect(fromTask.body).toContain(`- [x] Fix audit finding <!-- task:${first.created[1].id} done -->`);
  });

  it('when both sides changed, the note wins', () => {
    const first = syncDayNoteTasks(body(), DATE, [], { createTasks: true });
    const tasks = applyDayNoteTaskSync({ tasks: [] as ParaTask[] }, first).tasks.map((task) => ({ ...task, status: 'Done' as const }));
    const reopenedInNote = first.body; // line still open, marker says open; task Done → task changed only
    expect(syncDayNoteTasks(reopenedInNote, DATE, tasks, { createTasks: true }).body).toContain('- [x] Write report');
    const done = first.body.replace(`Write report <!-- task:${first.created[0].id} open -->`, `Write report <!-- task:${first.created[0].id} done -->`);
    // Marker done, line open (unticked in the note), task Done: the note's untick reopens the task.
    expect(syncDayNoteTasks(done, DATE, tasks, { createTasks: true }).patches).toEqual([{ id: first.created[0].id, update: { status: 'Scheduled' } }]);
  });

  it('does not create tasks from old notes, code blocks or empty checkboxes, and unlinks deleted tasks', () => {
    expect(syncDayNoteTasks(body(), DATE, [], { createTasks: false }).changed).toBe(false);
    const fenced = '## Plan\n\n```\n- [ ] not a task\n```\n- [ ]\n';
    expect(syncDayNoteTasks(fenced, DATE, [], { createTasks: true }).changed).toBe(false);
    const linked = syncDayNoteTasks(body(), DATE, [], { createTasks: true }).body;
    expect(syncDayNoteTasks(linked, DATE, [], { createTasks: false }).body).toBe(body());
  });

  it('keeps duplicate lines apart', () => {
    const twice = syncDayNoteTasks('## Plan\n\n- [ ] Call\n- [ ] Call\n', DATE, [], { createTasks: true });
    expect(new Set(twice.created.map((task) => task.id)).size).toBe(2);
    expect(emptyDayBlockPlan()).toBeTruthy();
  });
});
