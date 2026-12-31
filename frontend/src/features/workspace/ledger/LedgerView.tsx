import { useEffect, useState } from 'react';
import { Button, EmptyState } from '@/ui';
import { NotebookText } from 'lucide-react';
import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { WorkspaceViewProps } from '../plugins/types';
import { money, type Ledger } from './ledger';

type State = { ledger: Ledger } | { problem: 'none' | 'down' } | null;
const th = 'py-2 pr-4 text-left font-medium', td = 'py-2 pr-4', number = 'py-2 pl-4 text-right tabular-nums';

/** The owner's bank statement in Metron, added up there. Nothing of it is kept in Modulo or on this device. */
export function LedgerView({ embedded = false }: Partial<WorkspaceViewProps> & { embedded?: boolean } = {}) {
  const [state, setState] = useState<State>(null);
  const [round, setRound] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    setState(null);
    authenticatedRequest('/api/ledger', { signal: controller.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) return setState({ problem: response.status === 404 ? 'none' : 'down' });
        const ledger = await response.json() as Ledger;
        const complete = [ledger?.months, ledger?.counterparties, ledger?.recent].every(Array.isArray);
        setState(complete ? { ledger } : { problem: 'down' });
      })
      .catch(() => { if (!controller.signal.aborted) setState({ problem: 'down' }); });
    return () => controller.abort();
  }, [round]);
  if (!state) return <p role="status" className="p-6 text-sm text-muted-foreground">Loading the ledger…</p>;
  if ('problem' in state) {
    return state.problem === 'none'
      ? <EmptyState icon={<NotebookText className="size-5" />} title="No ledger for this account" description="An operator can connect the Metron lakehouse with your bank statement. See “Bank ledger” in the workspace documentation." />
      : <EmptyState icon={<NotebookText className="size-5" />} title="The ledger cannot be read" description="Metron did not answer, or not completely." action={<Button className="min-h-12" onClick={() => setRound((n) => n + 1)}>Try again</Button>} />;
  }
  const { ledger } = state;
  const Heading = embedded ? 'h2' : 'h1';
  const content = (
    <div className={embedded ? 'space-y-8 rounded-lg border border-border bg-card p-5 text-sm' : 'mx-auto max-w-4xl space-y-8 text-sm'}>
      <header>
        <Heading className={embedded ? 'text-base font-semibold' : 'text-xl font-semibold'}>Bank ledger</Heading>
        <p className="mt-1 text-muted-foreground" title={ledger.snapshotId}>Read only, from Metron · as of <time dateTime={ledger.recordedAt}>{new Date(ledger.recordedAt).toLocaleString()}</time></p>
      </header>
      <section aria-labelledby="ledger-months" className="overflow-x-auto">
        <h2 id="ledger-months" className="mb-2 text-base font-semibold">Last months</h2>
        <table className="w-full"><thead><tr className="border-b border-border"><th className={th}>Month</th><th className={number}>In</th><th className={number}>Out</th><th className={number}>Difference</th></tr></thead>
          <tbody>{ledger.months.map((one) => <tr key={`${one.month}${one.currency}`} className="border-b border-border">
            <td className={td}>{one.month}</td><td className={number}>{money(one.incoming, one.currency)}</td><td className={number}>{money(one.outgoing, one.currency)}</td><td className={number}>{money(one.incoming + one.outgoing, one.currency)}</td></tr>)}</tbody></table>
      </section>
      <section aria-labelledby="ledger-largest" className="overflow-x-auto">
        <h2 id="ledger-largest" className="mb-2 text-base font-semibold">Most money went to</h2>
        <table className="w-full"><thead><tr className="border-b border-border"><th className={th}>Name</th><th className={number}>Bookings</th><th className={number}>Out in these months</th></tr></thead>
          <tbody>{ledger.counterparties.map((one) => <tr key={`${one.name}${one.currency}`} className="border-b border-border">
            <td className={td}>{one.name || 'No name'}</td><td className={number}>{one.bookings}</td><td className={number}>{money(one.amount, one.currency)}</td></tr>)}</tbody></table>
      </section>
      <section aria-labelledby="ledger-recent" className="overflow-x-auto">
        <h2 id="ledger-recent" className="mb-2 text-base font-semibold">Latest bookings</h2>
        <table className="w-full"><thead><tr className="border-b border-border"><th className={th}>Date</th><th className={th}>Name</th><th className={th}>Purpose</th><th className={number}>Amount</th></tr></thead>
          <tbody>{ledger.recent.map((one, n) => <tr key={n} className="border-b border-border">
            <td className={`${td} whitespace-nowrap`}>{one.bookedOn}</td><td className={td}>{one.counterparty || 'No name'}</td><td className={`${td} text-muted-foreground`}>{one.purpose}</td><td className={number}>{money(one.amount, one.currency)}</td></tr>)}</tbody></table>
      </section>
    </div>
  );
  return embedded ? content : <main className="min-h-0 flex-1 overflow-y-auto px-4 py-6 md:px-8">{content}</main>;
}
