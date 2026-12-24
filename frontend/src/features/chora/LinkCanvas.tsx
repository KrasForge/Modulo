import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, AlertDescription, Spinner } from '@/ui';
import { GraphPicture, type GraphData } from './GraphPicture';
import { steady, type LinkGraph } from './linkGraph';
import { message, simulator } from './simulator';

/** Rounds of the layout. Large graphs get fewer: their shape is there early, and the rest would take minutes. */
const rounds = (nodes: number) => (nodes > 50_000 ? 60 : nodes > 10_000 ? 120 : 300);

/** Without links there is nothing to arrange: an even disc, in the order of the list. */
function disc(nodes: number): Float32Array {
  const positions = new Float32Array(2 * nodes);
  for (let i = 0; i < nodes; i += 1) positions.set([Math.cos(i * 2.399963) * Math.sqrt(i), Math.sin(i * 2.399963) * Math.sqrt(i)], 2 * i);
  return positions;
}

interface Laid { graph: LinkGraph; data: GraphData }

/** A graph of records. The caller names the selected one and those that its filters leave. */
export default function LinkCanvas({ label, graph: given, selected, onSelect, onOpen, shown, fill, empty = 'There is nothing to show yet.' }: {
  label: string; graph: LinkGraph; selected?: string | null; onSelect?: (id: string | null) => void; onOpen?: (id: string) => void;
  /** The records that the filters leave; without it, all. */
  shown?: readonly string[]; fill?: boolean; empty?: string;
}) {
  const before = useRef<LinkGraph>();
  const graph = useMemo(() => (before.current = steady(before.current, given)), [given]);
  const [laid, setLaid] = useState<Laid>();
  const [error, setError] = useState<string>();
  const latest = useRef(graph);
  latest.current = graph;
  const { edges } = graph;
  useEffect(() => {
    let stale = false;
    const arrange = async () => {
      const { ids, sizes, clusters } = latest.current;
      if (!edges.length) return { positions: disc(ids.length), edges, sizes, clusters };
      const { client } = await simulator();
      const opened = await client.openGraph(edges, ids.length);
      try {
        const { positions } = await client.layout(opened, ids.length, rounds(ids.length));
        return { positions, edges, sizes, clusters: clusters ?? (await client.clusters(opened, ids.length)).of };
      } finally { void client.closeGraph(opened); }
    };
    setError(undefined);
    arrange().then((data) => { if (!stale) setLaid({ graph: latest.current, data }); }, (reason: unknown) => { if (!stale) setError(message(reason)); });
    return () => { stale = true; };
  }, [edges]);

  // While a changed graph is arranged, the picture stays as it was, with the names that belong to it.
  const drawn = laid && (laid.graph.edges === edges ? graph : laid.graph);
  const visible = useMemo(() => (shown && drawn ? Uint32Array.from(shown.flatMap((id) => drawn.index.get(id) ?? [])) : undefined), [shown, drawn]);
  if (error) return <Alert variant="destructive" className="m-3"><AlertDescription>The canvas could not be made: {error}. The list has the same content.</AlertDescription></Alert>;
  if (!graph.ids.length) return <p className="p-4 text-sm text-muted-foreground">{empty}</p>;
  if (!laid || !drawn) return <div role="status" className="flex items-center gap-2 p-4 text-sm"><Spinner /> Arranging {graph.ids.length.toLocaleString('en')} nodes</div>;
  return <GraphPicture
    label={label} graph={laid.data} fill={fill} nameOf={(n) => drawn.names[n]} groupOf={drawn.groups && ((c) => drawn.groups![c])} visible={visible}
    selected={selected === undefined ? undefined : selected === null ? -1 : drawn.index.get(selected) ?? -1}
    onSelect={onSelect && ((n) => onSelect(n < 0 ? null : drawn.ids[n]))} onOpen={onOpen && ((n) => onOpen(drawn.ids[n]))}
  />;
}
