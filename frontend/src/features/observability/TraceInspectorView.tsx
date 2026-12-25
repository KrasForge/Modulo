import { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Clock,
  ExternalLink,
  Layers,
  Lock,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { Badge, Button, cn } from '@/ui';
import {
  buildSpanWaterfall,
  formatDurationMs,
  PREFIX_CACHE_HIT_GATE_RATIO,
  TRACE_INSPECTOR_PLUGIN_ID,
  TRACE_INSPECTOR_STORAGE_MODE,
  type McpToolOutcome,
  type ReceiptLink,
  type SpanLayer,
  type TraceSpan,
  type TrajectoryScorecard,
  type WaterfallNode,
} from './traceInspector';

export interface TraceInspectorViewProps {
  /** Raw `traces.parquet` row array, OTLP `resourceSpans` JSON, or VictoriaTraces Jaeger JSON. */
  traceData: unknown;
  /** Optional deterministic scorecard emitted alongside `traces.parquet`. */
  scorecard?: TrajectoryScorecard;
  /** Called when operator clicks a `Noesis` or `Logos` receipt link on a span. */
  onOpenReceipt?: (receipt: ReceiptLink, span: TraceSpan) => void;
  /** Optional callback to open an associated core note reference (`core.note.open`). */
  onOpenNote?: (noteRef: string) => void;
  /** Millisecond threshold above which `aristoteles.oikos.flock_wait_ms` is flagged as a bottleneck. */
  flockBottleneckMs?: number;
  className?: string;
}

type FilterMode = 'all' | 'highlighted' | 'errors';

const LAYER_LABELS: Record<SpanLayer, string> = {
  praxis_node: 'Praxis',
  techne_turn: 'Techne',
  mcp_tool: 'MCP',
  engine: 'Engine',
};

const OUTCOME_BADGE_VARIANT: Record<McpToolOutcome, 'success' | 'destructive' | 'secondary' | 'outline'> = {
  ok: 'success',
  tool_error: 'destructive',
  abstain: 'secondary',
  protocol_error: 'destructive',
};

function barToneClass(node: WaterfallNode): string {
  const { span, highlights } = node;
  if (
    span.outcome === 'tool_error' ||
    span.outcome === 'protocol_error' ||
    span.isError ||
    span.scrubberRedactions > 0
  ) {
    return 'bg-destructive';
  }
  if (highlights.some((h) => h.kind === 'flock_bottleneck' || h.kind === 'prefix_cache_miss')) {
    return 'bg-warning';
  }
  if (span.outcome === 'abstain') {
    return 'bg-muted-foreground';
  }
  return 'bg-primary';
}

/**
 * `platform.trace_inspector` (`ADR-0014` / `MODULO-224`) read-only span waterfall surface.
 *
 * Mounts in Hub 3 (`work_missions`) with `storage: "stateless_projector"` — renders `Praxis` nodes
 * -> `Techne` turns -> MCP tool calls directly from `traces.parquet` or `VictoriaTraces` Jaeger
 * payloads with zero PostgreSQL writes and zero raw prompt plaintext (`OBS-INV-01`).
 */
export function TraceInspectorView({
  traceData,
  scorecard,
  onOpenReceipt,
  flockBottleneckMs,
  className,
}: TraceInspectorViewProps) {
  const waterfall = useMemo(
    () => buildSpanWaterfall(traceData, { flockBottleneckMs }),
    [traceData, flockBottleneckMs],
  );
  const [filter, setFilter] = useState<FilterMode>('all');
  const [selectedSpanId, setSelectedSpanId] = useState<string | null>(null);

  const visibleNodes = useMemo(() => {
    if (filter === 'all') return waterfall.flatNodes;
    if (filter === 'highlighted') {
      return waterfall.flatNodes.filter((n) => n.highlights.length > 0);
    }
    return waterfall.flatNodes.filter(
      (n) =>
        n.span.isError ||
        n.span.outcome === 'tool_error' ||
        n.span.outcome === 'protocol_error' ||
        n.span.scrubberRedactions > 0,
    );
  }, [waterfall.flatNodes, filter]);

  const selectedNode = useMemo(
    () => waterfall.flatNodes.find((n) => n.span.spanId === selectedSpanId) ?? null,
    [waterfall.flatNodes, selectedSpanId],
  );

  const cacheRatio =
    scorecard?.prefix_cache_hit_ratio ?? waterfall.summary.prefixCacheHitRatio;
  const cacheRatioBelowGate =
    cacheRatio !== null && cacheRatio < PREFIX_CACHE_HIT_GATE_RATIO;
  const totalScrubberRedactions = Math.max(
    waterfall.summary.totalScrubberRedactions,
    scorecard?.scrubber_redactions ?? 0,
  );

  if (waterfall.flatNodes.length === 0) {
    return (
      <section
        aria-label="Trace Inspector"
        data-testid="trace-inspector-empty"
        data-plugin-id={TRACE_INSPECTOR_PLUGIN_ID}
        data-storage-mode={TRACE_INSPECTOR_STORAGE_MODE}
        className={cn(
          'rounded-md border border-border bg-surface/40 p-4 text-xs text-muted-foreground',
          className,
        )}
      >
        No spans loaded. Open a <code>traces.parquet</code> run artifact or query{' '}
        <code>VictoriaTraces</code> to inspect the execution waterfall.
      </section>
    );
  }

  return (
    <section
      aria-label="Trace Inspector"
      data-testid="trace-inspector-view"
      data-plugin-id={TRACE_INSPECTOR_PLUGIN_ID}
      data-storage-mode={TRACE_INSPECTOR_STORAGE_MODE}
      className={cn('space-y-3 rounded-md border border-border bg-surface/40 p-3 text-xs', className)}
    >
      {/* Header */}
      <header className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
        <div className="flex items-center gap-1.5 font-semibold text-foreground">
          <Activity className="size-4 text-primary" aria-hidden="true" />
          <span>Trace Inspector</span>
        </div>
        <Badge variant="outline" className="text-xxs font-normal">
          Read-only · stateless_projector · 0 DB writes
        </Badge>
        {waterfall.processId && (
          <code className="rounded bg-muted px-1.5 py-0.5 text-xxs text-muted-foreground">
            {waterfall.processId}
          </code>
        )}
        <code
          data-testid="trace-id-badge"
          className="rounded bg-muted px-1.5 py-0.5 font-mono text-xxs text-muted-foreground"
        >
          trace:{waterfall.traceId}
        </code>
        {scorecard && (
          <Badge
            variant={scorecard.verdict === 'PASS' ? 'success' : 'destructive'}
            data-testid="scorecard-verdict"
            className="text-xxs"
          >
            Verdict: {scorecard.verdict}
          </Badge>
        )}
        <span className="ml-auto inline-flex items-center gap-1 font-mono text-xxs text-muted-foreground">
          <Clock className="size-3" aria-hidden="true" />
          {formatDurationMs(waterfall.totalDurationMs)}
        </span>
      </header>

      {/* Scrubber Escalation Alert (`OBS-INV-01` / ADR-0014 §3) */}
      {totalScrubberRedactions > 0 && (
        <div
          role="alert"
          data-testid="scrubber-redactions-alert"
          className="flex items-center gap-2 rounded border border-destructive/60 bg-destructive/10 px-3 py-2 text-destructive"
        >
          <ShieldAlert className="size-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>Scrubber Redaction Alert:</strong> {totalScrubberRedactions} secret/PII
            pattern(s) stripped. Plaintext prompt bodies are never recorded in telemetry (OBS-INV-01).
          </span>
        </div>
      )}

      {/* KPI Strip */}
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4" data-testid="trace-kpi-strip">
        <div className="rounded border border-border bg-background/60 p-2">
          <div className="text-xxs text-muted-foreground">Spans</div>
          <div className="font-mono text-sm font-semibold text-foreground">
            {waterfall.summary.totalSpans}
          </div>
          <div className="text-xxs text-muted-foreground">
            {waterfall.summary.praxisNodeCount} Praxis · {waterfall.summary.techneTurnCount} Techne ·{' '}
            {waterfall.summary.mcpToolCallCount} MCP
          </div>
        </div>

        <div className="rounded border border-border bg-background/60 p-2">
          <div className="text-xxs text-muted-foreground">PrefixGuard Cache Ratio</div>
          <div
            data-testid="prefix-cache-ratio"
            className={cn(
              'font-mono text-sm font-semibold',
              cacheRatioBelowGate ? 'text-warning' : 'text-foreground',
            )}
          >
            {cacheRatio !== null ? `${Math.round(cacheRatio * 100)}%` : 'N/A'}
          </div>
          <div className="text-xxs text-muted-foreground">
            {waterfall.summary.prefixCacheHits} hit / {waterfall.summary.prefixCacheMisses} miss
          </div>
        </div>

        <div className="rounded border border-border bg-background/60 p-2">
          <div className="text-xxs text-muted-foreground">Heavy Solver Flock Wait</div>
          <div
            data-testid="flock-wait-total"
            className={cn(
              'font-mono text-sm font-semibold',
              waterfall.summary.flockBottleneckCount > 0 ? 'text-warning' : 'text-foreground',
            )}
          >
            {formatDurationMs(waterfall.summary.totalFlockWaitMs)}
          </div>
          <div className="text-xxs text-muted-foreground">
            {waterfall.summary.flockBottleneckCount} bottleneck(s)
          </div>
        </div>

        <div className="rounded border border-border bg-background/60 p-2">
          <div className="text-xxs text-muted-foreground">MCP Outcomes</div>
          <div className="font-mono text-sm font-semibold text-foreground">
            {waterfall.summary.toolErrorCount} err · {waterfall.summary.abstainCount} abstain
          </div>
          <div className="text-xxs text-muted-foreground">
            {waterfall.summary.protocolErrorCount} protocol_error
          </div>
        </div>
      </div>

      {/* Filter Controls */}
      <div className="flex flex-wrap items-center gap-1.5">
        <Layers className="size-3.5 text-muted-foreground" aria-hidden="true" />
        <Button
          type="button"
          size="sm"
          variant={filter === 'all' ? 'primary' : 'outline'}
          onClick={() => setFilter('all')}
        >
          All ({waterfall.flatNodes.length})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={filter === 'highlighted' ? 'primary' : 'outline'}
          onClick={() => setFilter('highlighted')}
        >
          Highlighted ({waterfall.flatNodes.filter((n) => n.highlights.length > 0).length})
        </Button>
        <Button
          type="button"
          size="sm"
          variant={filter === 'errors' ? 'primary' : 'outline'}
          onClick={() => setFilter('errors')}
        >
          Errors (
          {
            waterfall.flatNodes.filter(
              (n) =>
                n.span.isError ||
                n.span.outcome === 'tool_error' ||
                n.span.outcome === 'protocol_error' ||
                n.span.scrubberRedactions > 0,
            ).length
          }
          )
        </Button>
        {waterfall.summary.hasRestrictedCustody && (
          <Badge variant="outline" className="ml-auto gap-1 border-destructive/50 text-xxs text-destructive">
            <Lock className="size-2.5" aria-hidden="true" />
            Local custody only (OBS-INV-02)
          </Badge>
        )}
      </div>

      {/* Span Waterfall */}
      <ol
        data-testid="trace-waterfall"
        aria-label="Span waterfall"
        className="divide-y divide-border rounded border border-border bg-background/70"
      >
        {visibleNodes.map((node) => {
          const { span, depth, offsetPercent, widthPercent, highlights } = node;
          const isSelected = selectedSpanId === span.spanId;
          return (
            <li
              key={span.spanId}
              data-testid={`span-row-${span.spanId}`}
              data-span-layer={span.layer}
              data-span-outcome={span.outcome ?? ''}
              className={cn(
                'grid grid-cols-1 gap-2 px-2.5 py-2 transition-colors sm:grid-cols-12 sm:items-center',
                isSelected && 'bg-muted/60',
              )}
            >
              {/* Left tree column */}
              <div
                className="flex flex-wrap items-center gap-1.5 sm:col-span-6"
                style={{ paddingLeft: `${depth * 14}px` }}
              >
                <Badge variant="outline" className="font-mono text-xxs">
                  {LAYER_LABELS[span.layer]}
                </Badge>
                <button
                  type="button"
                  onClick={() => setSelectedSpanId(isSelected ? null : span.spanId)}
                  className="text-left font-medium text-foreground hover:text-primary hover:underline"
                >
                  {span.name}
                </button>
                {span.outcome && (
                  <Badge
                    variant={OUTCOME_BADGE_VARIANT[span.outcome]}
                    data-testid={`span-outcome-${span.spanId}`}
                    className="text-xxs"
                  >
                    {span.outcome}
                  </Badge>
                )}
                {highlights
                  .filter(
                    (h) =>
                      h.kind !== 'tool_error' &&
                      h.kind !== 'abstain' &&
                      h.kind !== 'protocol_error',
                  )
                  .map((highlight) => (
                    <Badge
                      key={highlight.kind}
                      variant={highlight.severity === 'error' ? 'destructive' : 'outline'}
                      data-testid={`span-highlight-${span.spanId}-${highlight.kind}`}
                      title={highlight.detail}
                      className={cn(
                        'gap-1 text-xxs',
                        highlight.severity === 'warning' && 'border-warning/60 text-warning',
                      )}
                    >
                      <AlertTriangle className="size-2.5" aria-hidden="true" />
                      {highlight.label}
                    </Badge>
                  ))}
                {span.receiptLinks.map((receipt) => (
                  <button
                    key={`${receipt.engine}:${receipt.ref}`}
                    type="button"
                    data-testid={`receipt-link-${receipt.engine}-${span.spanId}`}
                    onClick={() => onOpenReceipt?.(receipt, span)}
                    className="inline-flex items-center gap-1 rounded border border-primary/40 bg-primary/5 px-1.5 py-0.5 text-xxs font-medium text-primary hover:bg-primary/15"
                  >
                    <ExternalLink className="size-2.5" aria-hidden="true" />
                    {receipt.label}
                  </button>
                ))}
              </div>

              {/* Right latency waterfall bar */}
              <div className="flex items-center gap-2 sm:col-span-6">
                <div
                  aria-hidden="true"
                  className="relative h-3 flex-1 overflow-hidden rounded bg-muted"
                >
                  <div
                    className={cn('absolute top-0 h-full rounded', barToneClass(node))}
                    style={{
                      left: `${offsetPercent}%`,
                      width: `${widthPercent}%`,
                    }}
                  />
                </div>
                <span className="w-16 shrink-0 text-right font-mono text-xxs text-muted-foreground">
                  {formatDurationMs(span.durationMs)}
                </span>
              </div>
            </li>
          );
        })}
      </ol>

      {/* Selected Span Metadata Drawer (Zero-Content-by-Default) */}
      {selectedNode && (
        <aside
          aria-label="Selected span metadata"
          data-testid="span-detail-panel"
          className="space-y-1.5 rounded border border-border bg-background/80 p-2.5 text-xxs"
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-foreground">{selectedNode.span.name}</span>
            <code className="rounded bg-muted px-1 py-0.5 font-mono text-muted-foreground">
              span:{selectedNode.span.spanId}
            </code>
            {selectedNode.span.model && (
              <Badge variant="outline" className="text-xxs">
                {selectedNode.span.model}
              </Badge>
            )}
            {selectedNode.span.custodyClass && (
              <Badge variant="secondary" className="gap-1 text-xxs">
                <ShieldCheck className="size-2.5" aria-hidden="true" />
                {selectedNode.span.custodyClass}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap gap-x-4 gap-y-1 font-mono text-muted-foreground">
            {selectedNode.span.artifactSha256 && (
              <span>artifact_sha256: {selectedNode.span.artifactSha256}</span>
            )}
            {selectedNode.span.inputTokens !== undefined && (
              <span>in_tokens: {selectedNode.span.inputTokens}</span>
            )}
            {selectedNode.span.outputTokens !== undefined && (
              <span>out_tokens: {selectedNode.span.outputTokens}</span>
            )}
            {selectedNode.span.flockWaitMs !== undefined && (
              <span>flock_wait_ms: {selectedNode.span.flockWaitMs}</span>
            )}
            {selectedNode.span.spillBytes !== undefined && (
              <span>spill_bytes: {selectedNode.span.spillBytes}</span>
            )}
          </div>
          <p className="text-muted-foreground">
            Zero-content telemetry active (OBS-INV-01): inspect raw payloads via signed artifact digest only.
          </p>
        </aside>
      )}
    </section>
  );
}
