// Deep Research projects started from Modulo (or added by ID), tracked in a life collection so the
// Deep Research stage can list them; Noesis stays the source of truth for each project's state.
import { newLifeId, type LifeCollectionData, type LifeRecord } from '../../lifeStore';

export const RESEARCH_PROJECTS_ID = 'research-projects';

export interface TrackedProject { projectId: string; question: string; sessionId?: string; namespace: string }

/** Add a project to the tracked list once; later starts of the same project only refresh its session. */
export function trackProject(data: LifeCollectionData, project: TrackedProject): LifeCollectionData {
  const existing = data.records.find((record) => record.values.projectId === project.projectId);
  if (existing) {
    return { ...data, records: data.records.map((record) => record === existing
      ? { ...record, values: { ...record.values, sessionId: project.sessionId ?? record.values.sessionId ?? '', namespace: project.namespace } } : record) };
  }
  const record: LifeRecord = { id: newLifeId('record'), title: project.question || project.projectId, status: 'Active', category: 'Deep Research',
    recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
    values: { projectId: project.projectId, sessionId: project.sessionId ?? '', namespace: project.namespace, startedAt: new Date().toISOString() } };
  return { ...data, records: [record, ...data.records] };
}

/** Share of a budget used, in percent (0 when the budget is zero). */
export const used = (spent: number, budget: number) => budget > 0 ? Math.min(100, (spent / budget) * 100) : 0;
