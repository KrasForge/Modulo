import { fromLaplace, fromPraxis, type LaplaceWrite, type PraxisEntry } from '@/vendor/chora';
import type { ChoraSource } from './ChoraCanvas';

const MOST_BYTES = 256 * 1024 * 1024;
const MAGIC = 'CHORAVP1';

/**
 * A file to look at: a buffer that Chora wrote (chora.viewport-v1), writes in a Laplace recording
 * ({"writes": [{"addr", "len", "answer"}]}, where `answer` is what watch_last_write said), or the events of a
 * Praxis host, one JSON object on each line.
 */
export async function readRecording(file: Blob): Promise<ChoraSource> {
  if (file.size > MOST_BYTES) throw new Error('The file is larger than 256 MB.');
  const buffer = await file.arrayBuffer();
  if (new TextDecoder().decode(buffer.slice(0, 8)) === MAGIC) return { kind: 'frame', buffer };
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buffer).trim();
  let whole: unknown;
  try { whole = JSON.parse(text); } catch { whole = undefined; }
  if (whole && typeof whole === 'object' && Array.isArray((whole as { writes?: unknown }).writes)) return { kind: 'timeline', timeline: fromLaplace((whole as { writes: LaplaceWrite[] }).writes) };
  const lines = Array.isArray(whole) ? whole : text.split(/\r?\n/).filter((line) => line.trim()).map((line, i) => {
    try { return JSON.parse(line.replace(/^data:\s*/, '')) as unknown; } catch { throw new Error(`Line ${i + 1} is not JSON. The file is no Chora buffer, Laplace recording or Praxis log.`); }
  });
  // A log on disk has the events alone; the host's stream puts a cursor beside each.
  return { kind: 'timeline', timeline: fromPraxis(lines.map((entry, i) => ((entry as PraxisEntry | null)?.event ? entry : { cursor: i + 1, event: entry }) as PraxisEntry)) };
}
