import { authenticatedRequest } from '../../services/authenticatedRequest';
import { addDays } from '../../features/workspace/planner';
import type { WorkoutPlannerData } from '../../features/workspace/workoutPlanner';

export interface LoadDay { day: string; acute: number; chronic: number }
/** `minutes` if Modulo added up its own workouts; Metron has a unit of its own. */
export interface TrainingLoad { source: 'metron' | 'modulo'; recordedAt?: string; days: LoadDay[] }

/** Minutes of finished workouts: the last 7 days, and an average week of the last 28. */
export function loadOf(data: WorkoutPlannerData, today: string, days = 84): LoadDay[] {
  const minutes = new Map<string, number>();
  for (const one of data.workouts) if (one.done) minutes.set(one.date, (minutes.get(one.date) ?? 0) + one.durationMinutes);
  const sum = (last: string, length: number) => { let total = 0; for (let n = 0; n < length; n++) total += minutes.get(addDays(last, -n)) ?? 0; return total; };
  return Array.from({ length: days }, (_, n) => addDays(today, n - days + 1)).map((day) => ({ day, acute: sum(day, 7), chronic: sum(day, 28) / 4 }));
}

/** What Metron published, or null: not connected, not there, or not reachable. Then Modulo's own numbers do. */
export async function publishedLoad(signal: AbortSignal): Promise<TrainingLoad | null> {
  const response = await authenticatedRequest('/api/ledger/training-load', { signal, cache: 'no-store' });
  if (!response.ok) return null;
  const { recordedAt, days } = await response.json() as { recordedAt?: string; days?: LoadDay[] };
  return Array.isArray(days) && days.length ? { source: 'metron', recordedAt, days } : null;
}

/** This week against the usual one; undefined without a usual one. */
export const loadRatio = ({ acute, chronic }: LoadDay): number | undefined => (chronic > 0 ? acute / chronic : undefined);
