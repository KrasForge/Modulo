import { useMemo, useState } from 'react';
import { Activity, Clock, GitCompare, HardDrive, Layers, Lock, ShieldCheck } from 'lucide-react';
import { Badge, cn } from '@/ui';
import { PREFIX_CACHE_HIT_GATE_RATIO } from './traceInspector';

export interface OikosSliceMetric {
  slice: string;
  memory_used_mib: number;
  memory_max_mib: number;
  psi_some_avg10: number;
}

export interface HeavySolverFlockMetric {
  flock_path: string;
  active_holder: string;
  queued_waiters: number;
  wait_p50_ms: number;
  wait_p99_ms: number;
}

export interface DomainQueueMetric {
  domain: string;
  pending_signoffs: number;
  blocked_praxis_graphs: number;
}

export interface SystemHealthSnapshot {
  schema: string;
  generated_at: string;
  host_profile: string;
  zero_content_enforced: boolean;
  prefix_cache_hit_ratio: number;
  tool_spill_count: number;
  otlp_schema_violation_count: number;
  flock_contention: HeavySolverFlockMetric;
  slices: OikosSliceMetric[];
  domain_queues: DomainQueueMetric[];
}

export interface ChoraBitemporalEdge {
  edge_id: string;
  subject: string;
  predicate: string;
  object: string;
  confidence: number;
  valid_from: string;
  valid_to?: string | null;
  tx_from: string;
  tx_to?: string | null;
}

export interface BitemporalBeliefDiff {
  added: ChoraBitemporalEdge[];
  retracted: ChoraBitemporalEdge[];
  confidenceDeltas: { edge_id: string; before: number; after: number }[];
}

export function computeChoraTimeTravelDiff(
  edges: readonly ChoraBitemporalEdge[],
  validTimeA: string,
  txTimeA: string,
  validTimeB: string,
  txTimeB: string,
): BitemporalBeliefDiff {
  const activeAt = (validAt: string, txAt: string): Map<string, ChoraBitemporalEdge> => {
    const vMs = Date.parse(validAt);
    const tMs = Date.parse(txAt);
    const map = new Map<string, ChoraBitemporalEdge>();
    for (const edge of edges) {
      const vf = Date.parse(edge.valid_from);
      const vt = edge.valid_to ? Date.parse(edge.valid_to) : Number.POSITIVE_INFINITY;
      const tf = Date.parse(edge.tx_from);
      const tt = edge.tx_to ? Date.parse(edge.tx_to) : Number.POSITIVE_INFINITY;
      if (vMs >= vf && vMs < vt && tMs >= tf && tMs < tt) {
        map.set(edge.edge_id, edge);
      }
    }
    return map;
  };

  const sliceA = activeAt(validTimeA, txTimeA);
  const sliceB = activeAt(validTimeB, txTimeB);
  const added: ChoraBitemporalEdge[] = [];
  const retracted: ChoraBitemporalEdge[] = [];
  const confidenceDeltas: { edge_id: string; before: number; after: number }[] = [];

  for (const [id, edge] of sliceB.entries()) {
    const prev = sliceA.get(id);
    if (!prev) {
      added.push(edge);
    } else if (Math.abs(prev.confidence - edge.confidence) > 1e-6) {
      confidenceDeltas.push({ edge_id: id, before: prev.confidence, after: edge.confidence });
    }
  }
  for (const [id, edge] of sliceA.entries()) {
    if (!sliceB.has(id)) {
      retracted.push(edge);
    }
  }
  return { added, retracted, confidenceDeltas };
}

export interface SystemHealthDashboardProps {
  snapshot: SystemHealthSnapshot;
  choraEdges?: readonly ChoraBitemporalEdge[];
  initialValidTimeA?: string;
  initialTxTimeA?: string;
  initialValidTimeB?: string;
  initialTxTimeB?: string;
  className?: string;
}

/**
 * ADR-0019 (`MODULO-207`, `MODULO-204`) Trajectory & System Health Dashboard.
 *
 * Read-only `stateless_projector` surface rendering:
 * - ADR-0014 `scorecard.json` telemetry (`PrefixGuard` cache hit ratio, 2 KiB tool spills, OTLP schema violations),
 * - Oikos 4-slice cgroup v2 memory envelopes & `/run/oikos/locks/heavy_solver.flock` contention,
 * - Active Domains I-VI Reviewer Inbox queues & blocked Praxis graphs,
 * - Bitemporal `CHORAVP1` time-travel diff controls (`valid_time` vs `tx_time`).
 */
