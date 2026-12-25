import { useMemo } from 'react';
import { Alert, AlertDescription, Badge, cn } from '@/ui';
import {
  isSimEnvelopePublicGardenBlocked,
  parseSimEnvelopeReceipt,
  SIM_ENVELOPE_PLUGIN_ID,
  type SimEnvelopeReceipt,
  type SimFanPoint,
} from './simEnvelope';

export interface SimEnvelopeBlockProps {
  /** Raw `chora.receipt-v1` JSON from a Markdown code fence (```chora-sim-envelope). */
  source?: string;
  /** Pre-parsed `chora.receipt-v1` object for direct embedding. */
  receipt?: SimEnvelopeReceipt;
  className?: string;
}

const CHART_W = 460;
const CHART_H = 160;
const PAD_X = 28;
const PAD_Y = 16;

function buildFanGeometry(series: readonly SimFanPoint[]) {
  if (series.length === 0) return null;
  const allValues: number[] = [];
  for (const pt of series) {
    allValues.push(pt.p10, pt.p25, pt.p50, pt.p75, pt.p90);
    if (pt.threshold !== undefined) allValues.push(pt.threshold);
  }
  const minVal = Math.min(...allValues);
  const maxVal = Math.max(...allValues);
  const span = Math.max(1e-6, maxVal - minVal);
  const xFor = (idx: number) =>
    series.length === 1
      ? CHART_W / 2
      : PAD_X + (idx / (series.length - 1)) * (CHART_W - PAD_X * 2);
  const yFor = (v: number) =>
    CHART_H - PAD_Y - ((v - minVal) / span) * (CHART_H - PAD_Y * 2);

  const outerUpper = series.map((pt, i) => `${xFor(i).toFixed(1)},${yFor(pt.p90).toFixed(1)}`);
  const outerLower = [...series]
    .reverse()
    .map((pt, ri) => `${xFor(series.length - 1 - ri).toFixed(1)},${yFor(pt.p10).toFixed(1)}`);
  const innerUpper = series.map((pt, i) => `${xFor(i).toFixed(1)},${yFor(pt.p75).toFixed(1)}`);
  const innerLower = [...series]
    .reverse()
    .map((pt, ri) => `${xFor(series.length - 1 - ri).toFixed(1)},${yFor(pt.p25).toFixed(1)}`);
  const medianPoints = series.map((pt, i) => `${xFor(i).toFixed(1)},${yFor(pt.p50).toFixed(1)}`).join(' ');
  const threshold = series.find((pt) => pt.threshold !== undefined)?.threshold;

  return {
    outerPolygon: [...outerUpper, ...outerLower].join(' '),
    innerPolygon: [...innerUpper, ...innerLower].join(' '),
    medianPoints,
    thresholdY: threshold !== undefined ? yFor(threshold) : undefined,
    threshold,
    minVal,
    maxVal,
  };
}

function shortSha(raw?: string): string {
  if (!raw) return '—';
  const clean = raw.startsWith('sha256:') ? raw.slice(7) : raw;
  return clean.length <= 16 ? clean : `${clean.slice(0, 12)}…`;
}

/**
 * `engineering.sim_envelope_block` (`ADR-0017`, `MODULO-230` & `MODULO-231`) Markdown fence block.
 *
 * Renders reproducible sensitivity fan charts (`p10–p90`, `p25–p75`, `p50`) from signed
 * `chora.receipt-v1` artifacts, preserving `custody_class` and displaying `exploratory_assumptions`
 * & Public Garden custody gates.
 */
