import { useEffect, useRef } from 'react';
import { forceCenter, forceCollide, forceLink, forceManyBody, forceSimulation, type Simulation, type SimulationLinkDatum, type SimulationNodeDatum } from 'd3-force';
import { createTokenPalette, clampZoom } from '../workspace/canvasPalette';
import { clusterHue, convexHull, detectCommunities, padHull } from './graphClusters';
import { KIND_COLORS } from './kinds';
import type { Graph, GraphNode } from './ctiApi';

interface CNode extends SimulationNodeDatum { id: string; name: string; kind: GraphNode['kind']; status: string; degree: number }
type CLink = SimulationLinkDatum<CNode> & { type: string; inferred: boolean };

const MIN_K = 0.2;
const MAX_K = 4;
/** Below this zoom only the important labels are drawn, so a dense graph stays readable. */
const LABEL_ALL_K = 1.3;

export interface CtiGraphCanvasProps {
  graph: Graph;
  focus: string;
  selectedId?: string;
  onSelect: (node: GraphNode) => void;
  onFocus: (id: string) => void;
  /** Set by the parent so its zoom and fit buttons can drive the canvas. */
  controls?: { current: { zoomBy: (factor: number) => void; fit: () => void } | null };
}

/**
 * The CTI graph on a canvas: d3-force for layout, wheel to zoom, drag to pan, drag a node to
 * pin it, hover to isolate a neighbourhood, double-click to re-centre the walk on a record.
 *
 * Canvas rather than SVG because a case graph runs to hundreds of nodes and thousands of edges,
 * where one element per node costs more than redrawing the lot.
 */
