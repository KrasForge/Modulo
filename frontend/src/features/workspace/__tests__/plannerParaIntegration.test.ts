import { describe, expect, it } from 'vitest';
import { activeArcs, nextUpTasks } from '../plannerParaModel';
import { addFocusSession, focusMinutesFor, focusMinutesOn, formatMinutes, validateFocus } from '../focusSessions';
import { newJournalEntry } from '../plannerJournalModel';
import { restoreArchived } from '../../../packs/para/paraArchive';
import { REVIEW_CHECKLIST, createEmptyPara, type ParaData, type ParaGoal, type ParaProject, type ParaTask } from '../para';

const task = (id: string, extra: Partial<ParaTask> = {}): ParaTask => ({ id, title: id, status: 'Next', priority: 'P3', energy: 'Medium', ...extra });
const project = (id: string, extra: Partial<ParaProject> = {}): ParaProject => ({ id, name: id, outcome: '', status: 'Active', areaIds: [], priority: 'P3', ...extra });
const goal = (id: string, extra: Partial<ParaGoal> = {}): ParaGoal => ({ id, title: id, level: 'Goal', status: 'Active', progress: 0, areaIds: [], ...extra });
const para = (extra: Partial<ParaData>): ParaData => ({ ...createEmptyPara(), ...extra });

describe('Next up', () => {
  it('lists open undated and overdue tasks: overdue first, then active project priority, then task priority', () => {
    const data = para({
      projects: [project('p1', { priority: 'P1' }), project('hold', { status: 'On Hold', priority: 'P1' }), project('gone', { archivedAt: '2026-01-01' })],
      tasks: [
        task('loose-p2', { priority: 'P2' }),
        task('active-p1-project', { projectId: 'p1', priority: 'P4' }),
        task('on-hold', { projectId: 'hold' }),
        task('overdue', { doDate: '2026-11-20' }),
        task('planned-today', { doDate: '2026-11-24' }),
        task('done', { status: 'Done' }),
        task('waiting', { status: 'Waiting' }),
        task('archived', { archivedAt: '2026-11-01' }),
        task('archived-project', { projectId: 'gone' }),
      ],
    });
    expect(nextUpTasks(data, '2026-11-24').map((t) => t.id)).toEqual(['overdue', 'active-p1-project', 'loose-p2', 'on-hold']);
  });
});

describe('Arcs strip', () => {
  it('shows active and closing arcs, core arcs first', () => {
    const data = para({ goals: [goal('g', { progress: 40 }), goal('core', { level: 'Core Arc' }), goal('closing', { status: 'Closing' }), goal('emerging', { status: 'Emerging' }), goal('old', { archivedAt: '2026-01-01' })] });
    expect(activeArcs(data).map((g) => g.id)).toEqual(['core', 'g', 'closing']);
  });
});

describe('focus sessions', () => {
  it('records task and project and totals them', () => {
    let sessions = addFocusSession([], { taskId: 't1', taskTitle: 'Write', projectId: 'p1', minutes: 25 }, new Date(2026, 10, 24, 10));
    sessions = addFocusSession(sessions, { taskId: 't2', projectId: 'p1', minutes: 50 }, new Date(2026, 10, 24, 15));
    sessions = addFocusSession(sessions, { minutes: 10 }, new Date(2026, 10, 23, 9));
    expect(validateFocus(sessions)).toHaveLength(3);
    expect(focusMinutesOn(sessions, '2026-11-24')).toBe(75);
    expect(focusMinutesFor(sessions, { taskId: 't1' })).toBe(25);
    expect(focusMinutesFor(sessions, { projectId: 'p1' })).toBe(75);
    expect(formatMinutes(75)).toBe('1 h 15 min');
    // Sessions written before tasks existed stay valid.
    expect(validateFocus([{ id: 'x', minutes: 25, completedAt: '2026-01-01T00:00:00Z', noteId: 3 }])).toHaveLength(1);
    expect(() => validateFocus([{ id: 'x', minutes: 25, completedAt: 'x', taskId: 4 }])).toThrow();
  });
});

describe('journal entries', () => {
  it('weekly reviews carry the review checklist and the signals at the start', () => {
    const weekly = newJournalEntry('2026-11-29', 'Weekly', ['Project without a next action: X']);
    expect(weekly.category).toBe('Weekly');
    expect(weekly.checklist.map((item) => item.title)).toEqual(REVIEW_CHECKLIST);
    expect(weekly.notes).toContain('Project without a next action: X');
    const daily = newJournalEntry('2026-11-24', 'Daily');
    expect(daily.checklist).toEqual([]);
    expect(daily.notes).toBeUndefined();
  });
});

describe('archived records', () => {
  it('restore returns a record to its list, and an archived arc to Emerging', () => {
    const data = para({ tasks: [task('t', { archivedAt: '2026-11-01' })], goals: [goal('g', { status: 'Archived', archivedAt: '2026-11-01' })] });
    expect(restoreArchived(data, 'Task', 't').tasks[0].archivedAt).toBeUndefined();
    const arc = restoreArchived(data, 'Goal', 'g').goals[0];
    expect([arc.archivedAt, arc.status]).toEqual([undefined, 'Emerging']);
  });
});
