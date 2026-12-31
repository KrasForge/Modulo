import { useMemo, useState } from 'react';
import { Flag, Plus } from 'lucide-react';
import { Alert, AlertDescription, Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { BomOrdersView } from '../ElectronicsProViews';
import { BarChart, Frame } from '../swe/charts';
import { px, py } from '../swe/chartScale';
import { fever, zone, type Relation } from '../swe/schedule';
import { Segments } from '../swe/SweFrame';
import { Choice, ConfirmDelete, EmptyPanel, Fact, FactGrid, Field, Metric, MetricRow, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { isoDay } from './bench';
import { addDays, bomRisks, daysBetween, frozen, odds, plan, TASK_KINDS, type FabMode, type FabPlan } from './fab';
import { day, figure, without } from './format';
import { HwFrame, UploadButton } from './HwFrame';
import { hwApi, type HwTask } from './hwApi';
import type { Bom } from './kitting';
import { newest } from './system';
import { useEvidence } from './useEvidence';
import type { Hw } from './useHw';
import { useLens } from './useLens';
import { Verdict } from './ui';

const LENSES = [['cpm', 'Critical path'], ['chain', 'Critical chain'], ['bom', 'BOM risks'], ['orders', 'Orders']] as const;
const RELATIONS: { value: Relation; label: string }[] = [{ value: 'FS', label: 'Finish to start' }, { value: 'SS', label: 'Start to start' }, { value: 'FF', label: 'Finish to finish' }, { value: 'SF', label: 'Start to finish' }];
const short = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const days = (value: number) => { const round = Math.round(value * 10) / 10; return `${figure(round)} day${round === 1 ? '' : 's'}`; };

function Gantt({ hw, now, mode, selected, pick }: { hw: Hw; now: FabPlan; mode: FabMode; selected: string | null; pick: (id: string) => void }) {
  const { start_on: start, promised_on: promised } = hw.system, old = hw.board.baselines[0], shift = old ? daysBetween(start, old.snapshot_json.start) : 0;
  const buffer = mode === 'chain' ? now.chain?.projectBuffer ?? 0 : 0, feeding = new Map(mode === 'chain' ? (now.chain?.feeding ?? []).map((one) => [one.after, one.size]) : []), chain = new Set(now.chain?.chain ?? []);
  const end = Math.max(1, now.placement.finish + buffer, promised ? daysBetween(start, promised) : 0, ...Object.values(old?.snapshot_json.packages ?? {}).map((one) => one.ef + shift));
  const at = (value: number) => `${Math.max(0, Math.min(100, (value / end) * 100))}%`, name = 'w-44 shrink-0 truncate pl-1';
  const rows = [...hw.board.tasks].sort((a, b) => now.placement.start.get(a.task_id)! - now.placement.start.get(b.task_id)! || a.title.localeCompare(b.title));
  const line = promised && <span aria-hidden="true" className="absolute inset-y-0 border-l-2 border-dashed border-foreground" style={{ left: at(daysBetween(start, promised)) }} />;
  return <Panel title="Timeline"><div className="mb-1 ml-46 flex justify-between text-xxs text-muted-foreground">{[0, 0.5, 1].map((part) => <span key={part}>{short(addDays(start, end * part))}</span>)}</div>
    <ul className="space-y-1">{rows.map((one) => { const from = now.placement.start.get(one.task_id)!, length = now.duration(one.task_id), before = old?.snapshot_json.packages[one.task_id], wait = one.task_kind !== 'work', marked = mode === 'chain' ? chain.has(one.task_id) : now.network.times.get(one.task_id)!.critical, reserve = feeding.get(one.task_id);
      return <li key={one.task_id}><button type="button" onClick={() => pick(one.task_id)} className={cn('flex w-full items-center gap-2 rounded text-left text-xs hover:bg-muted/40', selected === one.task_id && 'bg-primary/10')}><span className={cn(name, marked && 'font-medium')}>{one.title}</span><span className="relative h-7 min-w-0 flex-1 border-l border-border">
        {before && <span className="absolute bottom-0.5 h-1.5 rounded-sm bg-muted-foreground/40" title={`${old.label}: ${short(addDays(start, before.es + shift))} to ${short(addDays(start, before.ef + shift))}`} style={{ left: at(before.es + shift), width: `max(2px, ${at(before.ef - before.es)})` }} />}
        <span className={cn('absolute top-1 h-3.5 rounded-sm border', one.done_on ? 'border-success bg-success/60' : marked ? 'border-destructive bg-destructive/60' : 'border-muted-foreground bg-muted-foreground/25', wait && 'border-dashed opacity-70')} style={{ left: at(from), width: `max(3px, ${at(length)})` }} title={`${TASK_KINDS[one.task_kind]}, ${short(addDays(start, from))} to ${short(addDays(start, from + length))}`} />
        {reserve !== undefined && reserve > 0 && <span className="absolute top-1 h-3.5 rounded-sm border border-dashed border-warning bg-warning/20" style={{ left: at(from + length), width: at(reserve) }} title={`Feeding buffer of ${days(reserve)}`} />}{line}</span></button></li>; })}
      {buffer > 0 && <li className="flex items-center gap-2 text-xs"><span className={name}>Project buffer</span><span className="relative h-7 min-w-0 flex-1 border-l border-border"><span className="absolute top-1 h-3.5 rounded-sm border border-dashed border-warning bg-warning/20" style={{ left: at(now.placement.finish), width: at(buffer) }} />{line}</span></li>}</ul>
    <p className="mt-2 text-xxs text-muted-foreground">Red: {mode === 'chain' ? 'critical chain' : 'critical path'}. Green: done. Dashed: somebody else works.{mode === 'chain' ? ' Yellow: buffer.' : ''}{old ? ` Thin: ${old.label}.` : ''}{promised ? ` Line: promised for ${short(promised)}.` : ''}</p></Panel>;
}

function Schedule({ hw, mode, selected, pick }: { hw: Hw; mode: FabMode; selected: string | null; pick: (id: string) => void }) {
  const { tasks, links } = hw.board, { start_on: start, promised_on: promised } = hw.system;
  const now = useMemo(() => plan(tasks, links, mode), [tasks, links, mode]), chance = useMemo(() => odds(tasks, links, { start, today: isoDay(), promised }), [tasks, links, promised, start]);
  if (!tasks.length) return <EmptyPanel size="page" title="No schedule yet" description="Add your own work, and the days in which a fab, a distributor or a carrier works. Each has a shortest, a likely and a longest duration." />;
  if (now.network.cyclic.length) return <Alert variant="destructive"><AlertDescription>These tasks wait for each other. Remove one of their links.</AlertDescription></Alert>;
  const finish = now.placement.finish + (mode === 'chain' ? now.chain?.projectBuffer ?? 0 : 0), share = chance?.inTime ?? null;
  return <>
    <MetricRow className="xl:grid-cols-4"><Metric label="Planned end" value={short(addDays(start, finish))} detail={days(finish)} /><Metric label="Half by" value={chance ? short(addDays(start, chance.p50)) : '—'} detail="50 % of simulated runs" /><Metric label="Likely by" value={chance ? short(addDays(start, chance.p85)) : '—'} detail="85 % of simulated runs" />
      <Metric label="In time" value={share === null ? '—' : `${Math.round(share * 100)} %`} tone={share === null ? 'default' : share >= 0.85 ? 'success' : share >= 0.5 ? 'warning' : 'danger'} detail={promised ? `for ${short(promised)}` : 'No date promised'} /></MetricRow>
    <Gantt hw={hw} now={now} mode={mode} selected={selected} pick={pick} />
    {mode === 'chain' && (now.chain?.feeding.length ?? 0) > 0 && <Panel title="Feeding buffers"><ul className="space-y-1 text-xs">{now.chain!.feeding.map((one) => { const title = (id: string) => tasks.find((each) => each.task_id === id)?.title; return <li key={`${one.after} ${one.before}`}>{title(one.after)}: order it {days(one.size)} earlier than {title(one.before)} needs it.</li>; })}</ul></Panel>}
    {chance && <Panel title="When it may end"><BarChart label="Share of simulated runs by the day on which they end" unit="Share" formatY={(value) => `${Math.round(value * 100)} %`} bars={chance.histogram} /><p className="text-xs text-muted-foreground">{chance.walks.toLocaleString()} simulated runs from the shortest, likely and longest durations.</p></Panel>}
  </>;
}

function Fever({ hw }: { hw: Hw }) {
  const kept = hw.board.baselines[0]?.snapshot_json, today = isoDay();
  if (!kept) return <Panel title="Buffer"><p className="text-xs text-muted-foreground">Freeze a baseline of the critical chain. From then on, this shows how much of its buffer is used.</p></Panel>;
  const done = new Map(hw.board.tasks.flatMap((one) => (one.done_on ? [[one.task_id, Date.parse(one.done_on)] as const] : []))), since = Date.parse(kept.start);
  const points = fever(kept, done, (at) => Math.max(0, (at - since) / 86_400_000), Date.parse(today)), last = points.at(-1);
  if (!last) return <Panel title="Buffer"><p className="text-xs text-muted-foreground">The baseline has no buffer.</p></Panel>;
  const high = Math.max(1.2, ...points.map((one) => one.consumed)), x = (part: number) => px(part, [0, 1]), edge = (base: number) => `${x(0)},${py(base, high)} ${x(1)},${py(base + 0.6, high)}`, back = (base: number) => edge(base).split(' ').reverse().join(' ');
  return <Panel title="Buffer"><p className="mb-1 text-xs"><Verdict state={{ green: 'pass', amber: 'warn', red: 'fail' }[zone(last)] as 'pass' | 'warn' | 'fail'} text={{ green: 'Safe', amber: 'Watch', red: 'Act now' }[zone(last)]} /></p>
    <Frame compact label={`${Math.round(last.done * 100)} % of the chain is done, ${Math.round(last.consumed * 100)} % of the buffer is used`} high={high} formatY={(value) => `${Math.round(value * 100)}%`} ticks={[0, 0.5, 1].map((part) => ({ x: x(part), text: `${part * 100}% done` }))}>
      <polygon points={`${x(0)},${py(0, high)} ${x(1)},${py(0, high)} ${back(0.1)}`} className="fill-success/20" /><polygon points={`${edge(0.1)} ${back(0.3)}`} className="fill-warning/20" /><polygon points={`${edge(0.3)} ${x(1)},${py(high, high)} ${x(0)},${py(high, high)}`} className="fill-destructive/20" />
      <polyline fill="none" className="stroke-foreground" strokeWidth={2} points={points.map((one) => `${x(one.done)},${py(one.consumed, high)}`).join(' ')} />{points.map((one) => <circle key={one.at} cx={x(one.done)} cy={py(one.consumed, high)} r={one === last ? 7 : 4} className="fill-foreground stroke-background" strokeWidth={2} />)}</Frame>
    <p className="text-xs">{Math.round(last.done * 100)} % of the chain is done, {Math.round(last.consumed * 100)} % of the buffer is used.</p></Panel>;
}

function TaskEditor({ hw, task, mode, onGone }: { hw: Hw; task: HwTask; mode: FabMode; onGone: () => void }) {
  const [draft, setDraft] = useState(task), [from, setFrom] = useState<string>(), [type, setType] = useState<Relation>('FS'), [lag, setLag] = useState(0);
  const title = (id: string) => hw.board.tasks.find((one) => one.task_id === id)?.title ?? '', times = plan(hw.board.tasks, hw.board.links, mode).network.times.get(task.task_id), number = (key: 'optimistic_days' | 'likely_days' | 'pessimistic_days') => ({ type: 'number', min: 0, step: 'any', value: draft[key], onChange: (event: { target: { value: string } }) => setDraft({ ...draft, [key]: Number(event.target.value) }) });
  const ordered = draft.optimistic_days <= draft.likely_days && draft.likely_days <= draft.pessimistic_days;
  return <><Panel title={task.title} actions={<ConfirmDelete itemName={task.title} itemLabel="task" onDelete={() => void hw.remove('tasks', task.task_id).then((gone) => gone && onGone())} />}><form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void hw.save('tasks', task.task_id, without(draft, 'task_id')); }}>
    <Field layout="stacked" label="Title"><Input required value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></Field>
    <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Who works" value={draft.task_kind} onChange={(value) => setDraft({ ...draft, task_kind: value as HwTask['task_kind'] })} options={Object.entries(TASK_KINDS).map(([value, label]) => ({ value, label }))} /><Field layout="stacked" label="Done on"><Input type="date" value={draft.done_on ?? ''} onChange={(event) => setDraft({ ...draft, done_on: event.target.value || null })} /></Field></div>
    <div className="grid grid-cols-3 gap-2"><Field layout="stacked" label="Shortest"><Input {...number('optimistic_days')} /></Field><Field layout="stacked" label="Likely"><Input {...number('likely_days')} /></Field><Field layout="stacked" label="Longest"><Input {...number('pessimistic_days')} /></Field></div>
    {!ordered && <p className="text-xs text-warning">The likely duration lies between the other two.</p>}<Button type="submit" size="sm" disabled={!ordered}>Save</Button></form>
    {times && <FactGrid className="mt-3"><Fact label="Earliest start" value={short(addDays(hw.system.start_on, times.es))} /><Fact label="Latest finish" value={short(addDays(hw.system.start_on, times.lf))} /><Fact label="Float" value={days(times.totalFloat)} /></FactGrid>}</Panel>
    <Panel title="Links"><ul className="mb-3 space-y-1 text-xs">{hw.board.links.filter((one) => one.predecessor_id === task.task_id || one.successor_id === task.task_id).map((one) => <li key={one.link_id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{one.successor_id === task.task_id ? `After ${title(one.predecessor_id)}` : `Before ${title(one.successor_id)}`}</span><Badge variant="outline">{one.relation_type}{one.lag_days ? ` ${one.lag_days > 0 ? '+' : ''}${one.lag_days} d` : ''}</Badge><ConfirmDelete itemName={`${title(one.predecessor_id)} to ${title(one.successor_id)}`} itemLabel="link" onDelete={() => void hw.remove('links', one.link_id)} /></li>)}</ul>
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); if (from) void hw.save('links', null, { predecessor_id: from, successor_id: task.task_id, relation_type: type, lag_days: lag }).then((id) => id && setFrom(undefined)); }}><Choice layout="stacked" label="After" value={from} placeholder="Task" onChange={setFrom} options={hw.board.tasks.filter((one) => one.task_id !== task.task_id).map((one) => ({ value: one.task_id, label: one.title }))} />
        <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Kind" value={type} onChange={(value) => setType(value as Relation)} options={RELATIONS} /><Field layout="stacked" label="Lag in days"><Input type="number" step="any" value={lag} onChange={(event) => setLag(Number(event.target.value))} /></Field></div><Button type="submit" size="sm" variant="outline" disabled={!from}>Add link</Button></form></Panel></>;
}