export function CtiGraphCanvas({ graph, focus, selectedId, onSelect, onFocus, controls }: CtiGraphCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const selectedRef = useRef<string | undefined>(selectedId);
  const hoverRef = useRef<string | null>(null);

  useEffect(() => { selectedRef.current = selectedId; }, [selectedId]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    // Same reason as the context below: narrowing does not reach the hoisted closures.
    const host: HTMLDivElement = container;
    const surface: HTMLCanvasElement = canvas;
    const context = canvas.getContext('2d');
    if (!context) return;
    // Bound to a non-nullable local: the narrowing above does not survive into the hoisted
    // draw/resize closures below.
    const ctx: CanvasRenderingContext2D = context;

    const palette = createTokenPalette();
    const degree = new Map<string, number>();
    for (const edge of graph.edges) {
      degree.set(edge.sourceId, (degree.get(edge.sourceId) ?? 0) + 1);
      degree.set(edge.targetId, (degree.get(edge.targetId) ?? 0) + 1);
    }
    const nodes: CNode[] = graph.nodes.map(node => ({ ...node, degree: degree.get(node.id) ?? 0 }));
    const byId = new Map(nodes.map(node => [node.id, node]));
    const links: CLink[] = graph.edges
      .filter(edge => byId.has(edge.sourceId) && byId.has(edge.targetId) && edge.sourceId !== edge.targetId)
      .map(edge => ({ source: byId.get(edge.sourceId)!, target: byId.get(edge.targetId)!, type: edge.type, inferred: !!edge.inferredBy }));
    const neighbours = new Map<string, Set<string>>();
    for (const link of links) {
      const a = (link.source as CNode).id;
      const b = (link.target as CNode).id;
      if (!neighbours.has(a)) neighbours.set(a, new Set());
      if (!neighbours.has(b)) neighbours.set(b, new Set());
      neighbours.get(a)!.add(b);
      neighbours.get(b)!.add(a);
    }

    let W = 0;
    let H = 0;
    const view = { x: 0, y: 0, k: 1 };
    let fitted = false;
    const radius = (node: CNode) => 5 + Math.min(7, Math.sqrt(node.degree) * 2);

    // Which records mostly talk to each other. The physics below is built around this, so a
    // cluster pulls itself together and drifts clear of the others instead of everything
    // settling into one even mesh where no grouping is visible.
    const community = detectCommunities(
      nodes.map(node => ({ id: node.id })),
      links.map(link => ({ source: (link.source as CNode).id, target: (link.target as CNode).id })));
    const sizes = new Map<number, number>();
    for (const value of community.values()) sizes.set(value, (sizes.get(value) ?? 0) + 1);
    const sameCluster = (link: CLink) => community.get((link.source as CNode).id) === community.get((link.target as CNode).id);

    /** Draws each community towards its own centre of mass, which is what separates the groups. */
    function clusterForce(alpha: number) {
      const sumX = new Map<number, number>();
      const sumY = new Map<number, number>();
      const count = new Map<number, number>();
      for (const node of nodes) {
        const group = community.get(node.id)!;
        sumX.set(group, (sumX.get(group) ?? 0) + (node.x ?? 0));
        sumY.set(group, (sumY.get(group) ?? 0) + (node.y ?? 0));
        count.set(group, (count.get(group) ?? 0) + 1);
      }
      const pull = 0.22 * alpha;
      for (const node of nodes) {
        const group = community.get(node.id)!;
        const members = count.get(group)!;
        if (members < 2) continue;
        node.vx = (node.vx ?? 0) + ((sumX.get(group)! / members) - (node.x ?? 0)) * pull;
        node.vy = (node.vy ?? 0) + ((sumY.get(group)! / members) - (node.y ?? 0)) * pull;
      }
    }

    const sim: Simulation<CNode, CLink> = forceSimulation(nodes)
      // An edge inside a cluster is a spring; an edge between clusters is a thread, so the
      // groups stay joined without being dragged into each other.
      .force('link', forceLink<CNode, CLink>(links).id(node => node.id)
        .distance(link => (sameCluster(link) ? 46 : 190))
        .strength(link => (sameCluster(link) ? 0.9 : 0.04)))
      .force('charge', forceManyBody<CNode>().strength(-210).distanceMax(700))
      .force('collide', forceCollide<CNode>().radius(node => radius(node) + 9))
      .force('cluster', clusterForce)
      // Weak, so it only stops the whole picture drifting off; the clusters space themselves.
      .force('centre', forceCenter(0, 0).strength(0.04))
      .on('tick', () => { if (!fitted && sim.alpha() < 0.35) { fitted = true; fit(); } draw(); });

    const toWorld = (mx: number, my: number) => ({ x: (mx - view.x) / view.k, y: (my - view.y) / view.k });
    function nodeAt(mx: number, my: number): CNode | null {
      const point = toWorld(mx, my);
      let best: CNode | null = null;
      let bestDistance = Math.max(14, 18 / view.k);
      for (const node of nodes) {
        if (node.x == null || node.y == null) continue;
        const distance = Math.hypot(node.x - point.x, node.y - point.y);
        if (distance < bestDistance) { bestDistance = distance; best = node; }
      }
      return best;
    }

    function draw() {
      if (!W || !H) return;
      const hover = hoverRef.current;
      const near = hover ? neighbours.get(hover) : null;
      const selected = selectedRef.current;
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      ctx.translate(view.x, view.y);
      ctx.scale(view.k, view.k);

      // A soft region behind each group, so a forming cluster is visible as a shape rather than
      // something you have to infer from edge density.
      for (const [group, size] of sizes) {
        if (size < 3) continue;
        const members = nodes.filter(node => community.get(node.id) === group && node.x != null && node.y != null)
          .map(node => ({ x: node.x as number, y: node.y as number }));
        const hull = padHull(convexHull(members), 26);
        if (hull.length < 3) continue;
        const hue = clusterHue(group);
        ctx.beginPath();
        ctx.moveTo(hull[0].x, hull[0].y);
        for (const point of hull.slice(1)) ctx.lineTo(point.x, point.y);
        ctx.closePath();
        ctx.fillStyle = `hsl(${hue} 65% 55% / ${hover ? 0.05 : 0.09})`;
        ctx.strokeStyle = `hsl(${hue} 65% 60% / ${hover ? 0.12 : 0.28})`;
        ctx.lineWidth = 1.5 / view.k;
        ctx.fill();
        ctx.stroke();
      }

      for (const link of links) {
        const a = link.source as CNode;
        const b = link.target as CNode;
        if (a.x == null || b.x == null) continue;
        const active = !hover || a.id === hover || b.id === hover;
        const bridge = !sameCluster(link);
        ctx.beginPath();
        // A link between two clusters is the interesting one, so it is drawn to be seen.
        ctx.strokeStyle = bridge
          ? palette.color('--foreground', active ? 0.5 : 0.1)
          : palette.color('--border-strong', active ? 0.75 : 0.12);
        ctx.lineWidth = (bridge ? 2 : active && hover ? 1.8 : 1.1) / view.k;
        ctx.setLineDash(link.inferred ? [5 / view.k, 4 / view.k] : []);
        ctx.moveTo(a.x, a.y ?? 0);
        ctx.lineTo(b.x ?? 0, b.y ?? 0);
        ctx.stroke();
      }
      ctx.setLineDash([]);

      for (const node of nodes) {
        if (node.x == null || node.y == null) continue;
        const isFocus = node.id === focus || node.id === graph.seed;
        const isSelected = node.id === selected;
        const dimmed = hover != null && node.id !== hover && !near?.has(node.id);
        const r = radius(node) * (isFocus ? 1.4 : 1);
        ctx.globalAlpha = dimmed ? 0.25 : 1;
        if (isSelected || node.id === hover) {
          ctx.beginPath();
          ctx.arc(node.x, node.y, r + 6, 0, Math.PI * 2);
          ctx.fillStyle = palette.color('--primary', 0.18);
          ctx.fill();
        }
        ctx.beginPath();
        ctx.fillStyle = palette.resolve(KIND_COLORS[node.kind], node.status === 'dead' || node.status === 'retired' ? 0.4 : 1);
        ctx.strokeStyle = isSelected ? palette.color('--ring') : palette.color('--background');
        ctx.lineWidth = (isSelected ? 2.5 : 1.2) / view.k;
        // Malware is square so it never reads as an actor where the two hues are close.
        if (node.kind === 'malware') ctx.rect(node.x - r, node.y - r, r * 2, r * 2);
        else ctx.arc(node.x, node.y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();

        // Labelling everything at every zoom is what made this unreadable, so show a label when
        // it matters: the centre, the selection, what the pointer is on, and the biggest hubs.
        const important = isFocus || isSelected || node.id === hover || (near?.has(node.id) ?? false);
        if (important || view.k >= LABEL_ALL_K || node.degree >= 8) {
          ctx.globalAlpha = dimmed ? 0.25 : 1;
          ctx.font = `${important ? 600 : 400} ${11 / view.k}px ${palette.fontFamily()}`;
          ctx.fillStyle = palette.color(important ? '--foreground' : '--muted-foreground');
          ctx.textAlign = 'center';
          const label = node.name.length > 34 ? `${node.name.slice(0, 32)}…` : node.name;
          ctx.fillText(label, node.x, node.y + r + 13 / view.k);
        }
        ctx.globalAlpha = 1;
      }
      ctx.restore();
    }

    function fit() {
      if (!W || !H) return;
      let minX = Infinity; let minY = Infinity; let maxX = -Infinity; let maxY = -Infinity;
      for (const node of nodes) {
        if (node.x == null || node.y == null) continue;
        minX = Math.min(minX, node.x); maxX = Math.max(maxX, node.x);
        minY = Math.min(minY, node.y); maxY = Math.max(maxY, node.y);
      }
      if (!Number.isFinite(minX)) { view.x = W / 2; view.y = H / 2; view.k = 1; draw(); return; }
      const pad = 60;
      const k = clampZoom(Math.min((W - pad * 2) / Math.max(maxX - minX, 1), (H - pad * 2) / Math.max(maxY - minY, 1)), MIN_K, 1.5);
      view.k = k;
      view.x = W / 2 - ((minX + maxX) / 2) * k;
      view.y = H / 2 - ((minY + maxY) / 2) * k;
      draw();
    }

    function zoomAround(mx: number, my: number, factor: number) {
      const next = clampZoom(view.k * factor, MIN_K, MAX_K);
      view.x = mx - (mx - view.x) * (next / view.k);
      view.y = my - (my - view.y) * (next / view.k);
      view.k = next;
      draw();
    }
    if (controls) controls.current = { zoomBy: factor => zoomAround(W / 2, H / 2, factor), fit: () => fit() };

    function resize() {
      const rect = host.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const ratio = window.devicePixelRatio || 1;
      W = Math.round(rect.width); H = Math.round(rect.height);
      surface.width = W * ratio; surface.height = H * ratio;
      surface.style.width = `${W}px`; surface.style.height = `${H}px`;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (!fitted) { view.x = W / 2; view.y = H / 2; }
      draw();
    }
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    resize();

    let dragging: { node: CNode | null; startX: number; startY: number; viewX: number; viewY: number; moved: boolean } | null = null;
    const position = (event: PointerEvent) => {
      const rect = canvas.getBoundingClientRect();
      return { x: event.clientX - rect.left, y: event.clientY - rect.top };
    };
    const onPointerDown = (event: PointerEvent) => {
      const { x, y } = position(event);
      canvas.setPointerCapture(event.pointerId);
      dragging = { node: nodeAt(x, y), startX: x, startY: y, viewX: view.x, viewY: view.y, moved: false };
      if (dragging.node) sim.alphaTarget(0.2).restart();
    };
    const onPointerMove = (event: PointerEvent) => {
      const { x, y } = position(event);
      if (!dragging) {
        const over = nodeAt(x, y);
        const id = over?.id ?? null;
        if (id !== hoverRef.current) { hoverRef.current = id; canvas.style.cursor = id ? 'pointer' : 'grab'; draw(); }
        return;
      }
      if (Math.abs(x - dragging.startX) + Math.abs(y - dragging.startY) > 3) dragging.moved = true;
      if (dragging.node) {
        const point = toWorld(x, y);
        dragging.node.fx = point.x; dragging.node.fy = point.y;
      } else {
        view.x = dragging.viewX + (x - dragging.startX);
        view.y = dragging.viewY + (y - dragging.startY);
        draw();
      }
    };
    const onPointerUp = (event: PointerEvent) => {
      const { x, y } = position(event);
      if (dragging && !dragging.moved) {
        const hit = nodeAt(x, y);
        if (hit) onSelect(graph.nodes.find(node => node.id === hit.id)!);
      }
      if (dragging?.node) {
        sim.alphaTarget(0);
        // Keep a dragged node where it was put: an analyst arranging a cluster expects it to stay.
        dragging.node.fx = dragging.node.x; dragging.node.fy = dragging.node.y;
      }
      dragging = null;
      canvas.releasePointerCapture(event.pointerId);
    };
    const onDoubleClick = (event: MouseEvent) => {
      const rect = canvas.getBoundingClientRect();
      const hit = nodeAt(event.clientX - rect.left, event.clientY - rect.top);
      if (hit) onFocus(hit.id);
    };
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const { x, y } = { x: event.clientX - canvas.getBoundingClientRect().left, y: event.clientY - canvas.getBoundingClientRect().top };
      zoomAround(x, y, event.deltaY < 0 ? 1.15 : 1 / 1.15);
    };
    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', onPointerUp);
    canvas.addEventListener('dblclick', onDoubleClick);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    const theme = new MutationObserver(() => { palette.invalidate(); draw(); });
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['class', 'data-theme'] });

    return () => {
      sim.stop();
      observer.disconnect();
      theme.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', onPointerUp);
      canvas.removeEventListener('dblclick', onDoubleClick);
      canvas.removeEventListener('wheel', onWheel);
      if (controls) controls.current = null;
    };
  }, [graph, focus, onSelect, onFocus, controls]);

  return (
    <div ref={containerRef} className="h-[34rem] w-full cursor-grab touch-none">
      <canvas ref={canvasRef} role="img" aria-label={`CTI graph, ${graph.nodes.length} records and ${graph.edges.length} relationships`} />
    </div>
  );
}
