// The map in History: explorations as one graph. Questions are squares, pages are circles merged by URL
// across sessions; arrows show which page led to which; colour shows what became of each page.
import { useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import { forceCollide, forceLink, forceManyBody, forceSimulation, forceX, forceY, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { Compass, ExternalLink } from 'lucide-react';
import { Button } from '@/ui';
import { exploreRoute } from '../../explore';
import { OUTCOME_LABEL, trailMap, type ExplorationSession, type MapEdge, type MapNode, type Outcome } from './explorationTrail';
import { OUTCOME_COLOR } from './explorationOutcome';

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

export function ExplorationMap({ sessions, hidden, outcomeOf, deadEnds, focusSession, openSession, navigateView }: {
  sessions: ExplorationSession[]; hidden: ReadonlySet<Outcome>; outcomeOf: (url: string) => Outcome | undefined; deadEnds: Set<string>;
  /** Session whose question starts out selected. */
  focusSession?: string | null;
  openSession: (sessionId: string) => void; navigateView: (view: string) => void;
}) {
  const [picked, setSelected] = useState<string | undefined>(focusSession ? `q:${focusSession}` : undefined);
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

  const map = useMemo(() => trailMap(sessions, outcomeOf, deadEnds), [sessions, outcomeOf, deadEnds]);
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
  // A picked node that the filters removed is no longer selected.
  const node = picked ? visible.nodes.find((item) => item.id === picked) : undefined;
  const selected = node?.id;
  // A question lights up its whole trail, a page the pages directly around it.
  const near = useMemo(() => {
    if (!node) return new Set<string>();
    if (node.kind === 'question') return new Set(map.nodes.filter((item) => item.sessions.includes(node.sessionId ?? '')).map((item) => item.id));
    return new Set([node.id, ...map.edges.flatMap((edge) => (edge.source === node.id ? [edge.target] : edge.target === node.id ? [edge.source] : []))]);
  }, [map, node]);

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

  return <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_18rem]">
    <div className="relative overflow-hidden rounded-lg border border-border bg-card">
      <svg ref={svgRef} role="img" aria-label="Map of your explorations" className="h-[34rem] w-full cursor-grab touch-none select-none active:cursor-grabbing" viewBox={viewBox}
        onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={() => { drag.current = null; }}
        onWheel={(event) => setView((current) => ({ ...current, k: Math.min(6, Math.max(0.4, current.k * (event.deltaY < 0 ? 1.15 : 1 / 1.15))) }))}
        onClick={(event) => { if (!(event.target as Element).closest('[data-node]')) setSelected(undefined); }}>
        <defs><marker id="trail-arrow" viewBox="0 0 8 8" refX="8" refY="4" markerWidth="5" markerHeight="5" orient="auto"><path d="M0,0 L8,4 L0,8 z" fill="hsl(var(--muted-foreground))" /></marker></defs>
        {visible.edges.map((edge) => {
          const a = positions.get(edge.source); const b = positions.get(edge.target);
          if (!a || !b) return null;
          const target = map.nodes.find((item) => item.id === edge.target)!;
          const len = Math.hypot(b.x - a.x, b.y - a.y) || 1; const r = (radius(target) + 2) * unit;
          const lit = node && (node.kind === 'question' ? near.has(edge.source) && near.has(edge.target) : edge.source === node.id || edge.target === node.id);
          return <line key={edge.id} x1={a.x} y1={a.y} x2={b.x - ((b.x - a.x) / len) * r} y2={b.y - ((b.y - a.y) / len) * r}
            stroke={lit ? 'hsl(var(--primary))' : 'hsl(var(--border-strong))'} strokeWidth={(lit ? 1.6 : 1) * unit}
            strokeDasharray={edge.kind === 'inferred' ? `${3 * unit} ${3 * unit}` : edge.kind === 'suggested' ? `${6 * unit} ${2 * unit}` : undefined}
            opacity={selected && !lit ? 0.25 : 0.9} markerEnd={edge.kind === 'asked' ? undefined : 'url(#trail-arrow)'} />;
        })}
        {visible.nodes.map((item) => {
          const point = positions.get(item.id)!; const r = radius(item) * unit;
          const dim = node && !near.has(item.id);
          const fill = item.kind === 'question' ? 'hsl(var(--foreground))' : OUTCOME_COLOR[item.outcome ?? 'visited'];
          return <g key={item.id} data-node transform={`translate(${point.x} ${point.y})`} opacity={dim ? 0.3 : 1} className="cursor-pointer"
            onClick={() => setSelected(item.id === selected ? undefined : item.id)} role="button" aria-label={item.label}>
            <title>{item.label}</title>
            {item.kind === 'question' ? <rect x={-r} y={-r} width={r * 2} height={r * 2} rx={2} fill={fill} />
              : <circle r={r} fill={fill} stroke={item.sessions.length > 1 ? 'hsl(var(--foreground))' : 'none'} strokeWidth={1.5 * unit} />}
            {/* The panel beside the map names the selected question. */}
          {!(item.kind === 'question' && item.id === selected) && (item.kind === 'question' || item.id === selected || item.sessions.length > 1 || (node?.kind === 'question' && near.has(item.id))) &&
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
          <p className="text-xs text-muted-foreground">{node.visits} {node.visits === 1 ? 'page' : 'pages'}</p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => openSession(node.sessionId ?? '')}>Open session</Button>
            <Button size="sm" onClick={() => navigateView(exploreRoute(node.label))}><Compass />Explore again</Button>
          </div>
        </>}
      </section> : <p className="text-xs text-muted-foreground">Select a question or page. Drag to move, scroll to zoom.</p>}
      <p className="text-xxs text-muted-foreground">Squares are questions. An outlined page came up in several sessions. Long dashes: followed a suggestion; short dashes: older visits whose link wasn’t recorded.</p>
    </aside>
  </div>;
}