export function SystemHealthDashboard({
  snapshot,
  choraEdges = [],
  initialValidTimeA = '2026-10-01T00:00:00Z',
  initialTxTimeA = '2026-10-01T00:00:00Z',
  initialValidTimeB = '2026-12-25T00:00:00Z',
  initialTxTimeB = '2026-12-25T00:00:00Z',
  className,
}: SystemHealthDashboardProps) {
  const [validTimeA, setValidTimeA] = useState(initialValidTimeA);
  const [txTimeA, setTxTimeA] = useState(initialTxTimeA);
  const [validTimeB, setValidTimeB] = useState(initialValidTimeB);
  const [txTimeB, setTxTimeB] = useState(initialTxTimeB);

  const bitemporalDiff = useMemo(
    () => computeChoraTimeTravelDiff(choraEdges, validTimeA, txTimeA, validTimeB, txTimeB),
    [choraEdges, validTimeA, txTimeA, validTimeB, txTimeB],
  );

  const cacheHealthy = snapshot.prefix_cache_hit_ratio >= PREFIX_CACHE_HIT_GATE_RATIO;
  const totalPendingSignoffs = snapshot.domain_queues.reduce((sum, q) => sum + q.pending_signoffs, 0);

  return (
    <div
      data-testid="system-health-dashboard"
      data-storage-mode="stateless_projector"
      className={cn('space-y-4 p-4', className)}
    >
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold">
            <Activity className="h-5 w-5" />
            Trajectory &amp; System Health Dashboard
          </h2>
          <p className="text-xs text-muted-foreground">
            Host profile <code>{snapshot.host_profile}</code> · Read-only{' '}
            <code>stateless_projector</code>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant={snapshot.zero_content_enforced ? 'success' : 'destructive'}>
            <ShieldCheck className="mr-1 h-3.5 w-3.5" />
            {snapshot.zero_content_enforced ? 'ADR-0014 Zero-Content OTLP' : 'OTLP Scrubber Disabled'}
          </Badge>
          <Badge variant="outline">
            <Lock className="mr-1 h-3.5 w-3.5" />
            {totalPendingSignoffs} Pending Sign-Offs
          </Badge>
        </div>
      </header>

      <section
        aria-label="ADR-0014 scorecard metrics"
        data-testid="health-scorecard-section"
        className="grid grid-cols-1 gap-3 sm:grid-cols-3"
      >
        <div className="rounded border border-border p-3">
          <p className="text-xs text-muted-foreground">PrefixGuard Cache Hit Ratio</p>
          <p
            data-testid="health-prefix-cache"
            className={cn(
              'mt-1 font-mono text-xl font-semibold',
              cacheHealthy ? 'text-foreground' : 'text-destructive',
            )}
          >
            {(snapshot.prefix_cache_hit_ratio * 100).toFixed(1)}%
          </p>
          <p className="text-xs text-muted-foreground">Gate floor: ≥ 85.0%</p>
        </div>
        <div className="rounded border border-border p-3">
          <p className="text-xs text-muted-foreground">2 KiB Tool Spills</p>
          <p data-testid="health-tool-spills" className="mt-1 font-mono text-xl font-semibold">
            {snapshot.tool_spill_count}
          </p>
          <p className="text-xs text-muted-foreground">Subagent output ceiling violations</p>
        </div>
        <div className="rounded border border-border p-3">
          <p className="text-xs text-muted-foreground">OTLP Schema Violations</p>
          <p
            data-testid="health-otlp-violations"
            className={cn(
              'mt-1 font-mono text-xl font-semibold',
              snapshot.otlp_schema_violation_count === 0 ? 'text-foreground' : 'text-destructive',
            )}
          >
            {snapshot.otlp_schema_violation_count}
          </p>
          <p className="text-xs text-muted-foreground">Dropped non-allowlisted attributes</p>
        </div>
      </section>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section
          aria-label="heavy_solver.flock contention"
          data-testid="health-flock-section"
          className="rounded border border-border p-3"
        >
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Clock className="h-4 w-4" />
            heavy_solver.flock Contention
          </h3>
          <p className="mt-1 font-mono text-xs text-muted-foreground">
            {snapshot.flock_contention.flock_path}
          </p>
          <dl className="mt-2 grid grid-cols-2 gap-2 text-sm">
            <div className="rounded bg-muted/50 p-2">
              <dt className="text-xs text-muted-foreground">Active Holder</dt>
              <dd data-testid="health-flock-holder" className="font-mono font-semibold">
                {snapshot.flock_contention.active_holder}
              </dd>
            </div>
            <div className="rounded bg-muted/50 p-2">
              <dt className="text-xs text-muted-foreground">Queued Waiters</dt>
              <dd data-testid="health-flock-waiters" className="font-mono font-semibold">
                {snapshot.flock_contention.queued_waiters}
              </dd>
            </div>
            <div className="rounded bg-muted/50 p-2">
              <dt className="text-xs text-muted-foreground">Wait p50</dt>
              <dd data-testid="health-flock-p50" className="font-mono font-semibold">
                {snapshot.flock_contention.wait_p50_ms} ms
              </dd>
            </div>
            <div className="rounded bg-muted/50 p-2">
              <dt className="text-xs text-muted-foreground">Wait p99</dt>
              <dd data-testid="health-flock-p99" className="font-mono font-semibold">
                {snapshot.flock_contention.wait_p99_ms} ms
              </dd>
            </div>
          </dl>
        </section>

        <section
          aria-label="Oikos 4-slice cgroup v2 memory envelopes"
          data-testid="health-slices-section"
          className="rounded border border-border p-3"
        >
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <HardDrive className="h-4 w-4" />
            Oikos 4-Slice cgroup v2 Envelopes
          </h3>
          <ul className="mt-2 space-y-2 text-xs">
            {snapshot.slices.map((s) => {
              const pct = Math.min(100, Math.round((s.memory_used_mib / Math.max(1, s.memory_max_mib)) * 100));
              return (
                <li key={s.slice} className="space-y-1">
                  <div className="flex justify-between font-mono">
                    <span>{s.slice}</span>
                    <span>
                      {s.memory_used_mib} / {s.memory_max_mib} MiB (PSI {s.psi_some_avg10.toFixed(2)})
                    </span>
                  </div>
                  <div className="h-2 w-full rounded bg-muted">
                    <div
                      className={cn('h-2 rounded', pct >= 85 ? 'bg-destructive' : 'bg-primary')}
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      </div>

      <section
        aria-label="Active domain queues"
        data-testid="health-domain-queues"
        className="rounded border border-border p-3"
      >
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <Layers className="h-4 w-4" />
          Active Domain Queues (Domains I–VI)
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {snapshot.domain_queues.map((q) => (
            <div key={q.domain} className="rounded bg-muted/50 p-2 text-xs">
              <p className="font-medium">{q.domain}</p>
              <p className="mt-1 font-mono text-muted-foreground">
                {q.pending_signoffs} pending · {q.blocked_praxis_graphs} blocked graphs
              </p>
            </div>
          ))}
        </div>
      </section>

      <section
        aria-label="CHORAVP1 bitemporal time-travel diff"
        data-testid="chora-bitemporal-diff-section"
        className="rounded border border-border p-3"
      >
        <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          <GitCompare className="h-4 w-4" />
          CHORAVP1 Bitemporal Belief Time-Travel Diff (MODULO-204)
        </h3>
        <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4">
          <label className="flex flex-col gap-1 text-xs">
            <span>Snapshot A · valid_time</span>
            <input
              aria-label="Snapshot A valid_time"
              className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
              value={validTimeA}
              onChange={(e) => setValidTimeA(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Snapshot A · tx_time</span>
            <input
              aria-label="Snapshot A tx_time"
              className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
              value={txTimeA}
              onChange={(e) => setTxTimeA(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Snapshot B · valid_time</span>
            <input
              aria-label="Snapshot B valid_time"
              className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
              value={validTimeB}
              onChange={(e) => setValidTimeB(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-xs">
            <span>Snapshot B · tx_time</span>
            <input
              aria-label="Snapshot B tx_time"
              className="rounded border border-border bg-background px-2 py-1 font-mono text-xs"
              value={txTimeB}
              onChange={(e) => setTxTimeB(e.target.value)}
            />
          </label>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-3">
          <div data-testid="chora-diff-added" className="rounded bg-muted/50 p-2">
            <p className="font-semibold">Added Claims ({bitemporalDiff.added.length})</p>
            <ul className="mt-1 space-y-1 font-mono">
              {bitemporalDiff.added.map((e) => (
                <li key={e.edge_id}>
                  +{e.subject} {e.predicate} {e.object}
                </li>
              ))}
            </ul>
          </div>
          <div data-testid="chora-diff-retracted" className="rounded bg-muted/50 p-2">
            <p className="font-semibold">Retracted Claims ({bitemporalDiff.retracted.length})</p>
            <ul className="mt-1 space-y-1 font-mono">
              {bitemporalDiff.retracted.map((e) => (
                <li key={e.edge_id}>
                  -{e.subject} {e.predicate} {e.object}
                </li>
              ))}
            </ul>
          </div>
          <div data-testid="chora-diff-deltas" className="rounded bg-muted/50 p-2">
            <p className="font-semibold">Confidence Deltas ({bitemporalDiff.confidenceDeltas.length})</p>
            <ul className="mt-1 space-y-1 font-mono">
              {bitemporalDiff.confidenceDeltas.map((d) => (
                <li key={d.edge_id}>
                  {d.edge_id}: {d.before.toFixed(2)} → {d.after.toFixed(2)}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>
    </div>
  );
}
