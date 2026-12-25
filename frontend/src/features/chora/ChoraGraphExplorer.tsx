import { useMemo, type ReactNode } from 'react';
import { Alert, AlertDescription, Badge, cn } from '@/ui';
import {
  CHORAVP1_EDGE_FLAG_CONTRADICTED,
  CHORAVP1_EDGE_FLAG_LOGOS_INFERRED,
  CHORAVP1_EDGE_FLAG_REFUTES,
  CHORAVP1_PLUGIN_ID,
  choraVp1ToGraphData,
  decodeChoraVp1Frame,
  type ChoraVp1Frame,
} from './choraVp1';
import { GraphPicture } from './GraphPicture';

export interface ChoraGraphExplorerProps {
  label?: string;
  /** Raw 64-byte cache-line-aligned `CHORAVP1` binary frame buffer. */
  frameBuffer: ArrayBuffer | Uint8Array;
  fallback?: ReactNode;
  className?: string;
}

function formatEpoch(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return 'unbounded';
  return new Date(ms).toISOString().slice(0, 19).replace('T', ' ') + ' UTC';
}

/**
 * `knowledge.chora_graph_explorer` (`ADR-0017`, `MODULO-230`) stateless projector surface.
 *
 * Streams 64-byte `CHORAVP1` bitemporal KG layout frames into Hub 4 (`Knowledge`) with strictly
 * zero database writes (`stateless_projector`, `readOnly: true`).
 */
export function ChoraGraphExplorer({
  label = 'Chora Bitemporal Graph Explorer',
  frameBuffer,
  fallback,
  className,
}: ChoraGraphExplorerProps) {
  const decoded = useMemo<{ frame?: ChoraVp1Frame; error?: string }>(() => {
    try {
      return { frame: decodeChoraVp1Frame(frameBuffer) };
    } catch (reason) {
      return { error: reason instanceof Error ? reason.message : 'Invalid CHORAVP1 frame.' };
    }
  }, [frameBuffer]);

  const graph = useMemo(
    () => (decoded.frame ? choraVp1ToGraphData(decoded.frame) : undefined),
    [decoded.frame],
  );

  const nodeLabelById = useMemo(() => {
    const map = new Map<number, string>();
    for (const node of decoded.frame?.nodes ?? []) {
      map.set(node.nodeId, node.label || `Node ${node.nodeId}`);
    }
    return map;
  }, [decoded.frame]);

  if (decoded.error || !decoded.frame || !graph) {
    return (
      <section
        aria-label={label}
        data-testid="chora-graph-explorer"
        data-plugin-id={CHORAVP1_PLUGIN_ID}
        className={cn('space-y-2 rounded-lg border border-border p-3', className)}
      >
        <Alert variant="destructive">
          <AlertDescription>{decoded.error ?? 'Unable to decode CHORAVP1 frame.'}</AlertDescription>
        </Alert>
      </section>
    );
  }

  const { frame } = decoded;
  const topCentrality = [...frame.nodes]
    .sort((a, b) => b.centrality - a.centrality || a.nodeId - b.nodeId)
    .slice(0, 5);

  return (
    <section
      aria-label={label}
      data-testid="chora-graph-explorer"
      data-plugin-id={CHORAVP1_PLUGIN_ID}
      data-storage="stateless_projector"
      data-db-writes={frame.dbWrites}
      className={cn('space-y-3 rounded-lg border border-border bg-surface/40 p-3', className)}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold text-foreground">{label}</span>
          <Badge variant="outline" data-testid="chora-stateless-badge" className="font-mono text-[11px]">
            stateless_projector · 0 DB writes
          </Badge>
          <Badge variant="secondary" data-testid="chora-stride-badge" className="font-mono text-[11px]">
            CHORAVP1 · {frame.header.recordStride}B stride · {frame.frameBytes}B
          </Badge>
        </div>
        <span data-testid="chora-frame-counts" className="font-mono text-muted-foreground">
          {frame.header.nodeCount} nodes · {frame.header.edgeCount} edges · tick {frame.header.frameTick}
        </span>
      </div>

      <dl className="grid gap-2 rounded-md border border-border bg-background/70 p-2.5 text-xs sm:grid-cols-3">
        <div>
          <dt className="text-muted-foreground">valid_at (World Time)</dt>
          <dd data-testid="chora-valid-at" className="font-mono text-foreground">
            {formatEpoch(frame.header.validAtEpochMs)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">known_at (Recorded Time)</dt>
          <dd data-testid="chora-known-at" className="font-mono text-foreground">
            {formatEpoch(frame.header.knownAtEpochMs)}
          </dd>
        </div>
        <div>
          <dt className="text-muted-foreground">Determinism Seed / Digest</dt>
          <dd data-testid="chora-seed-digest" className="font-mono text-foreground">
            seed {frame.header.masterSeed.toString()} · {frame.header.digestPrefixHex}
          </dd>
        </div>
      </dl>

      <GraphPicture label={label} graph={graph} fallback={fallback} />

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded border border-border bg-background/60 p-2.5 text-xs">
          <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
            CSR Centrality Overlay
          </h3>
          <ul data-testid="chora-centrality-list" className="mt-1.5 space-y-1">
            {topCentrality.map((node) => (
              <li key={node.nodeId} className="flex items-center justify-between gap-2 font-mono">
                <span className="truncate text-foreground">{node.label || `Node ${node.nodeId}`}</span>
                <span className="text-muted-foreground">{node.centrality.toFixed(3)}</span>
              </li>
            ))}
          </ul>
        </div>

        <div className="rounded border border-border bg-background/60 p-2.5 text-xs">
          <h3 className="font-semibold uppercase tracking-wide text-muted-foreground">
            Bitemporal Edges
          </h3>
          <ul data-testid="chora-edge-list" className="mt-1.5 space-y-1">
            {frame.edges.length === 0 ? (
              <li className="text-muted-foreground">No edges in frame.</li>
            ) : (
              frame.edges.map((edge) => {
                const isRefutes = (edge.edgeFlags & CHORAVP1_EDGE_FLAG_REFUTES) !== 0;
                const isContradicted = (edge.edgeFlags & CHORAVP1_EDGE_FLAG_CONTRADICTED) !== 0;
                const isLogos = (edge.edgeFlags & CHORAVP1_EDGE_FLAG_LOGOS_INFERRED) !== 0;
                return (
                  <li key={edge.edgeId} className="flex flex-wrap items-center gap-1.5">
                    <span className="font-medium text-foreground">
                      {nodeLabelById.get(edge.sourceNodeId) ?? edge.sourceNodeId}
                    </span>
                    <code className="text-[11px] text-muted-foreground">{edge.predicate || 'links'}</code>
                    <span className="font-medium text-foreground">
                      {nodeLabelById.get(edge.targetNodeId) ?? edge.targetNodeId}
                    </span>
                    {isRefutes && <Badge variant="destructive" className="text-[10px]">REFUTES</Badge>}
                    {isContradicted && <Badge variant="outline" className="text-[10px]">CONTRADICTED</Badge>}
                    {isLogos && <Badge variant="secondary" className="text-[10px]">LOGOS_INFERRED</Badge>}
                  </li>
                );
              })
            )}
          </ul>
        </div>
      </div>
    </section>
  );
}
