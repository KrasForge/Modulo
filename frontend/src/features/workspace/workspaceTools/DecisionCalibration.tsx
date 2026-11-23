// How well-calibrated your decisions are: reviewed outcomes against the confidence you recorded.
import { calibration } from '../flowThreads';
import type { LifeRecord } from '../lifeStore';
import { calibrationByCategory } from '../decisionSupport';

const pct = (value: number) => `${Math.round(value * 100)}%`;
export function DecisionCalibration({ records }: { records: LifeRecord[] }) {
  const result = calibration(records);
  if (!result) return <p className="rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">Calibration appears once decisions with a confidence are reviewed: record how sure you were, then on the review date whether it held.</p>;
  const gap = result.meanConfidence - result.hitRate;
  const verdict = Math.abs(gap) < 0.08 ? 'Well calibrated' : gap > 0 ? `Overconfident by ${Math.round(gap * 100)} points` : `Underconfident by ${Math.round(-gap * 100)} points`;
  return <section aria-label="Calibration" className="space-y-2 rounded-lg border border-border bg-card p-3 text-sm">
    <div className="flex items-baseline justify-between gap-2"><h3 className="text-xs font-semibold">Calibration</h3><span className="text-xxs text-muted-foreground">{result.reviewed} reviewed</span></div>
    <p className="text-sm font-medium">{verdict}</p>
    <p className="text-xs text-muted-foreground">Sure on average {pct(result.meanConfidence)} · held {pct(result.hitRate)} · Brier {result.brier.toFixed(2)} (0 is perfect, 0.25 is a coin flip)</p>
    <ul className="space-y-1">{result.buckets.map((bucket) => <li key={bucket.label} className="text-xs">
      <div className="flex justify-between"><span>{bucket.label} sure</span><span className="text-muted-foreground">held {pct(bucket.rate)} of {bucket.count}</span></div>
      <div className="relative mt-0.5 h-1.5 rounded bg-muted" aria-hidden="true">
        <div className="absolute inset-y-0 left-0 rounded bg-primary/70" style={{ width: pct(bucket.rate) }} />
        <div className="absolute inset-y-[-2px] w-0.5 bg-foreground" style={{ left: pct(bucket.confidence) }} title="Your confidence" />
      </div>
    </li>)}</ul>
    <ByCategory records={records} />
  </section>;
}

/** Over- or underconfidence per decision category, once a category has two reviewed decisions. */
function ByCategory({ records }: { records: LifeRecord[] }) {
  const rows = calibrationByCategory(records);
  if (rows.length < 2) return null;
  return <div className="space-y-0.5 border-t border-border pt-2">
    <p className="text-xxs font-medium text-muted-foreground">By category</p>
    {rows.map(({ category, result }) => {
      const gap = result.meanConfidence - result.hitRate;
      return <p key={category} className="flex justify-between gap-2 text-xs"><span>{category}</span>
        <span className={Math.abs(gap) < 0.08 ? 'text-success' : 'text-warning'}>{Math.abs(gap) < 0.08 ? 'calibrated' : gap > 0 ? `overconfident ${Math.round(gap * 100)}` : `underconfident ${Math.round(-gap * 100)}`} · Brier {result.brier.toFixed(2)} · {result.reviewed}</span></p>;
    })}
  </div>;
}
