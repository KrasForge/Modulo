import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, AlertDescription, Spinner } from '@/ui';
import { fromViewport, type Frame, type Timeline } from '@/vendor/chora';
import { arrowTableToPicture, readArrowIpc } from './arrowIpc';
import { AssemblyPicture } from './AssemblyPicture';
import { BitemporalGraphScrubber } from './BitemporalGraphScrubber';
import type { BitemporalKgData } from './bitemporalKg';
import { FieldPicture } from './FieldPicture';
import { GraphPicture, type GraphData } from './GraphPicture';
import { parseMorpheAssembly, type MorpheScene } from './morpheGltf';
import { TimelinePicture } from './TimelinePicture';
import { message, simulator } from './simulator';

export type ChoraSource =
  | { kind: 'frame'; buffer: ArrayBuffer }
  | { kind: 'arrow'; buffer: ArrayBuffer }
  | { kind: 'assembly'; buffer: ArrayBuffer; format?: 'glb' | 'gltf' | 'step'; name?: string }
  | { kind: 'assembly-scene'; scene: MorpheScene }
  | { kind: 'graph'; graph: GraphData }
  | { kind: 'bitemporal-kg'; data: BitemporalKgData; initialValidAt?: string; initialAsOf?: string }
  | { kind: 'timeline'; timeline: Timeline }
  | { kind: 'field'; size: [number, number]; values: Float32Array };

export interface ChoraCanvasProps {
  /** Says what the picture shows, for people who do not see it. */
  label: string;
  source: ChoraSource;
  /** The position on a timeline. Without it the canvas keeps its own. */
  tick?: number;
  onTick?: (tick: number) => void;
  /** Optional controlled bitemporal scrubbing coordinates for `bitemporal-kg` sources. */
  validAt?: string;
  asOf?: string;
  onBitemporalChange?: (next: { validAt: string; asOf: string }) => void;
  /** Shown when the browser cannot draw, for example a still picture. The table is there in any case. */
  fallback?: ReactNode;
}

type ResolvedPicture =
  | { kind: 'graph'; graph: GraphData }
  | { kind: 'bitemporal-kg'; data: BitemporalKgData; initialValidAt?: string; initialAsOf?: string }
  | { kind: 'timeline'; timeline: Timeline }
  | { kind: 'field'; size: [number, number]; values: Float32Array }
  | { kind: 'assembly-scene'; scene: MorpheScene };

function fromFrame(frame: Frame): ResolvedPicture {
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

/** Chora's pictures: graphs with up to a million nodes, bitemporal KGs, timelines, fields, zero-copy Arrow IPC buffers, and 3D Morphe assemblies. */
export function ChoraCanvas({ label, source, tick, onTick, validAt, asOf, onBitemporalChange, fallback }: ChoraCanvasProps) {
  const [frame, setFrame] = useState<Frame>();
  const [frameError, setFrameError] = useState<string>();
  const buffer = source.kind === 'frame' ? source.buffer : undefined;
  useEffect(() => {
    setFrame(undefined);
    setFrameError(undefined);
    if (!buffer) return;
    let stale = false;
    simulator().then(({ client }) => client.viewport(buffer))
      .then((read) => { if (!stale) setFrame(read); })
      .catch((reason: unknown) => { if (!stale) setFrameError(message(reason)); });
    return () => { stale = true; };
  }, [buffer]);

  const resolved = useMemo<{ picture?: ResolvedPicture; error?: string }>(() => {
    if (source.kind === 'frame') return { picture: frame && fromFrame(frame), error: frameError };
    if (source.kind === 'arrow') {
      try {
        return { picture: arrowTableToPicture(readArrowIpc(source.buffer)) };
      } catch (reason) {
        return { error: message(reason) };
      }
    }
    if (source.kind === 'assembly') {
      try {
        return { picture: { kind: 'assembly-scene', scene: parseMorpheAssembly(source.buffer, source.name ?? label, source.format) } };
      } catch (reason) {
        return { error: message(reason) };
      }
    }
    return { picture: source };
  }, [source, frame, frameError, label]);

  if (resolved.error) return <div className="space-y-2">{fallback}<Alert variant="destructive"><AlertDescription>This file cannot be shown: {resolved.error}</AlertDescription></Alert></div>;
  if (!resolved.picture) return <div role="status" className="flex items-center gap-2 p-4 text-sm"><Spinner /> Loading the picture</div>;
  const { picture } = resolved;
  if (picture.kind === 'graph') return <GraphPicture label={label} graph={picture.graph} fallback={fallback} />;
  if (picture.kind === 'bitemporal-kg') {
    return (
      <BitemporalGraphScrubber
        label={label}
        data={picture.data}
        validAt={validAt}
        asOf={asOf}
        initialValidAt={picture.initialValidAt}
        initialAsOf={picture.initialAsOf}
        onBitemporalChange={onBitemporalChange}
        fallback={fallback}
      />
    );
  }
  if (picture.kind === 'field') return <FieldPicture label={label} size={picture.size} values={picture.values} fallback={fallback} />;
  if (picture.kind === 'assembly-scene') return <AssemblyPicture label={label} scene={picture.scene} fallback={fallback} />;
  return <TimelinePicture label={label} timeline={picture.timeline} tick={tick} onTick={onTick} fallback={fallback} />;
}
