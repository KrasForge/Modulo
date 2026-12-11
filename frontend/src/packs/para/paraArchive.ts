// Restoring archived PARA items (kept apart from the views for React fast refresh).
import { type ParaData } from '../../features/workspace/para';

export type ArchiveKind = 'Project' | 'Area' | 'Resource' | 'Task' | 'Goal';

/** Returns a record to its list (an archived arc becomes Emerging again). Nothing archived is ever deleted. */
export function restoreArchived(current: ParaData, type: ArchiveKind, id: string): ParaData {
  const clear = <T extends { id: string; archivedAt?: string }>(items: T[]) =>
    items.map((item) => (item.id === id ? { ...item, archivedAt: undefined } : item));
  if (type === 'Project') return { ...current, projects: clear(current.projects) };
  if (type === 'Area') return { ...current, areas: clear(current.areas) };
  if (type === 'Resource') return { ...current, resources: clear(current.resources) };
  if (type === 'Task') return { ...current, tasks: clear(current.tasks) };
  return {
    ...current,
    goals: current.goals.map((goal) =>
      goal.id === id ? { ...goal, archivedAt: undefined, status: goal.status === 'Archived' ? 'Emerging' : goal.status } : goal,
    ),
  };
}
