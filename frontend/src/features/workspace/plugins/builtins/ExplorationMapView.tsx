// Trail map: everything you explored, as one graph. Questions are squares, pages are circles merged by
// URL across sessions; arrows show which page led to which; colour shows what became of each page.
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { Compass, ExternalLink, Map as MapIcon, RefreshCw } from 'lucide-react';
import { Button, cn } from '@/ui';
import type { WorkspaceViewProps } from '../types';
import { ToolPage } from '../../workspaceTools/ToolPage';
import { exploreRoute } from '../../explore';
import { OUTCOME_LABEL, trailMap, type MapEdge, type MapNode, type Outcome } from './explorationTrail';
import { useDeadEnds, useExplorationSessions, useIntakeNamespace, usePageOutcomes } from './useExplorationHistory';

const OUTCOME_COLOR: Record<Outcome, string> = {
  research: 'hsl(var(--primary))', decision: 'hsl(var(--info))', bookmarked: 'hsl(var(--success))',
  saved: 'hsl(var(--warning))', visited: 'hsl(var(--muted-foreground))', 'dead-end': 'hsl(var(--destructive))',
};
const RANGES = [{ id: 'all', label: 'All time', days: 0 }, { id: '90', label: '90 days', days: 90 }, { id: '30', label: '30 days', days: 30 }] as const;
type Positioned = MapNode & SimulationNodeDatum;

function layout(nodes: MapNode[], edges: MapEdge[]): Map<string, { x: number; y: number }> {
  const sim: Positioned[] = nodes.map((node) => ({ ...node }));
  const links: SimulationLinkDatum<Positioned>[] = edges.map((edge) => ({ source: edge.source, target: edge.target }));
  forceSimulation(sim)
    .force('link', forceLink<Positioned, SimulationLinkDatum<Positioned>>(links).id((node) => node.id).distance((link) => (typeof link.source === 'object' && link.source.kind === 'question' ? 70 : 55)).strength(0.7))
    .force('charge', forceManyBody().strength(-160))
    .force('collide', forceCollide<Positioned>((node) => radius(node) + 6))
    .force('x', forceX(0).strength(0.04)).force('y', forceY(0).strength(0.04))
    .stop().tick(300);
  return new Map(sim.map((node) => [node.id, { x: node.x ?? 0, y: node.y ?? 0 }]));
}
const radius = (node: MapNode) => (node.kind === 'question' ? 9 : 5 + Math.min(7, (node.sessions.length - 1) * 2.5 + Math.log2(node.visits)));

