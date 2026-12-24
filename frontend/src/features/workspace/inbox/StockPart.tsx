import { useState } from 'react';
import { Button, Input } from '@/ui';
import { Field } from '../viewkit';
import { useElectronicsStore } from '../useElectronicsStore';
import { findPart, readPartCode, stockPart, unstockPart } from './partCode';

/** Counts a bag of parts into the stock of Components & Procurement. */
export function StockPart({ code, onStocked }: { code: string; onStocked: (what: string, undo: () => void) => void }) {
  const [parts, persist, ready] = useElectronicsStore();
  const read = readPartCode(code);
  const [quantity, setQuantity] = useState(String(read.quantity ?? 1));
  const [error, setError] = useState('');
  const known = findPart(parts, code);
  const count = Number(quantity);
  return (
    <form className="flex flex-wrap items-end gap-2 px-4 pb-3" onSubmit={(event) => {
      event.preventDefault();
      if (persist((current) => stockPart(current, code, count))) onStocked(`${count} × ${read.mpn} in stock`, () => persist((current) => unstockPart(current, code, count, !known)));
      else setError('The parts list is not available yet. Nothing was changed.');
    }}>
      <p className="basis-full text-sm">{known ? `${known.name}: ${known.quantity} in stock${known.location ? `, ${known.location}` : ''}.` : `${read.mpn} is new and will be added to your parts.`}</p>
      <Field label="Quantity"><Input type="number" min={1} max={9999999} step={1} value={quantity} onChange={(event) => setQuantity(event.target.value)} className="w-28" /></Field>
      <Button type="submit" disabled={!ready || !Number.isInteger(count) || count < 1}>Add</Button>
      {error && <p role="alert" className="basis-full text-sm text-destructive">{error}</p>}
    </form>
  );
}
