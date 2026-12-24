import { useMemo, useState } from 'react';
import { TimelinePicture } from './TimelinePicture';
import { cashTimeline, type Payment } from './timelines';

/** The payments that the filters leave, day by day. Going to a day selects its first payment, unless one of that day is selected. */
export default function CashCanvas({ payments, unit, selected, onSelect }: { payments: readonly Payment[]; unit: string; selected: string | null; onSelect: (id: string | null) => void }) {
  const cash = useMemo(() => cashTimeline(payments, unit), [payments, unit]);
  const [day, setDay] = useState(0);
  if (!cash) return <p className="p-4 text-sm text-muted-foreground">No payment matches.</p>;
  const of = selected === null ? -1 : cash.dayOf(selected);
  return <TimelinePicture label="Cash flow" timeline={cash.timeline} tick={of < 0 ? Math.min(day, cash.timeline.length - 1) : of}
    onTick={(next) => { setDay(next); if (next !== of) onSelect(cash.at(next) ?? null); }} />;
}
