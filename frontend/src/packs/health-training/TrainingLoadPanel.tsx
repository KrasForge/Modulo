import { useEffect, useMemo, useState } from 'react';
import { TrendChart } from '../../features/workspace/KitWidgets';
import type { WorkoutPlannerData } from '../../features/workspace/workoutPlanner';
import { loadOf, loadRatio, publishedLoad, type TrainingLoad } from './trainingLoad';

const round = (value: number) => Math.round(value).toLocaleString();

export function TrainingLoadPanel({ data, today }: { data: WorkoutPlannerData; today: string }) {
  const [published, setPublished] = useState<TrainingLoad | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    publishedLoad(controller.signal).then(setPublished, () => undefined);
    return () => controller.abort();
  }, []);
  const load = useMemo<TrainingLoad>(() => published ?? { source: 'modulo', days: loadOf(data, today) }, [published, data, today]);
  const last = load.days.at(-1)!;
  if (load.source === 'modulo' && !load.days.some((day) => day.chronic > 0)) return null;
  const ratio = loadRatio(last), unit = load.source === 'modulo' ? ' min' : '';
  return <section aria-label="Training load" className="rounded-lg border border-border p-3">
    <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 text-sm">
      <h3 className="font-medium">Training load</h3>
      <span>Last 7 days <b className="tabular-nums">{round(last.acute)}{unit}</b></span>
      <span>Usual week <b className="tabular-nums">{round(last.chronic)}{unit}</b></span>
      {ratio !== undefined && <span>Ratio <b className="tabular-nums">{ratio.toFixed(2)}</b></span>}
    </div>
    <TrendChart label="Load of the last 7 days" points={load.days.map((day) => ({ date: day.day, value: Math.round(day.acute) }))} unit={unit.trim()} />
    <p className="text-xs text-muted-foreground">{load.source === 'metron' ? `From Metron, published ${new Date(load.recordedAt ?? '').toLocaleString()}, up to ${last.day}.`
      : 'Added up by Modulo from the workouts you ticked off.'} The usual week is the average of the last four.</p>
  </section>;
}
