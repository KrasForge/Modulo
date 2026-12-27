// Interactive force-directed Knowledge Graph for notes and wikilinks.
// Supports live node dragging with physics, pan/zoom/pinch, search spotlighting,
// tag & orphan filtering, neighborhood highlighting, double-click to open, and
// a floating Note Inspector card with clickable backlink/outgoing neighbor hops.
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from 'd3-force';
import {
  ArrowUpRight, EyeOff, Maximize2, Minus, Plus, RotateCcw, Search, Waypoints, X,
} from 'lucide-react';
import {
  Button, Combobox, EmptyState, Input, Separator, Tooltip, TooltipContent, TooltipTrigger, cn,
} from '@/ui';
import type { CoreLink, CoreNote } from '@modulo/core';
import { PinchTracker } from './pinchGesture';
import { createGraphViewInput } from './graphViewModel';
import { createTokenPalette } from './canvasPalette';
import { relativeTime } from './workspaceUtils';

interface GNode extends SimulationNodeDatum {
  id: number;
  title: string;
  anchored: boolean;
  tags: string[];
  degree: number;
}
type GLink = SimulationLinkDatum<GNode>;

interface View {
  x: number;
  y: number;
  k: number;
}

interface GraphLayoutSnapshot {
  positions: Map<number, Pick<GNode, 'x' | 'y' | 'vx' | 'vy'>>;
  view: View | null;
  width: number;
  height: number;
}

const MIN_K = 0.25;
const MAX_K = 4;
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

interface GraphViewProps {
  notes: CoreNote[];
  links: CoreLink[];
  selectedId: number | null;
  onSelectNode: (id: number) => void;
  onOpenNote: (id: number) => void;
}