export function SimEnvelopeBlock({ source, receipt, className }: SimEnvelopeBlockProps) {
  const parsed = useMemo<{ value?: SimEnvelopeReceipt; error?: string }>(() => {
    try {
      if (receipt) return { value: receipt };
      if (source !== undefined) return { value: parseSimEnvelopeReceipt(source) };
      return { error: 'Missing chora.receipt-v1 source.' };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : 'Invalid chora.receipt-v1 payload.' };
    }
  }, [source, receipt]);

  if (parsed.error || !parsed.value) {
    return (
      <div
        data-testid="sim-envelope-block"
        data-plugin-id={SIM_ENVELOPE_PLUGIN_ID}
        className={cn('my-3 rounded-lg border border-destructive/50 p-3', className)}
      >
        <Alert variant="destructive">
          <AlertDescription>{parsed.error ?? 'Unable to render Chora simulation envelope.'}</AlertDescription>
        </Alert>
      </div>
    );
  }

  const data = parsed.value;
  const gardenBlocked = isSimEnvelopePublicGardenBlocked(data);
  const geometry = buildFanGeometry(data.fanSeries);

  return (
    <figure
      aria-label={`Chora simulation envelope for ${data.modelId}`}
      data-testid="sim-envelope-block"
      data-plugin-id={SIM_ENVELOPE_PLUGIN_ID}
      data-custody-class={data.custodyClass}
      data-public-garden-blocked={String(gardenBlocked)}
      data-exploratory-assumptions={String(data.exploratoryAssumptions)}
      className={cn('my-3 space-y-2.5 rounded-lg border border-border bg-surface/50 p-3 text-xs', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono font-semibold text-foreground">{data.modelId}</span>
          <Badge
            variant={data.status === 'verified_envelope' ? 'secondary' : 'destructive'}
            data-testid="sim-envelope-status-badge"
            className="font-mono text-[10px]"
          >
            {data.status}
          </Badge>
          {data.exploratoryAssumptions && (
            <Badge
              variant="outline"
              data-testid="exploratory-assumptions-badge"
              className="border-warning text-[10px] font-semibold text-warning"
            >
              exploratory_assumptions: true
            </Badge>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <Badge
            variant="outline"
            data-testid="sim-envelope-custody-badge"
            className={cn(
              'font-mono text-[10px]',
              gardenBlocked ? 'border-destructive/60 text-destructive' : 'border-primary/60 text-primary',
            )}
          >
            custody: {data.custodyClass}
            {data.tlp ? ` · ${data.tlp}` : ''}
          </Badge>
          <Badge
            variant={gardenBlocked ? 'destructive' : 'secondary'}
            data-testid="sim-envelope-garden-gate"
            className="font-mono text-[10px]"
          >
            {gardenBlocked ? 'Public Garden: BLOCKED' : 'Public Garden: Eligible'}
          </Badge>
        </div>
      </div>

      {data.exploratoryAssumptions && (
        <p
          role="note"
          data-testid="exploratory-isolation-notice"
          className="rounded border border-warning/40 bg-warning/10 px-2.5 py-1.5 text-[11px] text-foreground"
        >
          <strong>Exploratory model ({data.domain ?? 'personal'}):</strong> Uses{' '}
          <code>caller_assumed</code> parameters. Strictly owner-isolated (ADR-0011 RLS /{' '}
          <code>{data.custodyClass}</code>) and barred from Public Garden export.
        </p>
      )}

      {geometry ? (
        <div className="rounded border border-border bg-background/80 p-2">
          <svg
            viewBox={`0 0 ${CHART_W} ${CHART_H}`}
            role="img"
            aria-label={`Sensitivity fan chart for ${data.modelId} across ${data.fanSeries.length} steps`}
            data-testid="sim-envelope-fan-chart"
            className="h-40 w-full"
          >
            <polygon points={geometry.outerPolygon} fill="currentColor" className="text-primary/15" />
            <polygon points={geometry.innerPolygon} fill="currentColor" className="text-primary/30" />
            {geometry.thresholdY !== undefined && (
              <line
                x1={PAD_X}
                x2={CHART_W - PAD_X}
                y1={geometry.thresholdY}
                y2={geometry.thresholdY}
                stroke="currentColor"
                strokeDasharray="4 3"
                strokeWidth="1.25"
                className="text-destructive/80"
              />
            )}
            <polyline
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              points={geometry.medianPoints}
              className="text-primary"
            />
          </svg>
          <div className="mt-1 flex items-center justify-between text-[10px] text-muted-foreground font-mono">
            <span>{data.fanSeries[0]?.label}</span>
            <span>Fan bands: P10–P90 · P25–P75 · P50 median{data.unit ? ` (${data.unit})` : ''}</span>
            <span>{data.fanSeries[data.fanSeries.length - 1]?.label}</span>
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground">No sensitivity fan series attached to receipt.</p>
      )}

      {Object.keys(data.quantiles).length > 0 && (
        <dl data-testid="sim-envelope-quantiles" className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {Object.entries(data.quantiles).map(([key, value]) => (
            <div key={key} className="rounded border border-border bg-background/60 px-2 py-1">
              <dt className="truncate text-[10px] text-muted-foreground">{key}</dt>
              <dd className="font-mono font-semibold text-foreground">{value}</dd>
            </div>
          ))}
        </dl>
      )}

      {data.witnessReason && (
        <p data-testid="sim-envelope-witness" className="font-mono text-[11px] text-destructive">
          Witness: {data.witnessReason}
        </p>
      )}

      <figcaption className="flex flex-wrap items-center gap-3 border-t border-border pt-1.5 font-mono text-[10px] text-muted-foreground">
        <span>seed: {data.masterSeed ?? '—'}</span>
        <span>trajectories: {data.trajectories ?? '—'}</span>
        <span>model: {shortSha(data.modelSha256)}</span>
        <span>provenance: {shortSha(data.inputProvenanceMerkleRoot)}</span>
        <span>output: {shortSha(data.outputSha256)}</span>
      </figcaption>
    </figure>
  );
}
