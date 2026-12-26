import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { Maximize2, Minus, Plus } from 'lucide-react';
import { Button, Combobox, cn, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { GraphView } from '@/vendor/chora';
import { PictureFrame } from './PictureFrame';
import { number } from './number';
import { simulator } from './simulator';
import { useGestures, useStage } from './useStage';

export interface GraphData {
  positions: Float32Array;
  edges?: Uint32Array;
  sizes?: Float32Array;
  clusters?: Uint32Array;
  /** The names of the nodes; without them they are numbered. */
  names?: string[];
}
const ROWS = 100;
const STEP = 60;

export function GraphPicture({ label, graph, fallback, nameOf, groupOf, visible, selected: given, onSelect, onOpen, fill = false }: {
  label: string; graph: GraphData; fallback?: ReactNode;
  nameOf?: (node: number) => string; groupOf?: (cluster: number) => string;
  /** The nodes that filters outside of the picture leave. */
  visible?: Uint32Array;
  /** The selected node, or -1. Without it the picture keeps its own. */
  selected?: number; onSelect?: (node: number) => void; onOpen?: (node: number) => void;
  fill?: boolean;
}) {
  const clusterId = useId();
  const canvas = useRef<HTMLCanvasElement>(null);
  const name = (n: number) => nameOf?.(n) ?? graph.names?.[n] ?? `Node ${n}`;
  const labelOf = useRef(name);
  labelOf.current = nameOf || graph.names ? name : String;
  const { view, error } = useStage(canvas, (element, shaders, theme) => new GraphView(element, shaders, { theme, label: (n) => labelOf.current(n) }));
  const nodes = graph.positions.length / 2;
  const [own, setOwn] = useState(-1);
  const selected = given ?? own;
  // A node chosen here is already in sight; one chosen elsewhere is brought into the middle.
  const chosenHere = useRef(-1);
  const setSelected = (node: number) => { chosenHere.current = node; setOwn(node); onSelect?.(node); };
  const [cluster, setCluster] = useState('all');
  const [near, setNear] = useState<{ hops: number; nodes: Uint32Array }>();
  const [handle, setHandle] = useState<number>();

  useEffect(() => {
    view?.setGraph(graph);
    setOwn(-1);
    setNear(undefined);
    setCluster('all');
  }, [view, graph]);
  // The engine keeps the edges, so that a neighborhood of a large graph is found at once.
  useEffect(() => {
    let id: number | undefined;
    let stale = false;
    setHandle(undefined);
    if (graph.edges?.length) simulator().then(async ({ client }) => {
      const opened = await client.openGraph(graph.edges!, nodes);
      if (stale) void client.closeGraph(opened);
      else { id = opened; setHandle(opened); }
    }).catch(() => undefined); // the picture works without it
    return () => {
      stale = true;
      if (id !== undefined) void simulator().then(({ client }) => client.closeGraph(id!)).catch(() => undefined);
    };
  }, [graph, nodes]);

  const members = useMemo(() => {
    const left = visible && new Set(visible);
    if (near) return left ? near.nodes.filter((n) => left.has(n)) : near.nodes;
    if (cluster === 'all' || !graph.clusters) return visible;
    const found: number[] = [];
    graph.clusters.forEach((c, n) => { if (c === Number(cluster) && (!left || left.has(n))) found.push(n); });
    return Uint32Array.from(found);
  }, [near, cluster, graph, visible]);
  // A picture that is not shown has no size to fit into, so it is fitted when it appears.
  const unfitted = useRef(false);
  const fitting = useRef(members);
  fitting.current = members;
  useEffect(() => {
    view?.setVisible(members);
    unfitted.current = !canvas.current?.clientWidth;
  }, [view, members, graph]);
  useEffect(() => {
    if (!view || !canvas.current || typeof ResizeObserver === 'undefined') return;
    const watcher = new ResizeObserver(() => {
      if (unfitted.current && canvas.current?.clientWidth) { unfitted.current = false; view.fit(fitting.current); }
    });
    watcher.observe(canvas.current);
    return () => watcher.disconnect();
  }, [view]);
  useEffect(() => {
    view?.select(selected);
    if (view && selected >= 0 && selected !== chosenHere.current) view.centre(selected);
    chosenHere.current = selected;
  }, [view, selected, graph]);

  const clusters = useMemo(() => {
    const count = new Map<number, number>();
    graph.clusters?.forEach((c) => count.set(c, (count.get(c) ?? 0) + 1));
    return [...count].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
  }, [graph]);
  const clusterOptions = useMemo(() => [
    { value: 'all', label: 'all' },
    ...clusters.slice(0, 200).map(([c, count]) => ({
      value: String(c),
      label: `${groupOf?.(c) ?? c} (${count} nodes)`,
    })),
  ], [clusters, groupOf]);
  const rows = useMemo(() => {
    const list = Array.from(members ?? { length: nodes }, (n, i) => (typeof n === 'number' ? n : i));
    if (!near && graph.sizes) list.sort((a, b) => graph.sizes![b] - graph.sizes![a] || a - b);
    return list.slice(0, ROWS);
  }, [members, near, nodes, graph]);

  const showNear = async (hops: number) => {
    if (handle === undefined || selected < 0) return;
    const { client } = await simulator();
    const found = await client.near(handle, selected, hops);
    setCluster('all');
    setNear({ hops, nodes: found });
  };
  useGestures(canvas, {
    drag: (dx, dy) => view?.pan(dx, dy),
    zoom: (factor, x, y) => view?.zoom(factor, x, y),
    tap: (x, y) => setSelected(view?.pick(x, y) ?? -1),
    hover: (x, y) => {
      if (!view) return;
      const at = view.pick(x, y);
      if (at !== view.pointed) { view.pointed = at; view.painter.request(); }
    },
  });
  const walk = (dx: number, dy: number, pan: boolean) => {
    if (!view) return;
    if (pan) { view.pan(-dx * STEP, dy * STEP); return; }
    const next = selected < 0 ? rows[0] ?? -1 : view.next(selected, dx, dy);
    if (next < 0) return;
    setSelected(next);
    view.centre(next);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const keys: Record<string, () => void> = {
      ArrowLeft: () => walk(-1, 0, event.shiftKey), ArrowRight: () => walk(1, 0, event.shiftKey), ArrowUp: () => walk(0, 1, event.shiftKey), ArrowDown: () => walk(0, -1, event.shiftKey),
      '+': () => view?.zoom(1.5), '=': () => view?.zoom(1.5), '-': () => view?.zoom(1 / 1.5), 0: () => view?.fit(members),
      Enter: () => void showNear(1), Escape: () => { if (near) setNear(undefined); else setSelected(-1); },
    };
    if (keys[event.key]) { event.preventDefault(); keys[event.key](); }
  };

  const what = near ? `${near.nodes.length} nodes within ${near.hops} ${near.hops === 1 ? 'step' : 'steps'}` : `${(members?.length ?? nodes).toLocaleString('en')} nodes`;
  const chosen = selected < 0 ? 'Nothing selected.' : `Selected: ${name(selected)}${graph.sizes ? `, size ${number(graph.sizes[selected])}` : ''}${graph.clusters ? `, ${groupOf ? groupOf(graph.clusters[selected]) : `cluster ${graph.clusters[selected]}`}` : ''}.`;
  return (
    <PictureFrame
      label={label} error={error} fallback={fallback} fill={fill}
      status={`${what}, ${((graph.edges?.length ?? 0) / 2).toLocaleString('en')} links. ${chosen}`}
      controls={<>
        <Button size="icon" variant="ghost" aria-label="Zoom out" title="Zoom out" onClick={() => view?.zoom(1 / 1.5)}><Minus /></Button>
        <Button size="icon" variant="ghost" aria-label="Zoom in" title="Zoom in" onClick={() => view?.zoom(1.5)}><Plus /></Button>
        <Button size="icon" variant="ghost" aria-label="Show everything" title="Show everything" onClick={() => view?.fit(members)}><Maximize2 /></Button>
        {clusters.length > 1 && (
          <div className="flex items-center gap-2 px-2 text-sm">
            <label htmlFor={clusterId}>{groupOf ? 'Group' : 'Cluster'}</label>
            <Combobox
              id={clusterId}
              className="min-w-36"
              options={clusterOptions}
              value={cluster}
              onValueChange={(next) => { setNear(undefined); setCluster(next); }}
            />
          </div>
        )}
        <Button size="sm" variant="outline" disabled={selected < 0 || handle === undefined} onClick={() => void showNear(1)}>Neighbors</Button>
        <Button size="sm" variant="outline" disabled={selected < 0 || handle === undefined} onClick={() => void showNear(2)}>Two steps</Button>
        {onOpen && <Button size="sm" variant="outline" disabled={selected < 0} onClick={() => onOpen(selected)}>Open</Button>}
        {near && <Button size="sm" variant="outline" onClick={() => setNear(undefined)}>All nodes</Button>}
      </>}
      canvas={<canvas
        ref={canvas} role="application" tabIndex={0} aria-roledescription="graph"
        aria-label={`${label}. Arrow keys go from node to node, with Shift they move the view. Plus and minus zoom, 0 shows everything, Enter shows the neighbors, Escape goes back.`}
        onKeyDown={onKeyDown}
        className={cn('block w-full cursor-grab touch-none focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:cursor-grabbing', fill ? 'min-h-0 flex-1' : 'h-[28rem]')}
      />}
      table={() => (
        <Table>
          <caption className="p-2 text-left text-sm text-muted-foreground">{rows.length < (members?.length ?? nodes) ? `The ${rows.length} largest of ${what}` : what}</caption>
          <TableHeader><TableRow><TableHead scope="col">Node</TableHead>{graph.sizes && <TableHead scope="col">Size</TableHead>}{graph.clusters && <TableHead scope="col">{groupOf ? 'Group' : 'Cluster'}</TableHead>}</TableRow></TableHeader>
          <TableBody>
            {rows.map((n) => (
              <TableRow key={n}>
                <TableCell><Button size="sm" variant="ghost" aria-pressed={n === selected} onClick={() => { setSelected(n); view?.centre(n); }}>{name(n)}</Button></TableCell>
                {graph.sizes && <TableCell>{number(graph.sizes[n])}</TableCell>}
                {graph.clusters && <TableCell>{groupOf?.(graph.clusters[n]) ?? graph.clusters[n]}</TableCell>}
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    />
  );
}
