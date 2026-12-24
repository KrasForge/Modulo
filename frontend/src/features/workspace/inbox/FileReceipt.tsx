import { useState } from 'react';
import { Button, Input } from '@/ui';
import { useFinance } from '../useFinance';
import { amountsIn, paymentsFor } from './receiptMatch';

/** Files the note with a receipt under the payment it belongs to. */
export function FileReceipt({ noteId, text, onFiled }: { noteId: number; text: string; onFiled: (payment: string, undo: () => void) => void }) {
  const finance = useFinance();
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  if (finance.status === 'loading') return <p role="status" className="px-4 pb-3 text-sm">Loading payments…</p>;
  if (finance.status === 'locked') return <p className="px-4 pb-3 text-sm">Your finances are locked. Unlock them in Life, then add the receipt here.</p>;
  const amounts = amountsIn(text);
  const found = paymentsFor(finance.data.transactions, text, query);
  return (
    <div className="flex flex-col gap-2 px-4 pb-3" role="group" aria-label="Payments without a receipt">
      <Input value={query} onChange={(event) => setQuery(event.target.value)} aria-label="Search payments" placeholder="Search by name or date" />
      {found.length === 0 && <p className="text-sm text-muted-foreground">No payment without a receipt fits.</p>}
      {found.map((tx) => (
        <Button key={tx.id} variant="outline" className="h-auto justify-between gap-3 whitespace-normal text-left" onClick={() => {
          const link = (there: boolean) => finance.persist((current) => ({ ...current, transactions: current.transactions.map((one) => (one.id === tx.id
            ? { ...one, receiptNoteIds: [...(one.receiptNoteIds ?? []).filter((id) => id !== noteId), ...(there ? [noteId] : [])] } : one)) }));
          if (link(true)) onFiled(tx.counterparty || tx.purpose || 'the payment', () => link(false));
          else setError('Your finances are not available yet. Nothing was changed.');
        }}>
          <span>{tx.date} · {tx.counterparty || tx.purpose}</span>
          <span className="tabular-nums">{(-tx.amount).toFixed(2)}{amounts.has(Math.round(-tx.amount * 100) / 100) ? ' · same amount' : ''}</span>
        </Button>
      ))}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </div>
  );
}