export function ExplorationMapView({ navigateView }: WorkspaceViewProps) {
  const { namespace, ready } = useIntakeNamespace();
  const { sessions, error, reload } = useExplorationSessions(namespace, ready);
  const outcomeOf = usePageOutcomes();
  const { marks } = useDeadEnds();
  const [range, setRange] = useState<(typeof RANGES)[number]['id']>('all');
  const [hidden, setHidden] = useState<Set<Outcome>>(new Set());
  const [selected, setSelected] = useState<string>();
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef<{ x: number; y: number } | null>(null);
  const [width, setWidth] = useState(800);
  const observer = useRef<ResizeObserver | null>(null);
  const svgRef = (element: SVGSVGElement | null) => {
    observer.current?.disconnect();
    if (!element) return;
    setWidth(element.clientWidth || 800);
    observer.current = new ResizeObserver(() => setWidth(element.clientWidth || 800));
    observer.current.observe(element);
  };

  const days = RANGES.find((item) => item.id === range)!.days;
  const map = useMemo(() => {
    const since = days ? Date.now() - days * 86_400_000 : 0;
    const inRange = (sessions ?? []).filter((session) => (session.updated_at_ms ?? session.created_at_ms ?? Date.now()) >= since);
    return trailMap(inRange, outcomeOf, marks);
  }, [sessions, outcomeOf, marks, days]);
  const visible = useMemo(() => {
    const nodes = map.nodes.filter((node) => node.kind === 'question' || !hidden.has(node.outcome ?? 'visited'));
    const ids = new Set(nodes.map((node) => node.id));
    return { nodes, edges: map.edges.filter((edge) => ids.has(edge.source) && ids.has(edge.target)) };
  }, [map, hidden]);
  const positions = useMemo(() => layout(visible.nodes, visible.edges), [visible]);
  const bounds = useMemo(() => {
    const points = [...positions.values()];
    if (!points.length) return { x: -200, y: -150, w: 400, h: 300 };
    const xs = points.map((point) => point.x); const ys = points.map((point) => point.y);
    const pad = 60; const x = Math.min(...xs) - pad; const y = Math.min(...ys) - pad;
    return { x, y, w: Math.max(...xs) - x + pad, h: Math.max(...ys) - y + pad };
  }, [positions]);
  const node = selected ? map.nodes.find((item) => item.id === selected) : undefined;
  const neighbours = useMemo(() => new Set(selected ? map.edges.flatMap((edge) => edge.source === selected ? [edge.target] : edge.target === selected ? [edge.source] : []) : []), [map.edges, selected]);
  const counts = useMemo(() => {
    const result = new Map<Outcome, number>();
    for (const item of map.nodes) if (item.kind === 'page') result.set(item.outcome ?? 'visited', (result.get(item.outcome ?? 'visited') ?? 0) + 1);
    return result;
  }, [map.nodes]);
  const questions = map.nodes.filter((item) => item.kind === 'question').length;
  const pages = map.nodes.length - questions;
  const recurring = map.nodes.filter((item) => item.kind === 'page' && item.sessions.length > 1).length;

  const onPointerDown = (event: ReactPointerEvent<SVGSVGElement>) => { if ((event.target as Element).closest('[data-node]')) return; drag.current = { x: event.clientX, y: event.clientY }; event.currentTarget.setPointerCapture(event.pointerId); };
  const onPointerMove = (event: ReactPointerEvent<SVGSVGElement>) => {
    if (!drag.current) return;
    const scale = bounds.w / (event.currentTarget.clientWidth * view.k);
    setView((current) => ({ ...current, x: current.x - (event.clientX - drag.current!.x) * scale, y: current.y - (event.clientY - drag.current!.y) * scale }));
    drag.current = { x: event.clientX, y: event.clientY };
  };
  const vb = { w: bounds.w / view.k, h: bounds.h / view.k };
  // World units per screen pixel: marks and labels keep their on-screen size at any zoom.
  const unit = Math.max(vb.w / width, vb.h / 544);
  const viewBox = `${bounds.x + view.x + (bounds.w - vb.w) / 2} ${bounds.y + view.y + (bounds.h - vb.h) / 2} ${vb.w} ${vb.h}`;

  return <ToolPage title="Trail map" icon={MapIcon} wide
    description={sessions ? `${questions} explorations · ${pages} pages · ${recurring} reached more than once` : 'Loading your explorations…'}
    actions={<div className="flex items-center gap-1">
      {RANGES.map((item) => <Button key={item.id} size="sm" variant={range === item.id ? 'secondary' : 'ghost'} onClick={() => setRange(item.id)}>{item.label}</Button>)}
      <Button size="icon-sm" variant="ghost" aria-label="Reload" onClick={reload}><RefreshCw /></Button>
    </div>}>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {sessions && !map.nodes.length ? <div className="rounded-lg border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
      <p className="font-medium text-foreground">Nothing explored yet</p>
      <p className="mt-1">Each Exploration adds its question and the pages you visited here.</p>
      <Button size="sm" className="mt-3" onClick={() => navigateView('information-intake')}><Compass />Start exploring</Button>
    </div> : <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
      <div className="relative overflow-hidden rounded-lg border border-border bg-card">
        <svg ref={svgRef} role="img" aria-label="Trail map" className="h-[34rem] w-full cursor-grab touch-none select-none active:cursor-grabbing" viewBox={viewBox}
          onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }}
          onWheel={(event) => setView((current) => ({ ...current, k: Math.min(6, Math.max(0.4, current.k * (event.deltaY < 0 ? 1.15 : 1 / 1.15))) }))}
          onClick={(event) => { if (!(event.target as Element).closest('[data-node]')) setSelected(undefined); }}>
          <defs><marker id="trail-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="hsl(var(--muted-foreground))" /></marker></defs>
          {visible.edges.map((edge) => {
            const a = positions.get(edge.source); const b = positions.get(edge.target);
            if (!a || !b) return null;
            const target = map.nodes.find((item) => item.id === edge.target)!;
            const len = Math.hypot(b.x - a.x, b.y - a.y) || 1; const r = (radius(target) + 2) * unit;
            const lit = selected && (edge.source === selected || edge.target === selected);
            return <line key={edge.id} x1={a.x} y1={a.y} x2={b.x - ((b.x - a.x) / len) * r} y2={b.y - ((b.y - a.y) / len) * r}
              stroke={lit ? 'hsl(var(--primary))' : 'hsl(var(--border-strong))'} strokeWidth={(lit ? 1.6 : 1) * unit}
              strokeDasharray={edge.kind === 'inferred' ? `${3 * unit} ${3 * unit}` : edge.kind === 'suggested' ? `${6 * unit} ${2 * unit}` : undefined}
              opacity={selected && !lit ? 0.25 : 0.9} markerEnd={edge.kind === 'asked' ? undefined : 'url(#trail-arrow)'} />;
          })}
          {visible.nodes.map((item) => {
            const point = positions.get(item.id)!; const r = radius(item) * unit;
            const dim = selected && item.id !== selected && !neighbours.has(item.id);
            const fill = item.kind === 'question' ? 'hsl(var(--foreground))' : OUTCOME_COLOR[item.outcome ?? 'visited'];
            return <g key={item.id} data-node transform={`translate(${point.x} ${point.y})`} opacity={dim ? 0.3 : 1} className="cursor-pointer"
              onClick={() => setSelected(item.id === selected ? undefined : item.id)} role="button" aria-label={item.label}>
              <title>{item.label}</title>
              {item.kind === 'question' ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={2} fill={fill} />
                : <circle r={r} fill={fill} stroke={item.sessions.length > 1 ? 'hsl(var(--foreground))' : 'none'} strokeWidth={1.5 * unit} />}
              {(item.kind === 'question' || item.id === selected || item.sessions.length > 1) &&
                <text y={-r - 4 * unit} textAnchor="middle" className="fill-foreground" fontSize={11 * unit} style={{ paintOrder: 'stroke', stroke: 'hsl(var(--card))', strokeWidth: 3 * unit }}>{item.label.length > 34 ? `${item.label.slice(0, 33)}…` : item.label}</text>}
            </g>;
          })}
        </svg>
        <div className="absolute bottom-2 left-2 flex gap-1">
          <Button size="sm" variant="outline" className="h-7" onClick={() => setView({ x: 0, y: 0, k: 1 })}>Fit</Button>
        </div>
      </div>
      <aside className="space-y-3 text-sm">
        {node ? <section className="space-y-2 rounded-lg border border-border bg-card p-3">
          <p className="text-xxs font-semibold uppercase tracking-wide text-muted-foreground">{node.kind === 'question' ? 'Exploration' : OUTCOME_LABEL[node.outcome ?? 'visited']}</p>
          <p className="font-medium leading-snug">{node.label}</p>
          {node.kind === 'page' ? <>
            <p className="text-xs text-muted-foreground">Visited {node.visits}× in {node.sessions.length} {node.sessions.length === 1 ? 'session' : 'sessions'}</p>
            <div className="flex flex-wrap gap-2">
              {node.url && <Button size="sm" variant="outline" asChild><a href={node.url} target="_blank" rel="noreferrer"><ExternalLink />Open</a></Button>}
              <Button size="sm" onClick={() => navigateView(exploreRoute(node.label, node.url))}><Compass />Explore this again</Button>
            </div>
          </> : <>
            <p className="text-xs text-muted-foreground">{node.visits} pages</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => navigateView(`exploration-log?session=${encodeURIComponent(node.sessionId ?? '')}`)}>Open in log</Button>
              <Button size="sm" onClick={() => navigateView(exploreRoute(node.label))}><Compass />Explore again</Button>
            </div>
          </>}
        </section> : <p className="text-xs text-muted-foreground">Select a question or page. Drag to move, scroll to zoom.</p>}
        <section className="rounded-lg border border-border p-3">
          <p className="mb-1 text-xs font-semibold">What became of each page</p>
          <ul className="space-y-0.5">{(Object.keys(OUTCOME_LABEL) as Outcome[]).map((outcome) => <li key={outcome}>
            <button type="button" className={cn('flex w-full items-center gap-2 rounded px-1 py-0.5 text-left text-xs hover:bg-muted/50', hidden.has(outcome) && 'opacity-40')}
              aria-pressed={!hidden.has(outcome)} onClick={() => setHidden((current) => { const next = new Set(current); if (next.has(outcome)) next.delete(outcome); else next.add(outcome); return next; })}>
              <span className="size-2.5 shrink-0 rounded-full" style={{ background: OUTCOME_COLOR[outcome] }} />
              <span className="flex-1">{OUTCOME_LABEL[outcome]}</span><span className="text-muted-foreground">{counts.get(outcome) ?? 0}</span>
            </button></li>)}</ul>
          <p className="mt-2 text-xxs text-muted-foreground">Squares are questions. An outlined page came up in several sessions. Long dashes: followed a suggestion; short dashes: older visits whose link wasn’t recorded.</p>
        </section>
        {map.themes.length > 0 && <section className="rounded-lg border border-border p-3">
          <p className="mb-1 text-xs font-semibold">Recurring themes</p>
          <div className="flex flex-wrap gap-1">{map.themes.map((theme) => <button key={theme.term} type="button" className="rounded-full border border-border px-2 py-0.5 text-xs hover:border-primary"
            title={`Shared by suggestions in ${theme.sessions} sessions`} onClick={() => navigateView(exploreRoute(theme.term))}>{theme.term} <span className="text-muted-foreground">{theme.sessions}</span></button>)}</div>
        </section>}
      </aside>
    </div>}
  </ToolPage>;
}
