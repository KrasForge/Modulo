import { useMemo, useState, type ReactNode } from 'react';
import { AlertTriangle, Clock, GitBranch, Sparkles } from 'lucide-react';
import { Badge, cn } from '@/ui';
import {
  collectBitemporalMilestones,
  filterBitemporalKg,
  type BitemporalKgData,
  type ClassifiedBitemporalEdge,
} from './bitemporalKg';
import { GraphPicture } from './GraphPicture';

export interface BitemporalGraphScrubberProps {
  label: string;
  data: BitemporalKgData;
  /** Controlled `valid_at` world-time ISO timestamp. */
  validAt?: string;
  /** Controlled `as_of` transaction/recorded-time ISO timestamp. */
  asOf?: string;
  /** Initial uncontrolled `valid_at` world-time ISO timestamp. */
  initialValidAt?: string;
  /** Initial uncontrolled `as_of` transaction/recorded-time ISO timestamp. */
  initialAsOf?: string;
  onBitemporalChange?: (next: { validAt: string; asOf: string }) => void;
  fallback?: ReactNode;
  className?: string;
}

const formatStamp = (iso: string) => (iso.length >= 16 ? `${iso.slice(0, 16).replace('T', ' ')} UTC` : iso);

/**
 * ADR-009 (MODULO-214): Bitemporal `valid_at` (world time) & `as_of` (transaction/recorded time)
 * scrubbing controls paired with `<GraphPicture />` / `<ChoraCanvas />` in `Knowledge` (`Alt+4`).
 * Deterministically filters visible nodes/edges and highlights `REFUTES`, `CONTRADICTED`, and
 * `LOGOS_INFERRED` edges.
 */
