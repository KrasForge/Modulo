import { useMemo, useState } from 'react';
import { GitBranch, Link2, Sparkles } from 'lucide-react';
import { Button, cn } from '@/ui';
import type {
  EnclaveProjectedView,
  HumanTaskItem,
  SystemGateNode,
} from './workMissionsModel';
import type { FocusedSelection } from './FlightDeckAltitude';

export interface InteractiveDagViewProps {
  projected: EnclaveProjectedView;
  focusedItem: FocusedSelection | null;
  onFocusItem: (item: FocusedSelection) => void;
  onConnectDependency: (fromId: string, toId: string) => void;
}

interface DagNode {
  id: string;
  missionId: string;
  kind: 'human_task' | 'system_gate';
  title: string;
  badge: string;
  blockedBy: string[];
  durationHours: number;
  running: boolean;
  verified: boolean;
  col: number;
  row: number;
}

/**
 * Interactive SVG + HTML Topological Swimlane Dependencies Canvas (`dag` lens, PR #165 §4.2).
 * Highlights the zero-slack Critical Path in amber, pulses live Praxis cells on `◈` nodes,
 * and allows 2-click port wiring (`Output Port -> Input Port`) to declare blocking edges.
 */
export function InteractiveDagView({
  projected,
  focusedItem,
  onFocusItem,
  onConnectDependency,
}: InteractiveDagViewProps) {
  const [connectFromId, setConnectFromId] = useState<string | null>(null);
  const [highlightCritical, setHighlightCritical] = useState(true);

  const { nodes, edges, criticalIds, width, height } = useMemo(() => {
    const raw: Array<Omit<DagNode, 'col' | 'row'>> = [
      ...projected.systemGates.map((g: SystemGateNode) => ({
        id: g.id,
        missionId: g.mission_id,
        kind: 'system_gate' as const,
        title: g.title,
        badge: g.engine,
        blockedBy: g.blocked_by,
        durationHours: Math.max(0.5, g.cycle_p50_hours ?? g.duration_min / 60),
        running: g.state === 'RUNNING_CELL',
        verified: g.state === 'VERIFIED_RECEIPT',
      })),
      ...projected.humanTasks.map((t: HumanTaskItem) => ({
        id: t.id,
        missionId: t.mission_id,
        kind: 'human_task' as const,
        title: t.title,
        badge: `${t.duration_min}m`,
        blockedBy: t.blocked_by,
        durationHours: Math.max(0.5, t.cycle_p50_hours ?? t.duration_min / 60),
        running: false,
        verified: t.completed,
      })),
    ];

    const byId = new Map(raw.map((n) => [n.id, n]));
    const depthCache = new Map<string, number>();
    const computeDepth = (id: string, stack = new Set<string>()): number => {
      if (depthCache.has(id)) return depthCache.get(id)!;
      if (stack.has(id)) return 0;
      stack.add(id);
      const node = byId.get(id);
      if (!node || node.blockedBy.length === 0) {
        depthCache.set(id, 0);
        return 0;
      }
      const maxParent = Math.max(
        0,
        ...node.blockedBy
          .filter((dep) => byId.has(dep))
          .map((dep) => computeDepth(dep, stack) + 1),
      );
      depthCache.set(id, maxParent);
      return maxParent;
    };

    raw.forEach((n) => computeDepth(n.id));

    // Longest-path critical chain calculation
    const longestLen = new Map<string, number>();
    const longestPrev = new Map<string, string | null>();
    const computeLongest = (id: string, stack = new Set<string>()): number => {
      if (longestLen.has(id)) return longestLen.get(id)!;
      if (stack.has(id)) return 0;
      stack.add(id);
      const node = byId.get(id)!;
      let bestParentLen = 0;
      let bestParentId: string | null = null;
      for (const dep of node.blockedBy) {
        if (!byId.has(dep)) continue;
        const len = computeLongest(dep, stack);
        if (len > bestParentLen) {
          bestParentLen = len;
          bestParentId = dep;
        }
      }
      const total = bestParentLen + node.durationHours;
      longestLen.set(id, total);
      longestPrev.set(id, bestParentId);
      return total;
    };
    raw.forEach((n) => computeLongest(n.id));

    let endCritId: string | null = null;
    let bestCritLen = -1;
    for (const [id, len] of longestLen.entries()) {
      if (len > bestCritLen) {
        bestCritLen = len;
        endCritId = id;
      }
    }
    const crit = new Set<string>();
    while (endCritId) {
      crit.add(endCritId);
      endCritId = longestPrev.get(endCritId) ?? null;
    }

    const colRows = new Map<number, number>();
    const positioned: DagNode[] = raw.map((n) => {
      const col = depthCache.get(n.id) ?? 0;
      const row = colRows.get(col) ?? 0;
      colRows.set(col, row + 1);
      return { ...n, col, row };
    });

    const maxCol = Math.max(1, ...positioned.map((n) => n.col));
    const maxRow = Math.max(1, ...positioned.map((n) => n.row));

    const edgeList: Array<{ from: DagNode; to: DagNode; isCritical: boolean }> = [];
    const posById = new Map(positioned.map((n) => [n.id, n]));
    for (const target of positioned) {
      for (const dep of target.blockedBy) {
        const src = posById.get(dep);
        if (src) {
          edgeList.push({
            from: src,
            to: target,
            isCritical: crit.has(src.id) && crit.has(target.id),
          });
        }
      }
    }

    return {
      nodes: positioned,
      edges: edgeList,
      criticalIds: crit,
      width: Math.max(620, (maxCol + 1) * 260 + 40),
      height: Math.max(240, (maxRow + 1) * 108 + 36),
    };
  }, [projected.systemGates, projected.humanTasks]);

  const cardWidth = 224;
  const cardHeight = 76;
  const xFor = (col: number) => 20 + col * 260;
  const yFor = (row: number) => 20 + row * 104;

  return (
    <section
      aria-label="Interactive dependencies graph"
      data-testid="interactive-dag-canvas"
      className="space-y-3 rounded-xl border border-border bg-surface/50 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <GitBranch className="size-4 text-primary" aria-hidden="true" />
          <h3 className="text-xs font-semibold text-foreground">
            Topological Swimlanes & Critical Path
          </h3>
          <span className="rounded-full bg-surface-2 px-2 py-px text-xxs text-muted-foreground">
            {nodes.length} nodes · {edges.length} edges
          </span>
        </div>

        <div className="flex items-center gap-2">
          {connectFromId && (
            <span className="inline-flex items-center gap-1 rounded-md bg-primary/15 px-2 py-0.5 text-xxs font-medium text-primary">
              <Link2 className="size-3" />
              Wiring from {connectFromId} — click a target input port
              <button
                type="button"
                onClick={() => setConnectFromId(null)}
                className="ml-1 underline"
              >
                Cancel
              </button>
            </span>
          )}
          <Button
            size="sm"
            variant={highlightCritical ? 'secondary' : 'outline'}
            onClick={() => setHighlightCritical((v) => !v)}
            className="h-7 gap-1 px-2 text-xxs"
          >
            <Sparkles className="size-3 text-warning" aria-hidden="true" />
            <span>Critical Path</span>
          </Button>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-border/70 bg-background/70">
        <div className="relative" style={{ width, height }}>
          {/* SVG dependency curves */}
          <svg
            width={width}
            height={height}
            className="pointer-events-none absolute inset-0"
            aria-hidden="true"
          >
            {edges.map((edge) => {
              const x1 = xFor(edge.from.col) + cardWidth;
              const y1 = yFor(edge.from.row) + cardHeight / 2;
              const x2 = xFor(edge.to.col);
              const y2 = yFor(edge.to.row) + cardHeight / 2;
              const midX = (x1 + x2) / 2;
              const crit = highlightCritical && edge.isCritical;
              return (
                <path
                  key={`${edge.from.id}->${edge.to.id}`}
                  d={`M ${x1} ${y1} C ${midX} ${y1}, ${midX} ${y2}, ${x2} ${y2}`}
                  fill="none"
                  stroke={crit ? 'rgb(245 158 11)' : 'currentColor'}
                  strokeOpacity={crit ? 0.9 : 0.35}
                  strokeWidth={crit ? 2.5 : 1.5}
                />
              );
            })}
          </svg>

          {/* Interactive HTML nodes */}
          {nodes.map((node) => {
            const selected = focusedItem?.id === node.id;
            const isCrit = highlightCritical && criticalIds.has(node.id);
            return (
              <div
                key={node.id}
                data-testid={`dag-node-${node.id}`}
                data-critical={isCrit ? 'true' : 'false'}
                style={{
                  left: xFor(node.col),
                  top: yFor(node.row),
                  width: cardWidth,
                  height: cardHeight,
                }}
                onClick={() => onFocusItem({ kind: node.kind, id: node.id })}
                className={cn(
                  'absolute flex cursor-pointer flex-col justify-between rounded-lg border bg-background p-2.5 text-left transition-colors',
                  selected
                    ? 'border-primary ring-1 ring-primary/40'
                    : isCrit
                      ? 'border-warning/60 bg-warning/5'
                      : 'border-border hover:border-primary/40',
                )}
              >
                {/* Input port (left) */}
                <button
                  type="button"
                  title={connectFromId ? `Connect ${connectFromId} -> ${node.id}` : 'Dependency input port'}
                  aria-label={`Connect dependency into ${node.title}`}
                  data-testid={`dag-in-port-${node.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    if (connectFromId && connectFromId !== node.id) {
                      onConnectDependency(connectFromId, node.id);
                      setConnectFromId(null);
                    }
                  }}
                  className={cn(
                    'absolute -left-2 top-1/2 size-3.5 -translate-y-1/2 rounded-full border transition-transform hover:scale-125',
                    connectFromId && connectFromId !== node.id
                      ? 'border-primary bg-primary/30'
                      : 'border-border bg-surface',
                  )}
                />

                {/* Output port (right) */}
                <button
                  type="button"
                  title="Click to wire dependency to another node"
                  aria-label={`Start dependency from ${node.title}`}
                  data-testid={`dag-out-port-${node.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    setConnectFromId((cur) => (cur === node.id ? null : node.id));
                  }}
                  className={cn(
                    'absolute -right-2 top-1/2 size-3.5 -translate-y-1/2 rounded-full border transition-transform hover:scale-125',
                    connectFromId === node.id
                      ? 'border-primary bg-primary'
                      : 'border-border bg-surface hover:border-primary',
                  )}
                />

                <div className="flex items-center justify-between gap-1 text-xxs">
                  <span className="inline-flex items-center gap-1 font-mono text-muted-foreground">
                    {node.kind === 'system_gate' ? (
                      <span className="text-primary">◈</span>
                    ) : (
                      <span>[ ]</span>
                    )}
                    <span>{node.missionId}</span>
                  </span>
                  <span className="inline-flex items-center gap-1 rounded bg-surface-2 px-1.5 py-0.5 text-xxs text-muted-foreground">
                    {node.running && (
                      <span className="size-1.5 animate-pulse rounded-full bg-primary" />
                    )}
                    <span>{node.verified ? 'Done' : node.badge}</span>
                  </span>
                </div>

                <div className="truncate text-xs font-medium text-foreground">{node.title}</div>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
