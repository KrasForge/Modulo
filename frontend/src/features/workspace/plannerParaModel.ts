// Task and arc selection for the Planner PARA panels (kept apart from the views for React fast refresh).
import { type ParaData, type ParaTask, type Priority } from './para';

const PRIORITY_RANK: Record<Priority, number> = { P1: 0, P2: 1, P3: 2, P4: 3 };
const PLANNABLE = new Set<ParaTask['status']>(['Inbox', 'Next', 'Scheduled']);

/** Open tasks worth planning on `date`: overdue ones first, then by project and task priority. */
export function nextUpTasks(para: ParaData, date: string, limit = 8): ParaTask[] {
  const projects = new Map(para.projects.map((project) => [project.id, project]));
  const projectRank = (task: ParaTask) => {
    const project = task.projectId ? projects.get(task.projectId) : undefined;
    if (!project) return 4;
    return project.status === 'Active' ? PRIORITY_RANK[project.priority] : 4 + PRIORITY_RANK[project.priority];
  };
  return para.tasks
    .filter((task) => !task.archivedAt && PLANNABLE.has(task.status) && (!task.doDate || task.doDate < date))
    .filter((task) => !task.projectId || !projects.get(task.projectId)?.archivedAt)
    .sort((a, b) => Number(!(a.doDate && a.doDate < date)) - Number(!(b.doDate && b.doDate < date))
      || projectRank(a) - projectRank(b)
      || PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority]
      || (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999'))
    .slice(0, limit);
}

/** Active and closing arcs, highest level first. */
export function activeArcs(para: ParaData) {
  const rank = { 'Core Arc': 0, Goal: 1, Milestone: 2 } as const;
  return para.goals.filter((goal) => !goal.archivedAt && (goal.status === 'Active' || goal.status === 'Closing'))
    .sort((a, b) => rank[a.level] - rank[b.level] || b.progress - a.progress);
}