function BomRisks({ hw }: { hw: Hw }) {
  const files = newest(hw.board.evidence.filter((one) => one.kind === 'bom')), [chosen, choose] = useState<string>(), [boards, setBoards] = useState(5);
  const file = files.find((one) => one.evidence_id === chosen) ?? files.find((one) => one.revision === hw.revision) ?? files[0], { value, error } = useEvidence<Bom>(hw, file?.evidence_id);
  if (!file) return <EmptyPanel size="page" title="No BOM" description="Import the BOM as CSV. With the columns lifecycle, MOQ, MSL and alternates, the risks of an order become visible." />;
  if (!value) return <NoSource>{error ?? 'Loading…'}</NoSource>;
  const { lines, columns } = value.summary, risks = bomRisks(lines, columns, boards), missing = [['lifecycle', 'lifecycle'], ['alternates', 'alternates'], ['moq', 'smallest order'], ['msl', 'moisture level']].filter(([id]) => !columns.includes(id)).map(([, name]) => name);
  return <><MetricRow className="xl:grid-cols-3"><Metric label="Lines" value={lines.length} detail={`${lines.reduce((sum, one) => sum + one.quantity, 0)} parts on a board`} /><Metric label="Stop an order" value={risks.filter((one) => one.severity === 'fail').length} tone={risks.some((one) => one.severity === 'fail') ? 'danger' : 'default'} /><Metric label="To look at" value={risks.filter((one) => one.severity === 'warn').length} /></MetricRow>
    <Panel title="Risks" bodyClassName="p-0"><div className="flex flex-wrap gap-3 border-b border-border p-3"><Choice layout="stacked" label="BOM" value={file.evidence_id} onChange={choose} options={files.map((one) => ({ value: one.evidence_id, label: `${one.name}, rev ${one.revision}` }))} /><Field layout="stacked" label="Boards"><Input type="number" min={1} className="w-24" value={boards} onChange={(event) => setBoards(Math.max(1, Math.round(Number(event.target.value)) || 1))} /></Field></div>
      {missing.length > 0 && <p className="px-3 pt-2 text-xs text-muted-foreground">Not checked, because the file has no column for it: {missing.join(', ')}.</p>}
      {risks.length ? <Table><TableHeader><TableRow>{['Risk', 'Part', 'References'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{risks.map((one, index) => <TableRow key={index}><TableCell><Verdict state={one.severity} text={one.text} className="whitespace-normal" /></TableCell><TableCell>{one.line.mpn || one.line.value}</TableCell><TableCell className="max-w-48 truncate text-xs text-muted-foreground" title={one.line.references.join(', ')}>{one.line.references.join(', ')}</TableCell></TableRow>)}</TableBody></Table> : <NoSource>No risk found in the columns of this file.</NoSource>}</Panel></>;
}

function Dates({ hw }: { hw: Hw }) {
  const save = (body: object) => void hw.run(() => hwApi.saveSystem(hw.choice.enclave, hw.system.system_id, body));
  return <Panel title="Dates"><div className="grid grid-cols-2 gap-2"><Field layout="stacked" label="Start"><Input type="date" value={hw.system.start_on} onChange={(event) => event.target.value && save({ start_on: event.target.value })} /></Field><Field layout="stacked" label="Promised"><Input type="date" value={hw.system.promised_on ?? ''} onChange={(event) => save({ promised_on: event.target.value || null })} /></Field></div>
    <p className="mt-2 text-xxs text-muted-foreground">Calendar days, with weekends.</p>{hw.board.baselines.length > 0 && <ul className="mt-2 space-y-1 text-xs">{hw.board.baselines.map((one) => <li key={one.baseline_id} className="flex items-center gap-2"><span className="flex-1 truncate">{one.label}, {day(one.created_at)}</span><ConfirmDelete itemName={one.label} itemLabel="baseline" onDelete={() => void hw.remove('baselines', one.baseline_id)} /></li>)}</ul>}</Panel>;
}

export function HwFabView() {
  const [lens, setLens] = useLens(LENSES), [selected, pick] = useState<string | null>(null), mode: FabMode = lens === 'chain' ? 'chain' : 'cpm', timed = lens === 'cpm' || lens === 'chain';
  return (
    <HwFrame title="Fabrication, BOM and critical chain" lenses={<Segments label="Fabrication" value={lens} onChange={setLens} options={LENSES} />} full={lens === 'orders' ? <BomOrdersView /> : undefined}
      actions={(hw) => (timed ? <><Button type="button" size="sm" variant="outline" disabled={!hw.board.tasks.length} onClick={() => { const now = plan(hw.board.tasks, hw.board.links, 'chain'); if (!now.network.cyclic.length) void hw.save('baselines', null, { label: `Rev ${hw.revision}`, snapshot_json: frozen(now, hw.system.start_on) }); }}><Flag className="mr-1.5 size-3.5" aria-hidden="true" />Freeze baseline</Button>
        <Button type="button" size="sm" onClick={() => void hw.save('tasks', null, { title: 'New task' }).then((id) => id && pick(id))}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Task</Button></> : <UploadButton hw={hw} kind="bom" label="Import BOM" accept=".csv,.tsv,.txt" />)}
      inspector={(hw) => { const task = hw.board.tasks.find((one) => one.task_id === selected); return timed && <>{task && <TaskEditor key={task.task_id} hw={hw} task={task} mode={mode} onGone={() => pick(null)} />}<Fever hw={hw} /><Dates hw={hw} /></>; }}>
      {(hw) => (timed ? <Schedule hw={hw} mode={mode} selected={selected} pick={pick} /> : <BomRisks hw={hw} />)}
    </HwFrame>
  );
}
