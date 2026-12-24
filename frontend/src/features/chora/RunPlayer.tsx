import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, Spinner } from '@/ui';
import { ChoraCanvas } from './ChoraCanvas';
import { runModel, type FinishedRun } from './runModel';
import { message } from './simulator';

export function RunPlayer({ label, model, seed = 1, parameters, until, expected, fallback }: {
  label: string; model: object; seed?: number; parameters?: Record<string, number>; until?: number;
  /** The digest of the state from the receipt. */
  expected?: string; fallback?: ReactNode;
}) {
  const [run, setRun] = useState<FinishedRun>();
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(true);
  const settings = useMemo(() => JSON.stringify(parameters ?? {}), [parameters]);
  useEffect(() => {
    let stale = false;
    setBusy(true);
    // A slider moves in many small steps; only where it rests is run.
    const timer = setTimeout(() => {
      runModel(model, { seed, parameters: JSON.parse(settings) as Record<string, number>, until })
        .then((done) => { if (!stale) { setRun(done); setError(undefined); } })
        .catch((reason: unknown) => { if (!stale) { setRun(undefined); setError(message(reason)); } })
        .finally(() => { if (!stale) setBusy(false); });
    }, 60);
    return () => { stale = true; clearTimeout(timer); };
  }, [model, seed, settings, until]);
  if (error) return <div className="space-y-2">{fallback}<Alert variant="destructive"><AlertDescription>The model does not run: {error}</AlertDescription></Alert></div>;
  if (!run) return <div role="status" className="flex items-center gap-2 p-4 text-sm"><Spinner /> Running the model</div>;
  const broken = run.outcome.status !== 'OK';
  return (
    <div className="space-y-2" aria-busy={busy}>
      <p className="text-sm" role="status">
        {broken ? `Stopped at tick ${run.outcome.tick}: ${[run.outcome.reason, run.outcome.where].filter(Boolean).join(', ') || run.outcome.status}.` : `All ${run.outcome.tick} ticks ran within the limits.`}
        {expected && (run.digest === expected ? ' The state has the digest of the receipt.' : ' The state does not have the digest of the receipt: this is not the run that was judged.')}
      </p>
      <ChoraCanvas label={label} source={{ kind: 'timeline', timeline: run.timeline }} fallback={fallback} />
    </div>
  );
}