export function BitemporalGraphScrubber({
  label,
  data,
  validAt: controlledValidAt,
  asOf: controlledAsOf,
  initialValidAt,
  initialAsOf,
  onBitemporalChange,
  fallback,
  className,
}: BitemporalGraphScrubberProps) {
  const { validMilestones, asOfMilestones } = useMemo(() => collectBitemporalMilestones(data), [data]);

  const defaultValidAt = initialValidAt ?? validMilestones[validMilestones.length - 1] ?? new Date().toISOString();
  const defaultAsOf = initialAsOf ?? asOfMilestones[asOfMilestones.length - 1] ?? new Date().toISOString();

  const [ownValidAt, setOwnValidAt] = useState(controlledValidAt ?? defaultValidAt);
  const [ownAsOf, setOwnAsOf] = useState(controlledAsOf ?? defaultAsOf);
  const [edgeFilter, setEdgeFilter] = useState<'all' | 'refutes' | 'contradicted' | 'logos_inferred'>('all');

  const validAt = controlledValidAt ?? ownValidAt;
  const asOf = controlledAsOf ?? ownAsOf;

  const validIndex = Math.max(0, validMilestones.indexOf(validAt) >= 0 ? validMilestones.indexOf(validAt) : validMilestones.length - 1);
  const asOfIndex = Math.max(0, asOfMilestones.indexOf(asOf) >= 0 ? asOfMilestones.indexOf(asOf) : asOfMilestones.length - 1);

  const filtered = useMemo(() => filterBitemporalKg(data, validAt, asOf), [data, validAt, asOf]);

  const displayedEdges: ClassifiedBitemporalEdge[] = useMemo(() => {
    if (edgeFilter === 'refutes') return filtered.refutesEdges;
    if (edgeFilter === 'contradicted') return filtered.contradictedEdges;
    if (edgeFilter === 'logos_inferred') return filtered.logosInferredEdges;
    return filtered.visibleAssertions;
  }, [edgeFilter, filtered]);

  const updateValidAt = (nextIso: string) => {
    setOwnValidAt(nextIso);
    onBitemporalChange?.({ validAt: nextIso, asOf });
  };

  const updateAsOf = (nextIso: string) => {
    setOwnAsOf(nextIso);
    onBitemporalChange?.({ validAt, asOf: nextIso });
  };

  return (
    <section
      aria-label={`${label} bitemporal graph`}
      data-testid="bitemporal-graph-scrubber"
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" className="font-mono text-[11px] font-normal">
            KB: {data.kbId}
          </Badge>
          <span data-testid="bitemporal-counts" className="text-muted-foreground">
            {filtered.visibleEntities.length} entities · {filtered.visibleAssertions.length} assertions
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            aria-pressed={edgeFilter === 'all'}
            onClick={() => setEdgeFilter('all')}
            className={cn(
              'rounded-full border px-2 py-0.5 text-[11px]',
              edgeFilter === 'all' ? 'border-primary bg-primary/10 text-primary' : 'border-border text-muted-foreground',
            )}
          >
            All ({filtered.visibleAssertions.length})
          </button>
          <button
            type="button"
            data-testid="highlight-refutes-badge"
            aria-pressed={edgeFilter === 'refutes'}
            onClick={() => setEdgeFilter(edgeFilter === 'refutes' ? 'all' : 'refutes')}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
              filtered.refutesEdges.length > 0 ? 'border-destructive/60 text-destructive' : 'border-border text-muted-foreground',
              edgeFilter === 'refutes' && 'bg-destructive/15 font-medium',
            )}
          >
            <AlertTriangle className="size-3" aria-hidden="true" />
            REFUTES ({filtered.refutesEdges.length})
          </button>
          <button
            type="button"
            data-testid="highlight-contradicted-badge"
            aria-pressed={edgeFilter === 'contradicted'}
            onClick={() => setEdgeFilter(edgeFilter === 'contradicted' ? 'all' : 'contradicted')}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
              filtered.contradictedEdges.length > 0 ? 'border-warning text-warning' : 'border-border text-muted-foreground',
              edgeFilter === 'contradicted' && 'bg-warning/15 font-medium',
            )}
          >
            <GitBranch className="size-3" aria-hidden="true" />
            CONTRADICTED ({filtered.contradictedEdges.length})
          </button>
          <button
            type="button"
            data-testid="highlight-logos-badge"
            aria-pressed={edgeFilter === 'logos_inferred'}
            onClick={() => setEdgeFilter(edgeFilter === 'logos_inferred' ? 'all' : 'logos_inferred')}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px]',
              filtered.logosInferredEdges.length > 0 ? 'border-primary/60 text-primary' : 'border-border text-muted-foreground',
              edgeFilter === 'logos_inferred' && 'bg-primary/15 font-medium',
            )}
          >
            <Sparkles className="size-3" aria-hidden="true" />
            LOGOS_INFERRED ({filtered.logosInferredEdges.length})
          </button>
        </div>
      </div>

      {/* Bitemporal sliders: valid_at (world time) & as_of (recorded/transaction time) */}
      <div className="grid gap-3 rounded-md border border-border bg-background/70 p-2.5 text-xs sm:grid-cols-2">
        <label className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-foreground">
              <Clock className="size-3 text-primary" aria-hidden="true" />
              valid_at (World Time)
            </span>
            <code data-testid="valid-at-display" className="text-[11px] text-muted-foreground">
              {formatStamp(validAt)}
            </code>
          </div>
          <input
            type="range"
            aria-label="valid_at world time"
            min={0}
            max={Math.max(0, validMilestones.length - 1)}
            step={1}
            value={validIndex}
            disabled={validMilestones.length <= 1}
            onChange={(e) => {
              const next = validMilestones[Number(e.target.value)];
              if (next) updateValidAt(next);
            }}
            className="w-full accent-primary"
          />
        </label>

        <label className="space-y-1">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-foreground">
              <Clock className="size-3 text-primary" aria-hidden="true" />
              as_of (Recorded Time)
            </span>
            <code data-testid="as-of-display" className="text-[11px] text-muted-foreground">
              {formatStamp(asOf)}
            </code>
          </div>
          <input
            type="range"
            aria-label="as_of recorded time"
            min={0}
            max={Math.max(0, asOfMilestones.length - 1)}
            step={1}
            value={asOfIndex}
            disabled={asOfMilestones.length <= 1}
            onChange={(e) => {
              const next = asOfMilestones[Number(e.target.value)];
              if (next) updateAsOf(next);
            }}
            className="w-full accent-primary"
          />
        </label>
      </div>

      {/* Rendered Chora graph for the bitemporal slice */}
      <GraphPicture label={label} graph={filtered.graph} fallback={fallback} />

      {/* Deterministic edge ledger highlighting REFUTES / CONTRADICTED / LOGOS_INFERRED */}
      <ul aria-label="Visible bitemporal assertions" data-testid="bitemporal-edge-list" className="space-y-1.5 text-xs">
        {displayedEdges.length === 0 ? (
          <li className="text-muted-foreground">No assertions match this bitemporal slice.</li>
        ) : (
          displayedEdges.map((edge) => (
            <li
              key={edge.assertion.assertionId}
              data-testid={`bitemporal-edge-${edge.assertion.assertionId}`}
              data-highlight={edge.highlight}
              className={cn(
                'flex flex-wrap items-center gap-2 rounded border px-2.5 py-1.5',
                edge.isContradicted
                  ? 'border-warning bg-warning/10'
                  : edge.isRefutes
                    ? 'border-destructive/60 bg-destructive/10'
                    : edge.isLogosInferred
                      ? 'border-primary/50 bg-primary/5'
                      : 'border-border bg-background/60',
              )}
            >
              <span className="font-medium text-foreground">{edge.subjectName}</span>
              <code className="text-[11px] text-muted-foreground">{edge.assertion.predicate}</code>
              <span className="font-medium text-foreground">{edge.objectName}</span>
              <Badge variant={edge.isRefutes ? 'destructive' : 'secondary'} className="text-[10px]">
                {edge.assertion.stance}
              </Badge>
              {edge.isContradicted && (
                <Badge variant="outline" className="border-warning text-[10px] text-warning">
                  CONTRADICTED
                </Badge>
              )}
              {edge.isLogosInferred && (
                <Badge variant="outline" className="border-primary/60 text-[10px] text-primary">
                  LOGOS_INFERRED{edge.assertion.logosReceiptId ? ` · ${edge.assertion.logosReceiptId}` : ''}
                </Badge>
              )}
            </li>
          ))
        )}
      </ul>
    </section>
  );
}