export function GraphView({ notes, links, selectedId, onSelectNode, onOpenNote }: GraphViewProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const simRef = useRef<Simulation<GNode, GLink> | null>(null);
  const selIdRef = useRef<number | null>(selectedId);
  const hoverRef = useRef<number | null>(null);
  const searchRef = useRef('');
  const onSelectRef = useRef(onSelectNode);
  const onOpenRef = useRef(onOpenNote);

  const [graphSel, setGraphSel] = useState<number | null>(selectedId);
  const [search, setSearch] = useState('');
  const [tagFilter, setTagFilter] = useState('all');
  const [hideOrphans, setHideOrphans] = useState(false);

  const allTags = useMemo(() => {
    const counts = new Map<string, number>();
    for (const note of notes) {
      for (const tag of note.tags ?? []) counts.set(tag.name, (counts.get(tag.name) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [notes]);

  const nextGraphInput = createGraphViewInput(notes, links, { tag: tagFilter, hideOrphans });
  const graphInputRef = useRef(nextGraphInput);
  if (graphInputRef.current.key !== nextGraphInput.key) graphInputRef.current = nextGraphInput;
  const graphInput = graphInputRef.current;

  const layoutRef = useRef<GraphLayoutSnapshot>({ positions: new Map(), view: null, width: 0, height: 0 });
  const zoomByRef = useRef<(factor: number) => void>(() => {});
  const fitRef = useRef<() => void>(() => {});
  const reheatRef = useRef<() => void>(() => {});
  const focusNodeRef = useRef<(id: number) => void>(() => {});
  const redrawRef = useRef<() => void>(() => {});

  useEffect(() => { selIdRef.current = graphSel; redrawRef.current(); }, [graphSel]);
  useEffect(() => { onSelectRef.current = onSelectNode; }, [onSelectNode]);
  useEffect(() => { onOpenRef.current = onOpenNote; }, [onOpenNote]);
  useEffect(() => { searchRef.current = search.trim().toLowerCase(); redrawRef.current(); }, [search]);

  useEffect(() => {
    const container = containerRef.current;
    const canvas = canvasRef.current;
    if (!container || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const palette = createTokenPalette();
    const previousLayout = layoutRef.current;
    let W = previousLayout.width;
    let H = previousLayout.height;
    const view: View = previousLayout.view ? { ...previousLayout.view } : { x: 0, y: 0, k: 1 };
    let initialised = previousLayout.view != null;
    let userAdjustedView = initialised;

    const nodeData: GNode[] = graphInput.nodes.map((node) => ({
      ...node,
      ...previousLayout.positions.get(node.id),
    }));
    const idSet = new Set(nodeData.map((n) => n.id));
    const linkData: GLink[] = graphInput.links.map((link) => ({ ...link }));
    if (hoverRef.current != null && !idSet.has(hoverRef.current)) hoverRef.current = null;

    // Adjacency for hover & selection neighborhood highlighting.
    const adj = new Map<number, Set<number>>();
    const addAdj = (a: number, b: number) => {
      let set = adj.get(a);
      if (!set) {
        set = new Set();
        adj.set(a, set);
      }
      set.add(b);
    };
    linkData.forEach((l) => {
      addAdj(l.source as number, l.target as number);
      addAdj(l.target as number, l.source as number);
    });

    if (simRef.current) simRef.current.stop();
    const sim = forceSimulation<GNode>(nodeData)
      .force('link', forceLink<GNode, GLink>(linkData).id((d) => d.id).distance(130))
      .force('charge', forceManyBody().strength(-340))
      .force('center', forceCenter(0, 0))
      .force('collision', forceCollide<GNode>().radius((d) => 28 + Math.min(d.degree * 2, 16)));
    simRef.current = sim;

    const toWorld = (mx: number, my: number) => ({ x: (mx - view.x) / view.k, y: (my - view.y) / view.k });
    const radiusOf = (nd: GNode, active: boolean) => {
      const base = 5.5 + Math.min(Math.sqrt(nd.degree) * 2.2, 8);
      return active ? base + 2 : base;
    };

    function nodeAt(mx: number, my: number): GNode | null {
      const w = toWorld(mx, my);
      let best: GNode | null = null;
      let bestD = Infinity;
      for (const nd of nodeData) {
        if (nd.x == null || nd.y == null) continue;
        const rHit = Math.max(radiusOf(nd, false) + 5, 14 / view.k);
        const d = Math.hypot(nd.x - w.x, nd.y - w.y);
        if (d < rHit && d < bestD) {
          bestD = d;
          best = nd;
        }
      }
      return best;
    }

    function draw() {
      if (!ctx || !W || !H) return;
      const selId = selIdRef.current;
      const hoverId = hoverRef.current;
      const needle = searchRef.current;
      const focusId = hoverId ?? selId;
      const neighbours = focusId != null ? adj.get(focusId) : null;

      ctx.clearRect(0, 0, W, H);

      // Subtle dot grid fixed to world space.
      const step = 44 * view.k;
      if (step >= 10) {
        ctx.fillStyle = palette.color('--border-strong', 0.35);
        const ox = ((view.x % step) + step) % step;
        const oy = ((view.y % step) + step) % step;
        const dot = Math.min(1.4, 0.7 * view.k + 0.3);
        for (let x = ox; x < W; x += step) {
          for (let y = oy; y < H; y += step) {
            ctx.beginPath();
            ctx.arc(x, y, dot, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }

      ctx.save();
      ctx.translate(view.x, view.y);
      ctx.scale(view.k, view.k);

      // Links
      linkData.forEach((lk) => {
        const s = lk.source as GNode;
        const t = lk.target as GNode;
        if (s.x == null || t.x == null) return;
        const connectedToFocus = focusId != null && (s.id === focusId || t.id === focusId);
        const active = focusId == null || connectedToFocus;
        ctx.beginPath();
        ctx.strokeStyle = connectedToFocus
          ? palette.color('--primary', 0.72)
          : palette.color('--border-strong', active ? 0.65 : 0.14);
        ctx.lineWidth = (connectedToFocus ? 2 : 1.25) / view.k;
        ctx.moveTo(s.x, s.y ?? 0);
        ctx.lineTo(t.x, t.y ?? 0);
        ctx.stroke();
      });

      // Nodes
      nodeData.forEach((nd) => {
        if (nd.x == null || nd.y == null) return;
        const sel = nd.id === selId;
        const hov = nd.id === hoverId;
        const matchesSearch = !needle || nd.title.toLowerCase().includes(needle) || nd.tags.some((t) => t.toLowerCase().includes(needle));
        const inNeighborhood = focusId == null || nd.id === focusId || Boolean(neighbours?.has(nd.id));
        const dim = !matchesSearch || (focusId != null && !inNeighborhood);
        const r = radiusOf(nd, sel || hov);

        ctx.globalAlpha = dim ? 0.22 : 1;
        if (sel || hov || (needle && matchesSearch)) {
          ctx.beginPath();
          ctx.arc(nd.x, nd.y, r + 6, 0, Math.PI * 2);
          ctx.fillStyle = palette.color('--primary', hov ? 0.22 : 0.14);
          ctx.fill();
        }

        ctx.beginPath();
        ctx.arc(nd.x, nd.y, r, 0, Math.PI * 2);
        ctx.fillStyle = sel
          ? palette.color('--primary-hover')
          : nd.anchored
            ? palette.color('--success')
            : palette.color('--primary');
        ctx.fill();

        // Crisp label (always show when zoomed in, hovered, selected, matching search, or hub)
        if (view.k >= 0.55 || sel || hov || (needle && matchesSearch) || nd.degree >= 3) {
          ctx.font = `${sel || hov ? 600 : 400} 11px ${palette.fontFamily()}`;
          ctx.fillStyle = sel || hov || (needle && matchesSearch)
            ? palette.color('--foreground')
            : palette.color('--muted-foreground');
          ctx.textAlign = 'center';
          const lbl = nd.title.length > 22 ? `${nd.title.slice(0, 20)}…` : nd.title;
          ctx.fillText(lbl, nd.x, nd.y + r + 14);
        }
        ctx.globalAlpha = 1;
      });

      ctx.restore();
    }
    redrawRef.current = draw;

    function fitView() {
      if (!W || !H) return;
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const nd of nodeData) {
        if (nd.x == null || nd.y == null) continue;
        minX = Math.min(minX, nd.x);
        minY = Math.min(minY, nd.y);
        maxX = Math.max(maxX, nd.x);
        maxY = Math.max(maxY, nd.y);
      }
      if (!Number.isFinite(minX)) {
        view.x = W / 2;
        view.y = H / 2;
        view.k = 1;
        draw();
        return;
      }
      const pad = 80;
      const bw = Math.max(maxX - minX, 1);
      const bh = Math.max(maxY - minY, 1);
      const k = clamp(Math.min((W - pad * 2) / bw, (H - pad * 2) / bh), MIN_K, 1.5);
      const cx = (minX + maxX) / 2;
      const cy = (minY + maxY) / 2;
      view.k = k;
      view.x = W / 2 - cx * k;
      view.y = H / 2 - cy * k;
      draw();
    }

    function zoomAround(mx: number, my: number, factor: number) {
      const k2 = clamp(view.k * factor, MIN_K, MAX_K);
      view.x = mx - (mx - view.x) * (k2 / view.k);
      view.y = my - (my - view.y) * (k2 / view.k);
      view.k = k2;
      draw();
    }

    zoomByRef.current = (factor: number) => {
      userAdjustedView = true;
      zoomAround(W / 2, H / 2, factor);
    };
    fitRef.current = () => {
      userAdjustedView = true;
      fitView();
    };
    reheatRef.current = () => {
      sim.alpha(0.9).restart();
    };
    focusNodeRef.current = (id: number) => {
      const target = nodeData.find((n) => n.id === id);
      if (!target || target.x == null || target.y == null || !W || !H) return;
      userAdjustedView = true;
      const nextK = Math.max(view.k, 1.15);
      view.k = nextK;
      view.x = W / 2 - target.x * nextK;
      view.y = H / 2 - target.y * nextK;
      selIdRef.current = id;
      setGraphSel(id);
      onSelectRef.current(id);
      draw();
    };

    function resize() {
      if (!container || !canvas || !ctx) return;
      const rect = container.getBoundingClientRect();
      if (!rect.width || !rect.height) return;
      const nextW = Math.max(1, Math.round(rect.width));
      const nextH = Math.max(1, Math.round(rect.height));
      if (initialised) {
        view.x += (nextW - W) / 2;
        view.y += (nextH - H) / 2;
      }
      W = nextW;
      H = nextH;
      const dpr = window.devicePixelRatio || 1;
      const backingWidth = Math.max(1, Math.round(W * dpr));
      const backingHeight = Math.max(1, Math.round(H * dpr));
      if (canvas.width !== backingWidth) canvas.width = backingWidth;
      if (canvas.height !== backingHeight) canvas.height = backingHeight;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (!initialised) {
        initialised = true;
        view.x = W / 2;
        view.y = H / 2;
        view.k = 1;
        sim.alpha(1).restart();
      }
      draw();
    }

    sim.on('tick', draw);

    const ro = new ResizeObserver(resize);
    ro.observe(container);
    resize();

    const mo = new MutationObserver(() => {
      palette.invalidate();
      draw();
    });
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });

    // ── Interaction: hover / drag-pan / drag-node / double-click / wheel-zoom ─
    let mode: 'none' | 'pan' | 'drag' | 'pinch' = 'none';
    const pinch = new PinchTracker();
    let dragNode: GNode | null = null;
    let last = { x: 0, y: 0 };
    let moved = 0;
    let lastClickId: number | null = null;
    let lastClickAt = 0;

    const localPos = (e: PointerEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };

    const onPointerDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const p = localPos(e);
      pinch.down(e.pointerId, p.x, p.y);
      if (pinch.count === 2) {
        if (dragNode) { dragNode.fx = null; dragNode.fy = null; sim.alphaTarget(0); dragNode = null; }
        mode = 'pinch';
        return;
      }
      if (pinch.count > 2) return;
      last = p;
      moved = 0;
      const hit = nodeAt(p.x, p.y);
      if (hit) {
        mode = 'drag';
        dragNode = hit;
        const w = toWorld(p.x, p.y);
        hit.fx = w.x;
        hit.fy = w.y;
        sim.alphaTarget(0.3).restart();
      } else {
        mode = 'pan';
      }
      canvas.style.cursor = 'grabbing';
    };

    const onPointerMove = (e: PointerEvent) => {
      const p = localPos(e);
      const step = pinch.move(e.pointerId, p.x, p.y);
      if (mode === 'pinch') {
        if (step) {
          userAdjustedView = true;
          view.x += step.dx;
          view.y += step.dy;
          zoomAround(step.cx, step.cy, step.factor);
        }
        return;
      }
      if (mode === 'drag' && dragNode) {
        userAdjustedView = true;
        const w = toWorld(p.x, p.y);
        dragNode.fx = w.x;
        dragNode.fy = w.y;
        moved += Math.abs(p.x - last.x) + Math.abs(p.y - last.y);
        last = p;
        draw();
      } else if (mode === 'pan') {
        userAdjustedView = true;
        view.x += p.x - last.x;
        view.y += p.y - last.y;
        moved += Math.abs(p.x - last.x) + Math.abs(p.y - last.y);
        last = p;
        draw();
      } else {
        const hit = nodeAt(p.x, p.y);
        const id = hit ? hit.id : null;
        if (id !== hoverRef.current) {
          hoverRef.current = id;
          canvas.style.cursor = id ? 'pointer' : 'grab';
          draw();
        }
      }
    };

    const endPointer = (e: PointerEvent) => {
      pinch.up(e.pointerId);
      if (mode === 'pinch') {
        if (pinch.count === 0) mode = 'none';
        return;
      }
      const wasClick = moved < 5;
      if (mode === 'drag' && dragNode) {
        dragNode.fx = null;
        dragNode.fy = null;
        sim.alphaTarget(0);
        if (wasClick) {
          const now = Date.now();
          const clickedId = dragNode.id;
          selIdRef.current = clickedId;
          onSelectRef.current(clickedId);
          setGraphSel(clickedId);
          if (lastClickId === clickedId && now - lastClickAt < 340) {
            onOpenRef.current(clickedId);
            lastClickId = null;
          } else {
            lastClickId = clickedId;
            lastClickAt = now;
          }
        }
      } else if (mode === 'pan' && wasClick) {
        selIdRef.current = null;
        setGraphSel(null);
      }
      mode = 'none';
      dragNode = null;
      canvas.style.cursor = hoverRef.current ? 'pointer' : 'grab';
      draw();
    };

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      userAdjustedView = true;
      const r = canvas.getBoundingClientRect();
      const factor = Math.exp(-e.deltaY * 0.0015);
      zoomAround(e.clientX - r.left, e.clientY - r.top, factor);
    };

    canvas.addEventListener('pointerdown', onPointerDown);
    canvas.addEventListener('pointermove', onPointerMove);
    canvas.addEventListener('pointerup', endPointer);
    canvas.addEventListener('pointercancel', endPointer);
    canvas.addEventListener('wheel', onWheel, { passive: false });

    const settle = setTimeout(() => {
      if (!userAdjustedView) fitView();
      sim.alphaTarget(0);
    }, 1800);

    return () => {
      clearTimeout(settle);
      ro.disconnect();
      mo.disconnect();
      canvas.removeEventListener('pointerdown', onPointerDown);
      canvas.removeEventListener('pointermove', onPointerMove);
      canvas.removeEventListener('pointerup', endPointer);
      canvas.removeEventListener('pointercancel', endPointer);
      canvas.removeEventListener('wheel', onWheel);
      zoomByRef.current = () => {};
      fitRef.current = () => {};
      reheatRef.current = () => {};
      focusNodeRef.current = () => {};
      redrawRef.current = () => {};
      layoutRef.current = {
        positions: new Map(nodeData.map((node) => [node.id, {
          x: node.x,
          y: node.y,
          vx: node.vx,
          vy: node.vy,
        }])),
        view: initialised ? { ...view } : null,
        width: W,
        height: H,
      };
      sim.stop();
      if (simRef.current === sim) simRef.current = null;
    };
  }, [graphInput]);

  const selNote = useMemo(
    () => (graphSel != null ? notes.find((n) => n.id === graphSel) ?? null : null),
    [notes, graphSel],
  );

  const selConnections = useMemo(() => {
    if (!selNote) return { backlinks: [] as CoreNote[], outgoing: [] as CoreNote[] };
    const byId = new Map(notes.map((n) => [n.id, n]));
    const backlinks: CoreNote[] = [];
    const outgoing: CoreNote[] = [];
    for (const l of links) {
      if (l.targetNoteId === selNote.id) {
        const src = byId.get(l.sourceNoteId);
        if (src) backlinks.push(src);
      }
      if (l.sourceNoteId === selNote.id) {
        const dst = byId.get(l.targetNoteId);
        if (dst) outgoing.push(dst);
      }
    }
    return { backlinks, outgoing };
  }, [selNote, notes, links]);

  const jumpToSearchMatch = () => {
    const q = search.trim().toLowerCase();
    if (!q) return;
    const match = graphInput.nodes.find((n) => n.title.toLowerCase().includes(q));
    if (match) focusNodeRef.current(match.id);
  };

  return (
    <div ref={containerRef} className="relative flex h-full w-full flex-1 animate-fade-in overflow-hidden bg-background">
      <canvas
        ref={canvasRef}
        className="block h-full w-full cursor-grab touch-none"
        role="img"
        aria-label="Knowledge graph of notes and their links"
      />

      {/* Floating top-left controls bar */}
      {notes.length > 0 && (
        <div className="pointer-events-none absolute inset-x-4 top-4 flex flex-wrap items-center gap-2">
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5 rounded-xl border border-border/80 bg-background/90 p-1.5 shadow-sm backdrop-blur-md">
            <div className="relative w-44 sm:w-52">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
              <Input
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter') jumpToSearchMatch();
                  if (event.key === 'Escape') setSearch('');
                }}
                placeholder="Find note in graph…"
                aria-label="Find note in graph"
                className="h-7 rounded-lg border-transparent bg-surface/70 pl-8 pr-6 text-xs shadow-none focus-visible:border-border-strong focus-visible:bg-background"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Clear graph search"
                  className="absolute right-1.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>

            {allTags.length > 0 && (
              <Combobox
                value={tagFilter}
                onValueChange={setTagFilter}
                aria-label="Filter graph by tag"
                placeholder="Tag"
                searchPlaceholder="Filter tag…"
                className="h-7 w-32 text-xs"
                options={[
                  { value: 'all', label: 'All tags' },
                  ...allTags.map(([name, count]) => ({ value: name, label: `#${name} (${count})` })),
                ]}
              />
            )}

            <button
              type="button"
              aria-pressed={hideOrphans}
              onClick={() => setHideOrphans((value) => !value)}
              className={cn(
                'inline-flex h-7 items-center gap-1.5 rounded-lg px-2 text-xs font-medium transition-colors',
                hideOrphans
                  ? 'bg-primary/15 text-primary'
                  : 'text-muted-foreground hover:bg-surface-2 hover:text-foreground',
              )}
              title="Hide unlinked notes"
            >
              <EyeOff className="size-3.5" aria-hidden="true" />
              Hide orphans
            </button>
          </div>

          <div className="pointer-events-auto ml-auto hidden items-center gap-1.5 rounded-xl border border-border/75 bg-background/85 px-3 py-1.5 text-xxs tabular-nums text-muted-foreground backdrop-blur-md sm:inline-flex">
            <Waypoints className="size-3.5 text-primary" aria-hidden="true" />
            <span>{graphInput.nodes.length} notes · {graphInput.links.length} links</span>
            <span className="text-muted-foreground/60">· drag nodes, double-click to open</span>
          </div>
        </div>
      )}

      {notes.length === 0 && (
        <div className="absolute inset-0 flex items-center justify-center">
          <EmptyState
            title="Nothing to graph yet"
            description="Create a few notes and link them with [[wikilinks]] to see your interactive knowledge graph."
          />
        </div>
      )}

      {/* Zoom / fit / re-layout controls */}
      {notes.length > 0 && (
        <div className="absolute bottom-5 right-5 flex flex-col overflow-hidden rounded-xl border border-border/80 bg-background/90 shadow-sm backdrop-blur-md">
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8 rounded-none" onClick={() => zoomByRef.current(1.3)} aria-label="Zoom in">
                <Plus className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">Zoom in</TooltipContent>
          </Tooltip>
          <Separator />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8 rounded-none" onClick={() => zoomByRef.current(1 / 1.3)} aria-label="Zoom out">
                <Minus className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">Zoom out</TooltipContent>
          </Tooltip>
          <Separator />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8 rounded-none" onClick={() => fitRef.current()} aria-label="Fit graph to view">
                <Maximize2 className="size-4" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">Fit to view</TooltipContent>
          </Tooltip>
          <Separator />
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="icon" className="size-8 rounded-none" onClick={() => reheatRef.current()} aria-label="Re-layout graph">
                <RotateCcw className="size-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="left">Re-layout physics</TooltipContent>
          </Tooltip>
        </div>
      )}

      {/* Floating selected note inspector */}
      {selNote && (
        <div className="absolute bottom-5 left-5 flex w-72 max-w-[calc(100%-5rem)] animate-fade-up flex-col gap-2.5 rounded-xl border border-border/85 bg-card/95 p-3.5 shadow-lg backdrop-blur-md">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h3 className="truncate text-sm font-semibold text-foreground">{selNote.title || 'Untitled Note'}</h3>
              <p className="text-xxs text-muted-foreground">
                {relativeTime(selNote.updatedAt)} · {selConnections.backlinks.length} in · {selConnections.outgoing.length} out
              </p>
            </div>
            <Button size="icon-sm" variant="ghost" className="h-6 w-6 shrink-0" onClick={() => setGraphSel(null)} aria-label="Close note preview">
              <X className="size-3.5" />
            </Button>
          </div>

          {(selNote.tags?.length ?? 0) > 0 && (
            <div className="flex flex-wrap gap-1">
              {selNote.tags!.slice(0, 4).map((tag) => (
                <span key={tag.name} className="rounded-full bg-surface-2 px-2 py-px text-xxs text-muted-foreground">
                  #{tag.name}
                </span>
              ))}
            </div>
          )}

          {(selConnections.outgoing.length > 0 || selConnections.backlinks.length > 0) && (
            <div className="flex flex-wrap gap-1 border-t border-border/60 pt-2">
              {[...selConnections.outgoing, ...selConnections.backlinks]
                .filter((note, idx, arr) => arr.findIndex((x) => x.id === note.id) === idx)
                .slice(0, 6)
                .map((neighbor) => (
                  <button
                    key={neighbor.id}
                    type="button"
                    onClick={() => focusNodeRef.current(neighbor.id)}
                    className="max-w-full truncate rounded-md bg-surface-2/80 px-2 py-0.5 text-xxs text-foreground/90 transition-colors hover:bg-primary/15 hover:text-primary"
                  >
                    {neighbor.title || 'Untitled'}
                  </button>
                ))}
            </div>
          )}

          <div className="flex items-center gap-2 pt-0.5">
            <Button
              size="sm"
              variant="primary"
              className="h-7 flex-1 gap-1 rounded-lg text-xs"
              onClick={() => {
                onSelectNode(selNote.id);
                onOpenNote(selNote.id);
              }}
            >
              Open note
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
