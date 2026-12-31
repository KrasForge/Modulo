import { useState } from 'react';
import { PackageCheck, Plus } from 'lucide-react';
import { ElectronicsPartsView } from '@/packs/electronics/ElectronicsWorkbenchViews';
import { Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { BomOrdersView } from '../ElectronicsProViews';
import { lowStockParts } from '../electronicsWorkbench';
import { picksOf, projectLines, stockApi, type StockCheck } from '../stock/stockApi';
import { Segments } from '../swe/SweFrame';
import { randomUuid } from '../swe/ids';
import { useElectronicsStore } from '../useElectronicsStore';
import { Choice, ConfirmDelete, EmptyPanel, Field, Metric, MetricRow, Panel } from '../viewkit';
import { calibration, FLOOR_HOURS, floorLife, isoDay } from './bench';
import { HwFrame, UploadButton } from './HwFrame';
import { hwApi, INSTRUMENT_KINDS, type Instrument, type InstrumentCheck } from './hwApi';
import { buildable, wantedFor, type Bom } from './kitting';
import { Verdict } from './ui';
import type { Hw } from './useHw';
import { useLens } from './useLens';

const LENSES = [
  ['kits', 'Kits and stock'],
  ['calibration', 'Calibration and ESD'],
  ['parts', 'Parts'],
  ['orders', 'BOM & orders'],
] as const;

function Kits({ hw }: { hw: Hw }) {
  const [data] = useElectronicsStore();
  const boms = hw.board.evidence.filter((one) => one.kind === 'bom'), projects = data.projects.filter((one) => projectLines(data, one.id).length);
  const first = boms.find((one) => one.revision === hw.revision) ?? boms[0];
  const [chosen, choose] = useState<string>(), [boards, setBoards] = useState(1), [busy, setBusy] = useState(false);
  const source = chosen ?? (first ? `bom:${first.evidence_id}` : projects[0] ? `project:${projects[0].id}` : undefined);
  const [answer, setAnswer] = useState<{ source: string; boards: number; check: StockCheck; most: number; booked?: boolean } | null>(null);
  const stock = new Map(data.parts.map((one) => [one.id, one.quantity]));
  const ask = () => void (async () => {
    if (!source) return;
    setBusy(true);
    try {
      const [kind, id] = [source.slice(0, source.indexOf(':')), source.slice(source.indexOf(':') + 1)];
      const lines = kind === 'bom' ? (await hwApi.evidence<Bom>(hw.choice.enclave, id)).summary.lines : null;
      const check = await stockApi.check(lines ? wantedFor(lines, boards) : projectLines(data, id).map((one) => ({ ...one, quantity: one.quantity * boards })));
      setAnswer({ source, boards, check, most: buildable(check.lines, boards, stock) });
    } catch (reason) { hw.fail(reason); } finally { setBusy(false); }
  })();
  const shown = answer && answer.source === source && answer.boards === boards ? answer : null, missing = shown?.check.lines.filter((one) => Number(one.missing) > 0 || !one.partId) ?? [];
  return <>
    <Panel title="Can I build it today?" actions={<UploadButton hw={hw} kind="bom" label="Import BOM" accept=".csv,.tsv,.txt" onDone={(id) => choose(`bom:${id}`)} />}>
      {source ? <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); ask(); }}>
        <Choice layout="stacked" label="Parts list" value={source} onChange={choose} options={[...boms.map((one) => ({ value: `bom:${one.evidence_id}`, label: `${one.name}, rev ${one.revision}` })), ...projects.map((one) => ({ value: `project:${one.id}`, label: `Project ${one.title}` }))]} />
        <Field layout="stacked" label="Boards"><Input type="number" min={1} max={1000} className="w-24" value={boards} onChange={(event) => setBoards(Math.min(1000, Math.max(1, Math.round(Number(event.target.value)) || 1)))} /></Field>
        <Button type="submit" size="sm" disabled={busy}>{busy ? 'Checking…' : 'Check the bins'}</Button></form>
        : <p className="text-sm text-muted-foreground">Import the BOM that KiCad or a fab writes, or add one to a project.</p>}
    </Panel>
    {shown && <>
      <MetricRow className="xl:grid-cols-3"><Metric label={`${shown.boards} board${shown.boards === 1 ? '' : 's'}`} value={missing.length ? 'No' : 'Yes'} tone={missing.length ? 'danger' : 'success'} detail={missing.length ? `${missing.length} of ${shown.check.lines.length} lines are short` : 'Every line is in the bins'} /><Metric label="Buildable" value={shown.most} detail="whole boards" /></MetricRow>
      <Panel title="Pick list" bodyClassName="overflow-x-auto p-0" actions={!missing.length && <Button type="button" size="sm" disabled={shown.booked} onClick={() => void stockApi.book(randomUuid(), picksOf(shown.check), `${hw.system.name} rev ${hw.revision}, ${shown.boards} boards`).then(() => setAnswer({ ...shown, booked: true }), hw.fail)}><PackageCheck className="mr-1.5 size-3.5" aria-hidden="true" />{shown.booked ? 'Taken from stock' : 'Take from stock'}</Button>}><Table><TableHeader><TableRow>{['', 'Bin', 'Part', 'Needed', 'In stock', 'References'].map((one) => <TableHead key={one}>{one || <span className="sr-only">State</span>}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{[...shown.check.lines].sort((a, b) => Number(missing.includes(b)) - Number(missing.includes(a)) || (a.location ?? '').localeCompare(b.location ?? '')).map((one, index) => <TableRow key={index}><TableCell><Verdict state={missing.includes(one) ? 'fail' : 'pass'} text={one.partId ? missing.includes(one) ? `${one.missing} missing` : 'Enough' : 'Not in the bins'} hideText={!missing.includes(one)} /></TableCell><TableCell>{one.location || '—'}</TableCell><TableCell>{one.part ?? one.wanted}</TableCell><TableCell className="tabular-nums">{one.quantity}</TableCell><TableCell className="tabular-nums">{one.partId ? stock.get(one.partId) ?? one.inStock : '—'}</TableCell>
          <TableCell className="max-w-56 truncate text-xs text-muted-foreground" title={one.references.join(', ')}>{one.references.join(', ')}</TableCell></TableRow>)}</TableBody></Table></Panel>
    </>}
    <Reorder />
  </>;
}

function Reorder() {
  const [data] = useElectronicsStore(), low = lowStockParts(data).filter((one) => one.reorderAt > 0 || one.quantity === 0);
  return <Panel title="Order again" bodyClassName="p-0">{low.length ? <Table><TableHeader><TableRow>{['Part', 'Bin', 'Left', 'Order below'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{low.map((one) => <TableRow key={one.id}><TableCell>{one.name}</TableCell><TableCell>{one.location || '—'}</TableCell><TableCell className="tabular-nums">{one.quantity}</TableCell><TableCell className="tabular-nums">{one.reorderAt}</TableCell></TableRow>)}</TableBody></Table>
    : <p className="px-3 py-3 text-xs text-muted-foreground">Every part is above its threshold.</p>}</Panel>;
}

/** Parts that take up water from the air crack in the oven when they lay open for too long. */
function Moisture() {
  const [data, persist] = useElectronicsStore();
  const [part, setPart] = useState<string>(), [msl, setMsl] = useState('3');
  const open = data.parts.filter((one) => one.msl), change = (id: string, next: { msl?: string; openedOn?: string }) => persist((now) => ({ ...now, parts: now.parts.map((one) => (one.id === id ? { ...one, ...next } : one)) }));
  return <Panel title="Moisture" bodyClassName="p-0">
    {open.length > 0 && <ul className="divide-y divide-border">{open.map((one) => { const life = one.openedOn ? floorLife(one.msl!, one.openedOn, Date.now()) : null; return <li key={one.id} className="space-y-1.5 px-3 py-2 text-sm"><div className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{one.name}</span><Badge variant="outline">MSL {one.msl}</Badge></div>
      <div className="flex items-center gap-2"><span className="flex-1">{life ? <Verdict state={life.state} text={life.text} /> : <Verdict state="pass" text="Bag is sealed" />}</span><Button type="button" size="sm" variant="ghost" onClick={() => change(one.id, { openedOn: isoDay() })}>{one.openedOn ? 'Baked today' : 'Opened today'}</Button>{one.openedOn && <Button type="button" size="sm" variant="ghost" onClick={() => change(one.id, { openedOn: undefined })}>Sealed</Button>}</div></li>; })}</ul>}
    <form className="space-y-2 border-t border-border p-3" onSubmit={(event) => { event.preventDefault(); if (part) { change(part, { msl }); setPart(undefined); } }}>
      <Choice layout="stacked" label="Part" value={part} placeholder="Part" onChange={setPart} options={data.parts.map((one) => ({ value: one.id, label: one.name }))} />
      <div className="flex items-end gap-2"><Choice layout="stacked" label="Moisture level" value={msl} onChange={setMsl} options={['1', '2', '2a', '3', '4', '5', '5a', '6'].filter((one) => one in FLOOR_HOURS)} /><Button type="submit" size="sm" variant="outline" disabled={!part}>Watch</Button></div></form></Panel>;
}

function Calibration({ hw, selected, pick }: { hw: Hw; selected: string | null; pick: (id: string) => void }) {
  const today = isoDay(), rows = hw.board.instruments.map((one) => ({ one, due: calibration(one, hw.board.checks, today) }));
  const count = (state: string) => rows.filter((row) => row.due.state === state).length;
  if (!rows.length) return <EmptyPanel size="page" title="No instruments" description="Add what you measure with. A value is only as good as the last calibration of its instrument." />;
  return <><MetricRow className="xl:grid-cols-3"><Metric label="Instruments" value={rows.length} /><Metric label="Not valid" value={count('fail')} tone={count('fail') ? 'danger' : 'default'} detail="or never checked" /><Metric label="Due soon" value={count('warn')} tone={count('warn') ? 'warning' : 'default'} detail="Within 30 days" /></MetricRow>
    <Panel title="Ledger" bodyClassName="overflow-x-auto p-0"><Table><TableHeader><TableRow>{['Instrument', 'Kind', 'Serial', 'State', 'Due'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{rows.map(({ one, due }) => <TableRow key={one.instrument_id} className={cn(selected === one.instrument_id && 'bg-primary/10')}><TableCell><button type="button" className="font-medium hover:underline" onClick={() => pick(one.instrument_id)}>{one.name}</button></TableCell><TableCell>{INSTRUMENT_KINDS[one.kind]}</TableCell><TableCell>{one.serial || '—'}</TableCell><TableCell><Verdict state={due.state} text={due.text} /></TableCell><TableCell className="tabular-nums">{due.dueOn ?? '—'}</TableCell></TableRow>)}</TableBody></Table></Panel></>;
}

const KINDS = Object.entries(INSTRUMENT_KINDS).map(([value, label]) => ({ value, label }));
const CHECK_KINDS: Record<InstrumentCheck['kind'], string> = { calibration: 'Calibration', esd: 'ESD test', bake: 'Bake' };

function InstrumentPanel({ hw, one }: { hw: Hw; one?: Instrument }) {
  const [body, setBody] = useState({ name: one?.name ?? '', kind: one?.kind ?? 'multimeter', serial: one?.serial ?? '', interval: one ? String(one.interval_days ?? '') : '365' });
  const [check, setCheck] = useState<{ checked_on: string; kind: InstrumentCheck['kind']; passed: boolean; note: string }>({ checked_on: isoDay(), kind: one?.kind === 'esd' ? 'esd' : one?.kind === 'oven' ? 'bake' : 'calibration', passed: true, note: '' });
  const own = hw.board.checks.filter((each) => each.instrument_id === one?.instrument_id);
  return <>
    <Panel title={one ? one.name : 'New instrument'} actions={one && <ConfirmDelete itemName={one.name} itemLabel="instrument" onDelete={() => void hw.remove('instruments', one.instrument_id)} />}><form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void hw.save('instruments', one?.instrument_id ?? null, { name: body.name.trim(), kind: body.kind, serial: body.serial, interval_days: Number(body.interval) > 0 ? Math.round(Number(body.interval)) : null }).then((id) => id && !one && setBody({ ...body, name: '', serial: '' })); }}>
      <Field layout="stacked" label="Name"><Input value={body.name} onChange={(event) => setBody({ ...body, name: event.target.value })} /></Field>
      <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Kind" value={body.kind} onChange={(kind) => setBody({ ...body, kind: kind as Instrument['kind'] })} options={KINDS} /><Field layout="stacked" label="Serial"><Input value={body.serial} onChange={(event) => setBody({ ...body, serial: event.target.value })} /></Field></div>
      <Field layout="stacked" label="Check every … days" hint="Leave it empty if it needs no calibration."><Input type="number" min={1} max={3650} value={body.interval} onChange={(event) => setBody({ ...body, interval: event.target.value })} /></Field>
      <Button type="submit" size="sm" disabled={!body.name.trim()}>{one ? 'Save' : <><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Add instrument</>}</Button></form></Panel>
    {one && <Panel title="Checks" bodyClassName="p-0"><form className="space-y-2 p-3" onSubmit={(event) => { event.preventDefault(); void hw.save('checks', null, { instrument_id: one.instrument_id, ...check }).then((id) => id && setCheck({ ...check, note: '' })); }}>
      <div className="grid grid-cols-2 gap-2"><Field layout="stacked" label="Date"><Input type="date" value={check.checked_on} onChange={(event) => event.target.value && setCheck({ ...check, checked_on: event.target.value })} /></Field><Choice layout="stacked" label="Check" value={check.kind} onChange={(kind) => setCheck({ ...check, kind: kind as InstrumentCheck['kind'] })} options={Object.entries(CHECK_KINDS).map(([value, label]) => ({ value, label }))} />
        <Choice layout="stacked" label="Outcome" value={check.passed ? 'pass' : 'fail'} onChange={(value) => setCheck({ ...check, passed: value === 'pass' })} options={[{ value: 'pass', label: 'Passed' }, { value: 'fail', label: 'Failed' }]} /><Field layout="stacked" label="Certificate or note"><Input value={check.note} onChange={(event) => setCheck({ ...check, note: event.target.value })} /></Field></div>
      <Button type="submit" size="sm" variant="outline">Record check</Button></form>
      <ul className="divide-y divide-border border-t border-border text-xs">{own.map((each) => <li key={each.check_id} className="flex items-center gap-2 px-3 py-1.5"><span className="tabular-nums">{each.checked_on}</span><span className="min-w-0 flex-1 truncate">{CHECK_KINDS[each.kind]}{each.note && `, ${each.note}`}</span><Verdict state={each.passed ? 'pass' : 'fail'} /><ConfirmDelete itemName={`${CHECK_KINDS[each.kind]} of ${each.checked_on}`} itemLabel="check" onDelete={() => void hw.remove('checks', each.check_id)} /></li>)}</ul></Panel>}
  </>;
}

export function BenchStockView() {
  const [lens, setLens] = useLens(LENSES);
  const [selected, pick] = useState<string | null>(null);
  const full =
    lens === 'parts' ? (
      <ElectronicsPartsView />
    ) : lens === 'orders' ? (
      <BomOrdersView />
    ) : undefined;
  return (
    <HwFrame title="Parts bin, stock and calibration" lenses={<Segments label="Stock" value={lens} onChange={setLens} options={LENSES} />} full={full}
      actions={() => lens === 'calibration' && selected && <Button type="button" size="sm" variant="outline" onClick={() => pick(null)}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Instrument</Button>}
      inspector={(hw) => (lens === 'kits' ? <Moisture /> : <InstrumentPanel key={selected ?? 'new'} hw={hw} one={hw.board.instruments.find((one) => one.instrument_id === selected)} />)}>
      {(hw) => (lens === 'kits' ? <Kits hw={hw} /> : <Calibration hw={hw} selected={selected} pick={pick} />)}
    </HwFrame>
  );
}
