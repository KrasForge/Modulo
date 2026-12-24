import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, Spinner } from '@/ui';
import { fromViewport, type Frame, type Timeline } from '@/vendor/chora';
import { FieldPicture } from './FieldPicture';
import { GraphPicture, type GraphData } from './GraphPicture';
import { TimelinePicture } from './TimelinePicture';
import { message, simulator } from './simulator';

export type ChoraSource =
  | { kind: 'frame'; buffer: ArrayBuffer }
  | { kind: 'graph'; graph: GraphData }
  | { kind: 'timeline'; timeline: Timeline }
  | { kind: 'field'; size: [number, number]; values: Float32Array };

export interface ChoraCanvasProps {
  /** Says what the picture shows, for people who do not see it. */
  label: string;
  source: ChoraSource;
  /** The position on a timeline. Without it the canvas keeps its own. */
  tick?: number;
  onTick?: (tick: number) => void;
  /** Shown when the browser cannot draw, for example a still picture. The table is there in any case. */
  fallback?: ReactNode;
}

function fromFrame(frame: Frame): Exclude<ChoraSource, { kind: 'frame' }> {
  const s = frame.sections;
  if (frame.kind === 'timeline') return { kind: 'timeline', timeline: fromViewport(frame) };
  if (frame.kind === 'field') {
    const [width, height] = s['field.size'];
    return { kind: 'field', size: [width, height], values: s['field.value'] as Float32Array };
  }
  return {
    kind: 'graph',
    graph: {
      positions: s['node.position'] as Float32Array,
      edges: s['edge.nodes'] as Uint32Array | undefined,
      sizes: s['node.size'] as Float32Array | undefined,
      clusters: s['node.cluster'] as Uint32Array | undefined,
    },
  };
}

/** Chora's pictures: graphs with up to a million nodes, timelines that go back and forth, and fields. */
export function ChoraCanvas({ label, source, tick, onTick, fallback }: ChoraCanvasProps) {
  const [frame, setFrame] = useState<Frame>();
  const [error, setError] = useState<string>();
  const buffer = source.kind === 'frame' ? source.buffer : undefined;
  useEffect(() => {
    setFrame(undefined);
    setError(undefined);
    if (!buffer) return;
    let stale = false;
    simulator().then(({ client }) => client.viewport(buffer))
      .then((read) => { if (!stale) setFrame(read); })
      .catch((reason: unknown) => { if (!stale) setError(message(reason)); });
    return () => { stale = true; };
  }, [buffer]);
  const picture = useMemo(() => (source.kind === 'frame' ? frame && fromFrame(frame) : source), [source, frame]);
  if (error) return <div className="space-y-2">{fallback}<Alert variant="destructive"><AlertDescription>This file cannot be shown: {error}</AlertDescription></Alert></div>;
  if (!picture) return <div role="status" className="flex items-center gap-2 p-4 text-sm"><Spinner /> Loading the picture</div>;
  if (picture.kind === 'graph') return <GraphPicture label={label} graph={picture.graph} fallback={fallback} />;
  if (picture.kind === 'field') return <FieldPicture label={label} size={picture.size} values={picture.values} fallback={fallback} />;
  return <TimelinePicture label={label} timeline={picture.timeline} tick={tick} onTick={onTick} fallback={fallback} />;
}
