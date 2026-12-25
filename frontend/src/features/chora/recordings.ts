import { fromLaplace, fromPraxis, type LaplaceWrite, type PraxisEntry } from '@/vendor/chora';
import { isArrowIpc } from './arrowIpc';
import type { ChoraSource } from './ChoraCanvas';
import { isGlbBuffer, isStepText } from './morpheGltf';

const MOST_BYTES = 256 * 1024 * 1024;
const MAGIC = 'CHORAVP1';

/**
 * A file to look at: a Chora viewport buffer (chora.viewport-v1), a zero-copy Apache Arrow IPC
 * buffer (.arrow / .arrows / .feather), a 3D Morphe assembly (.glb / .gltf / .step), a Laplace
 * recording, or Praxis NDJSON events.
 */
export async function readRecording(file: Blob): Promise<ChoraSource> {
  if (file.size > MOST_BYTES) throw new Error('The file is larger than 256 MB.');
  const buffer = await file.arrayBuffer();
  const name = 'name' in file && typeof (file as File).name === 'string' ? (file as File).name : undefined;
  if (new TextDecoder().decode(buffer.slice(0, 8)) === MAGIC) return { kind: 'frame', buffer };
  if (isArrowIpc(buffer)) return { kind: 'arrow', buffer };
  if (isGlbBuffer(buffer)) return { kind: 'assembly', buffer, format: 'glb', name };
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer).trim();
  if (isStepText(text)) return { kind: 'assembly', buffer, format: 'step', name };
  let whole: unknown;
  try { whole = JSON.parse(text); } catch { whole = undefined; }
  if (whole && typeof whole === 'object' && !Array.isArray(whole) && 'asset' in whole && 'meshes' in whole) {
    return { kind: 'assembly', buffer, format: 'gltf', name };
  }
  if (whole && typeof whole === 'object' && Array.isArray((whole as { writes?: unknown }).writes)) return { kind: 'timeline', timeline: fromLaplace((whole as { writes: LaplaceWrite[] }).writes) };
  const lines = Array.isArray(whole) ? whole : text.split(/\r?\n/).filter((line) => line.trim()).map((line, i) => {
    try { return JSON.parse(line.replace(/^data:\s*/, '')) as unknown; } catch { throw new Error(`Line ${i + 1} is not JSON. The file is no Chora buffer, Arrow IPC file, Morphe assembly, Laplace recording or Praxis log.`); }
  });
  // A log on disk has the events alone; the host's stream puts a cursor beside each.
  return { kind: 'timeline', timeline: fromPraxis(lines.map((entry, i) => ((entry as PraxisEntry | null)?.event ? entry : { cursor: i + 1, event: entry }) as PraxisEntry)) };
}
