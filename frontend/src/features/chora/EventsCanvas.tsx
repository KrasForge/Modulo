import { useMemo } from 'react';
import { Alert, AlertDescription } from '@/ui';
import { fromPraxis, type PraxisEntry } from '@/vendor/chora';
import { TimelinePicture } from './TimelinePicture';
import { message } from './simulator';

/** The events of a run on a timeline; a position is one event. */
export default function EventsCanvas({ entries, selected, onSelect }: { entries: readonly PraxisEntry[]; selected: number | null; onSelect: (cursor: number) => void }) {
  const read = useMemo(() => {
    try { return { timeline: fromPraxis([...entries]), cursors: entries.map((one) => one.cursor).sort((a, b) => a - b) }; } catch (reason) { return { error: message(reason) }; }
  }, [entries]);
  if (!entries.length) return <p className="p-4 text-sm text-muted-foreground">There is no event yet.</p>;
  if (!read.timeline) return <Alert variant="destructive"><AlertDescription>{read.error}</AlertDescription></Alert>;
  const at = selected === null ? -1 : read.cursors.indexOf(selected);
  return <TimelinePicture label="Progress" timeline={read.timeline} tick={at < 0 ? read.cursors.length - 1 : at} onTick={(tick) => onSelect(read.cursors[tick])} />;
}
