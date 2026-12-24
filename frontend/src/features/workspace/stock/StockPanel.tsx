import { useCallback, useEffect, useState } from 'react';
import { PackageMinus, Undo2 } from 'lucide-react';
import { Badge, Button, Input } from '@/ui';
import type { ElectronicsData } from '../electronicsWorkbench';
import { Choice, Field, Panel } from '../viewkit';
import { morpheLines, picksOf, projectLines, stockApi, type Booking, type StockCheck, type WantedLine } from './stockApi';

const said = (cause: unknown): string => (cause instanceof Error ? cause.message : String(cause));
/** A name of its own for each check: sending the same booking again takes nothing twice. */
const newBooking = () => `bom-${crypto.randomUUID()}`;
const cell = 'px-3 py-1.5';

/** Is there enough for a parts list, and, as a step of its own, take the parts out. */
export function StockPanel({ data, wanted = '' }: { data: ElectronicsData; wanted?: string }) {
  const projects = data.projects.filter((project) => data.bom.some((item) => item.projectId === project.id));
  const asked = projects.find((project) => project.title.toLowerCase() === wanted.trim().toLowerCase())?.id ?? '';
  const [projectId, setProjectId] = useState('');
  const [file, setFile] = useState<{ project: string; lines: WantedLine[] } | null>(null);
  const [boards, setBoards] = useState('1');
  const [found, setFound] = useState<{ check: StockCheck; booking: string; purpose: string } | null>(null);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), [notice, setNotice] = useState('');
  useEffect(() => { setProjectId(asked); }, [asked]);
  const reload = useCallback(() => stockApi.bookings().then(setBookings, () => undefined), []);
  useEffect(() => { void reload(); }, [reload]);
  // What a check found is about one list; another list needs another check.
  useEffect(() => { setFound(null); }, [projectId, file, boards]);

  const act = async (action: () => Promise<void>) => {
    setBusy(true); setError(''); setNotice('');
    try { await action(); } catch (cause) { setError(said(cause)); } finally { setBusy(false); }
  };
  const many = Number(boards), valid = Number.isInteger(many) && many > 0;
  // The imported BOM of a project is already for all boards.
  const lines = file ? file.lines.map((line) => ({ ...line, quantity: line.quantity * many })) : projectLines(data, projectId);
  const title = file?.project || projects.find((project) => project.id === projectId)?.title || '';
  const picks = found ? picksOf(found.check) : [];

  return (
    <Panel title="Parts from stock" icon={PackageMinus}>
      <div className="flex flex-col gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Choice label="For project" value={file ? '' : projectId} options={projects.map((project) => ({ value: project.id, label: project.title }))} onChange={(id) => { setFile(null); setProjectId(id); }} />
          <Field label="Or a parts list of Morphe" hint="bom.json (morphe.bom-v1)"><Input type="file" accept=".json,application/json" onChange={(event) => {
            const chosen = event.target.files?.[0];
            if (chosen) void act(async () => setFile(morpheLines(await chosen.text())));
          }} /></Field>
          {file && <Field label="How many boards"><Input inputMode="numeric" value={boards} onChange={(event) => setBoards(event.target.value)} /></Field>}
        </div>
        <div><Button type="button" disabled={busy || !lines.length || (file !== null && !valid)} onClick={() => void act(async () => {
          setFound({ check: await stockApi.check(lines), booking: newBooking(), purpose: title });
        })}>Check the stock</Button></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        {notice && <p role="status" className="text-sm">{notice}</p>}
        {found && <>
          <div className="overflow-x-auto"><table className="w-full text-sm">
            <caption className="sr-only">What the stock has for {title}</caption>
            <thead className="text-left text-xs text-muted-foreground"><tr className="border-b border-border">
              <th scope="col" className={`${cell} font-medium`}>Wanted</th><th scope="col" className={`${cell} font-medium`}>In the drawer</th>
              <th scope="col" className={`${cell} text-right font-medium`}>Needed</th><th scope="col" className={`${cell} text-right font-medium`}>Missing</th></tr></thead>
            <tbody className="divide-y divide-border">{found.check.lines.map((line, n) => <tr key={n}>
              <td className={cell}>{line.wanted}<span className="block text-xxs text-muted-foreground">{line.references.join(' ')}</span></td>
              <td className={cell}>{line.part ? <>{line.part}{line.location && ` · ${line.location}`}{line.by === 'value' && <Badge variant="outline" className="ml-1">same value only</Badge>}</> : <span className="text-muted-foreground">not known here</span>}</td>
              <td className={`${cell} text-right tabular-nums`}>{line.quantity}</td>
              <td className={`${cell} text-right tabular-nums ${line.missing ? 'font-semibold text-destructive' : ''}`}>{line.missing}</td></tr>)}</tbody>
          </table></div>
          <div className="flex flex-wrap items-center gap-2">
            <Button type="button" variant="outline" disabled={busy || !picks.length} onClick={() => void act(async () => {
              const booking = await stockApi.book(found.booking, picks, found.purpose);
              setFound(null); setNotice(`Taken out: ${booking.lines.map((line) => `${line.quantity} × ${line.part}`).join(', ')}.`); await reload();
            })}>{found.check.complete ? 'Book the parts out' : `Book out the ${picks.length} complete lines`}</Button>
            <span className="text-xs text-muted-foreground">Nothing has been taken yet.</span>
          </div>
        </>}
        {bookings.length > 0 && <section aria-label="Bookings"><h3 className="mb-1 text-sm font-medium">Booked out</h3>
          <ul className="divide-y divide-border text-sm">{bookings.map((booking) => <li key={booking.id} className="flex flex-wrap items-center gap-2 py-1.5">
            <span className="min-w-0 flex-1">{booking.purpose || 'No purpose given'}<span className="block text-xxs text-muted-foreground">
              {new Date(booking.createdAt).toLocaleString()}{booking.bookedBy !== 'owner' && ` · by ${booking.bookedBy}`} · {booking.lines.map((line) => `${line.quantity} × ${line.part}`).join(', ')}</span></span>
            {booking.reversedAt ? <Badge variant="outline">Put back</Badge>
              : <Button type="button" size="sm" variant="ghost" disabled={busy} aria-label={`Put back the parts for ${booking.purpose || booking.id}`}
                onClick={() => void act(async () => { await stockApi.reverse(booking.id); setNotice('The parts are back in the stock.'); await reload(); })}><Undo2 />Put back</Button>}
          </li>)}</ul></section>}
      </div>
    </Panel>
  );
}
