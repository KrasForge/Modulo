import { useMemo, useState } from 'react';
import { Flag, Plus } from 'lucide-react';
import { Alert, AlertDescription, Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { authenticatedRequest } from '../../../services/authenticatedRequest';
import { Choice, ConfirmDelete, Fact, FactGrid, Field, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { px, py } from './chartScale';
import { Frame } from './charts';
import { history, mergedAt } from './flow';
import { randomUuid } from './ids';
import { schedule, snapshot, time, type Mode } from './plan';
import { dateAfter, dayStart, fever, workMinutes, zone, type Relation } from './schedule';
import { NoPackages, Segments, SweFrame } from './SweFrame';
import { useSweDeployContext } from './deploy/SweDeployContext';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { sweApi, type Baseline } from './sweApi';

const MODES = [['cpm', 'Critical path'], ['chain', 'Critical chain'], ['smooth', 'Smooth'], ['level', 'Level']] as const;
const MODE_HINT: Record<Mode, string> = {
  cpm: 'Expected durations, as early as the links allow.', chain: 'Likely durations. The reserve of all packages lies in the buffers.',
  smooth: 'Keeps the end. Packages move only within their float.', level: 'Nobody has more than they can do. The end may move.',
};
const day = (date: Date) => date.toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
const RELATIONS: { value: Relation; label: string }[] = [{ value: 'FS', label: 'Finish to start' }, { value: 'SS', label: 'Start to start' }, { value: 'FF', label: 'Finish to finish' }, { value: 'SF', label: 'Start to finish' }];

type Plan = ReturnType<typeof schedule>;

function Gantt({ swe, plan, mode, baseline, selected, pick }: { swe: Swe; plan: Plan; mode: Mode; baseline?: Baseline; selected: string | null; pick: (id: string) => void }) {
  const deploy = useSweDeployContext();
  const { start, minutesPerDay } = swe.choice, frozen = baseline?.snapshot_json;
  // A baseline has its own start; both lie on one axis of work time.
  const shift = frozen ? (dayStart(frozen.start) < dayStart(start) ? -1 : 1) * workMinutes(dayStart(frozen.start) < dayStart(start) ? frozen.start : start, Math.max(dayStart(frozen.start).getTime(), dayStart(start).getTime()), minutesPerDay) : 0;
  const buffer = mode === 'chain' ? plan.chain?.projectBuffer ?? 0 : 0;
  const end = Math.max(1, plan.placement.finish + buffer, ...Object.values(frozen?.packages ?? {}).map((one) => one.ef + shift));
  const at = (minutes: number) => `${Math.max(0, Math.min(100, (minutes / end) * 100))}%`, chain = new Set(plan.chain?.chain ?? []);
  const rows = [...swe.leaves].sort((a, b) => plan.placement.start.get(a.package_id)! - plan.placement.start.get(b.package_id)!);
  return (
    <Panel title="Timeline" description={MODE_HINT[mode]}>
      <div className="mb-1 ml-44 flex justify-between text-xxs text-muted-foreground">{[0, 0.5, 1].map((part) => <span key={part}>{day(dateAfter(start, end * part, minutesPerDay))}</span>)}</div>
      <ul className="space-y-1">{rows.map((one) => {
        const from = plan.placement.start.get(one.package_id)!, length = plan.duration(one.package_id), old = frozen?.packages[one.package_id];
        const marked = mode === 'chain' ? chain.has(one.package_id) : plan.network.times.get(one.package_id)!.critical;
        const activeCell = deploy?.cellForPackage(one.package_id) ?? null;
        const isLive = Boolean(activeCell && (activeCell.cell.status === 'running' || activeCell.cell.status === 'verifying'));
        return <li key={one.package_id}><button type="button" onClick={() => pick(one.package_id)} className={cn('flex w-full items-center gap-2 rounded text-left text-xs hover:bg-muted/40', selected === one.package_id && 'bg-primary/10')}>
          <span className={cn('w-42 shrink-0 truncate pl-1', marked && 'font-medium')} style={{ width: '10.5rem' }}>{activeCell ? '◈ ' : ''}{one.wbs_code} {one.title}</span>
          <span className="relative h-7 min-w-0 flex-1 border-l border-border">
            {old && <span className="absolute bottom-0.5 h-1.5 rounded-sm bg-muted-foreground/40" title={`${baseline!.label}: ${time(old.es)} to ${time(old.ef)}`} style={{ left: at(old.es + shift), width: `max(2px, ${at(old.ef - old.es)})` }} />}
            {length === 0 ? <span className={cn('absolute top-1.5 size-3 -translate-x-1/2 rotate-45', marked ? 'bg-destructive' : 'bg-foreground')} style={{ left: at(from) }} title={`Milestone on ${day(dateAfter(start, from, minutesPerDay))}`} />
              : <span className={cn('absolute top-1 h-3.5 rounded-sm', one.status === 'merged' ? 'bg-success/60' : marked ? 'bg-destructive/70' : 'bg-primary/60', isLive && 'animate-pulse ring-1 ring-primary')} style={{ left: at(from), width: `max(3px, ${at(length)})` }} title={`${day(dateAfter(start, from + 1, minutesPerDay))} to ${day(dateAfter(start, from + length, minutesPerDay))}, ${time(length)}`} />}
          </span></button></li>;
      })}
      {mode === 'chain' && plan.chain && <li className="flex items-center gap-2 text-xs"><span className="shrink-0 truncate pl-1" style={{ width: '10.5rem' }}>Project buffer</span><span className="relative h-7 min-w-0 flex-1 border-l border-border"><span className="absolute top-1 h-3.5 rounded-sm border border-dashed border-warning bg-warning/20" style={{ left: at(plan.placement.finish), width: at(buffer) }} title={time(buffer)} /></span></li>}</ul>
      <p className="mt-2 text-xxs text-muted-foreground">Red: {mode === 'chain' ? 'critical chain' : 'critical path'}. Green: merged. Diamond: milestone.{baseline ? ` Grey: ${baseline.label}.` : ''}</p>
    </Panel>
  );
}

interface Envelope { start_utc: string | null; end_utc: string | null; duration_min: number }
/** Work on each day against what one person and the slots can do. Hours of other enclaves count, but not what they are. */
function Heatmap({ swe, plan }: { swe: Swe; plan: Plan }) {
  const { start, minutesPerDay, slots } = swe.choice, days = Math.min(30, Math.max(1, Math.ceil(plan.placement.finish / minutesPerDay - 1e-9)));
  const foreign = useSource(async () => {
    const until = dateAfter(start, days * minutesPerDay, minutesPerDay);
    until.setDate(until.getDate() + 1);
    const answer = await authenticatedRequest(`/api/work-missions/bootstrap?${new URLSearchParams({ enclave: swe.scope.enclave, windowStart: dayStart(start).toISOString(), windowEnd: until.toISOString() })}`);
    if (!answer.ok) throw new Error('not read');
    return ((await answer.json()) as { opaque_envelopes?: Envelope[] }).opaque_envelopes ?? [];
  }, `${swe.scope.enclave} ${start} ${days} ${minutesPerDay}`);
  const cells = Array.from({ length: days }, (_, index) => {
    const from = index * minutesPerDay, to = from + minutesPerDay, date = dateAfter(start, to, minutesPerDay);
    const load = (resource: string) => plan.work.filter((one) => one.resource === resource).reduce((sum, one) => { const at = plan.placement.start.get(one.id)!; return sum + Math.max(0, Math.min(to, at + plan.duration(one.id)) - Math.max(from, at)); }, 0);
    const elsewhere = (foreign.value ?? []).filter((one) => one.start_utc && new Date(one.start_utc).toDateString() === date.toDateString()).reduce((sum, one) => sum + one.duration_min, 0);
    return { date, elsewhere, human: (load('human') + elsewhere) / minutesPerDay, agent: load('agent') / (minutesPerDay * slots) };
  });
  const row = (name: string, key: 'human' | 'agent') => <tr><th scope="row" className="whitespace-nowrap pr-2 text-left font-normal">{name}</th>{cells.map((cell, index) => {
    const share = cell[key], text = `${day(cell.date)}: ${Math.round(share * 100)}%${key === 'human' && cell.elsewhere ? `, of it ${time(cell.elsewhere)} in other enclaves` : ''}`;
    return <td key={index} title={text} className="relative h-6 min-w-6 border border-background text-center"><span aria-hidden="true" className={cn('absolute inset-0', share > 1.001 ? 'bg-destructive' : 'bg-primary')} style={{ opacity: share > 1.001 ? 0.5 : Math.min(1, share) * 0.7 }} /><span className="relative text-xxs tabular-nums">{share ? Math.round(share * 100) : ''}</span></td>;
  })}</tr>;
  return (
    <details open className="rounded-lg border border-border p-3 text-xs"><summary className="cursor-pointer font-medium">Load on each day, in percent</summary>
      <div className="mt-2 overflow-x-auto"><table><thead><tr><th />{cells.map((cell, index) => <th key={index} scope="col" className="text-xxs font-normal text-muted-foreground">{cell.date.getDate()}</th>)}</tr></thead><tbody>{row('Me', 'human')}{row(`${slots} worktrees`, 'agent')}</tbody></table></div>
      {cells.some((cell) => cell.elsewhere > 0) && <p className="mt-1 text-xxs text-muted-foreground">With {time(cells.reduce((sum, cell) => sum + cell.elsewhere, 0))} in other enclaves.</p>}
      {foreign.error && <p className="mt-1 text-xxs text-muted-foreground">Hours in other enclaves could not be read.</p>}</details>
  );
}

function Fever({ swe, baseline }: { swe: Swe; baseline?: Baseline }) {
  const [now] = useState(() => Date.now());
  const points = useMemo(() => {
    if (!baseline) return [];
    const merged = new Map<string, number>();
    for (const { id } of baseline.snapshot_json.chain) { const at = mergedAt(history(swe.board.transitions, id, now)); if (at !== null) merged.set(id, at); }
    return fever(baseline.snapshot_json, merged, (at) => workMinutes(baseline.snapshot_json.start, at, baseline.snapshot_json.minutesPerDay), now);
  }, [baseline, swe.board.transitions, now]);
  const last = points.at(-1), high = Math.max(1.2, ...points.map((one) => one.consumed)), x = (done: number) => px(done, [0, 1]);
  const line = (base: number) => `${x(0)},${py(base, high)} ${x(1)},${py(base + 0.6, high)}`;
  const word = last && { green: 'Safe', amber: 'Watch: look at what is still uphill', red: 'Act: cut scope or move the date' }[zone(last)];
  return (
    <Panel title="Fever chart">
      {!last ? <NoSource>Save a baseline. From then on, this shows how much of the project buffer is used up.</NoSource> : <>
        <p className="mb-1 flex items-center gap-2 text-xs"><Badge variant={zone(last) === 'red' ? 'destructive' : zone(last) === 'amber' ? 'outline' : 'secondary'}>{word}</Badge></p>
        <Frame compact label={`${Math.round(last.done * 100)}% of the chain is done, ${Math.round(last.consumed * 100)}% of the buffer is used`} high={high} formatY={(value) => `${Math.round(value * 100)}%`} ticks={[0, 0.5, 1].map((part) => ({ x: x(part), text: `${part * 100}% done` }))}>
          <polygon points={`${x(0)},${py(0, high)} ${x(1)},${py(0, high)} ${line(0.1).split(' ').reverse().join(' ')}`} className="fill-success/20" />
          <polygon points={`${line(0.1)} ${line(0.3).split(' ').reverse().join(' ')}`} className="fill-warning/20" />
          <polygon points={`${line(0.3)} ${x(1)},${py(high, high)} ${x(0)},${py(high, high)}`} className="fill-destructive/20" />
          <polyline fill="none" className="stroke-foreground" strokeWidth={2} points={points.map((one) => `${x(one.done)},${py(one.consumed, high)}`).join(' ')} />
          {points.map((one) => <circle key={one.at} cx={x(one.done)} cy={py(one.consumed, high)} r={one === last ? 7 : 4} className="fill-foreground stroke-background" strokeWidth={2}><title>{`${new Date(one.at).toLocaleDateString()}: ${Math.round(one.done * 100)}% done, ${Math.round(one.consumed * 100)}% of the buffer`}</title></circle>)}
        </Frame>
        <p className="text-xs">{Math.round(last.done * 100)}% of the chain is done, {Math.round(last.consumed * 100)}% of the buffer is used.</p></>}
    </Panel>
  );
}

function Links({ swe, id }: { swe: Swe; id: string }) {
  const [from, setFrom] = useState(''), [type, setType] = useState<Relation>('FS'), [lag, setLag] = useState(0);
  const name = (one: string) => swe.board.packages.find((each) => each.package_id === one)?.title ?? '';
  const own = swe.board.links.filter((link) => link.successor_id === id || link.predecessor_id === id);
  return (
    <Panel title="Links">
      <ul className="mb-3 space-y-1 text-xs">{own.map((link) => <li key={link.link_id} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{link.successor_id === id ? `After ${name(link.predecessor_id)}` : `Before ${name(link.successor_id)}`}</span>
        <Badge variant="outline">{link.relation_type}{link.lag_minutes ? ` ${link.lag_minutes > 0 ? '+' : '−'}${time(Math.abs(link.lag_minutes))}` : ''}</Badge><ConfirmDelete itemName={`${name(link.predecessor_id)} to ${name(link.successor_id)}`} itemLabel="link" onDelete={() => void swe.remove('links', link.link_id)} /></li>)}</ul>
      <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void swe.run(() => sweApi.saveLink(swe.scope, randomUuid(), { predecessor_id: from, successor_id: id, relation_type: type, lag_minutes: lag })).then((saved) => saved && setFrom('')); }}>
        <Choice layout="stacked" label="After" value={from || undefined} onChange={setFrom} placeholder="Package" options={swe.board.packages.filter((one) => one.package_id !== id).map((one) => ({ value: one.package_id, label: `${one.wbs_code} ${one.title}` }))} />
        <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Kind" value={type} onChange={(value) => setType(value as Relation)} options={RELATIONS} /><Field layout="stacked" label="Lag in minutes" hint="Below zero: a lead."><Input type="number" step={1} value={lag} onChange={(event) => setLag(Math.round(Number(event.target.value)))} /></Field></div>
        <Button type="submit" size="sm" variant="outline" disabled={!from}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Add link</Button>
      </form>
    </Panel>
  );
}

function Settings({ swe }: { swe: Swe }) {
  const { start, minutesPerDay, slots } = swe.choice;
  return <Panel title="Calendar"><div className="space-y-2">
    <Field layout="stacked" label="Start"><Input type="date" value={start} onChange={(event) => event.target.value && swe.choose({ start: event.target.value })} /></Field>
    <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Work on a day" value={String(minutesPerDay)} onChange={(value) => swe.choose({ minutesPerDay: Number(value) })} options={[...new Set([60, 120, 180, 240, 300, 360, 420, 480, minutesPerDay])].sort((a, b) => a - b).map((one) => ({ value: String(one), label: time(one) }))} />
      <Choice layout="stacked" label="Worktrees at once" value={String(slots)} onChange={(value) => swe.choose({ slots: Number(value) })} options={Array.from({ length: 12 }, (_, index) => String(index + 1))} /></div>
    <p className="text-xxs text-muted-foreground">Monday to Friday.</p></div></Panel>;
}

function Canvas({ swe, mode, selected, pick }: { swe: Swe; mode: Mode; selected: string | null; pick: (id: string) => void }) {
  const [form, setForm] = useState<'gantt' | 'network'>('gantt');
  const plan = useMemo(() => schedule(swe.board, swe.leaves, swe.choice, mode), [swe.board, swe.leaves, swe.choice, mode]);
  if (!swe.leaves.length) return <NoPackages />;
  if (plan.network.cyclic.length) return <Alert variant="destructive"><AlertDescription>These packages wait for each other, so there is no schedule: {plan.network.cyclic.map((id) => swe.leaves.find((one) => one.package_id === id)?.title).join(', ')}. Remove one of their links.</AlertDescription></Alert>;
  const finish = plan.placement.finish + (mode === 'chain' ? plan.chain?.projectBuffer ?? 0 : 0);
  return <>
    <div className="flex flex-wrap items-center justify-between gap-2"><p className="text-sm">Ends on <strong>{day(dateAfter(swe.choice.start, finish, swe.choice.minutesPerDay))}</strong> after {time(finish)} of work{mode === 'chain' && plan.chain ? `, ${time(plan.chain.projectBuffer)} of it buffer` : ''}.</p>
      <Segments label="Form" value={form} onChange={setForm} options={[['gantt', 'Timeline'], ['network', 'Numbers']]} /></div>
    {form === 'gantt' ? <Gantt swe={swe} plan={plan} mode={mode} baseline={swe.board.baselines[0]} selected={selected} pick={pick} />
      : <Panel title="Precedence network" bodyClassName="p-0"><Table><TableHeader><TableRow>{['Package', 'ES', 'Duration', 'EF', 'LS', 'LF', 'Total float', 'Free float'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
        <TableBody>{plan.network.order.map((id) => { const times = plan.network.times.get(id)!; return <TableRow key={id} onClick={() => pick(id)} className="cursor-pointer"><TableCell className={cn(times.critical && 'font-medium text-destructive')}>{swe.leaves.find((one) => one.package_id === id)?.title}</TableCell>{[times.es, times.duration, times.ef, times.ls, times.lf, times.totalFloat, times.freeFloat].map((n, index) => <TableCell key={index} className="tabular-nums">{time(n)}</TableCell>)}</TableRow>; })}</TableBody></Table></Panel>}
    <Heatmap swe={swe} plan={plan} />
    {mode === 'chain' && plan.chain && plan.chain.feeding.length > 0 && <Panel title="Feeding buffers"><ul className="space-y-1 text-xs">{plan.chain.feeding.map((one) => { const name = (id: string) => swe.leaves.find((each) => each.package_id === id)?.title; return <li key={`${one.after} ${one.before}`}>{time(one.size)} between {name(one.after)} and {name(one.before)}</li>; })}</ul></Panel>}
  </>;
}

export function SweScheduleCcpmView() {
  const [mode, setMode] = useState<Mode>('cpm');
  const [selected, pick] = useState<string | null>(null);
  return (
    <SweFrame title="Schedule and critical chain" onSelectPackage={pick} lenses={<Segments label="Schedule" value={mode} onChange={setMode} options={MODES} />}
      actions={(swe) => <Button type="button" size="sm" variant="outline" disabled={!swe.leaves.length} onClick={() => {
        const plan = schedule(swe.board, swe.leaves, swe.choice, mode);
        if (!plan.network.cyclic.length) void swe.save('baselines', null, { label: `${swe.choice.release || 'All releases'}, ${new Date().toLocaleDateString()}`, snapshot_json: snapshot(plan, swe.choice) });
      }}><Flag className="mr-1.5 size-3.5" aria-hidden="true" />Save baseline</Button>}
      inspector={(swe) => <Rail swe={swe} mode={mode} selected={selected} />}>
      {(swe) => <Canvas swe={swe} mode={mode} selected={selected} pick={pick} />}
    </SweFrame>
  );
}

function Rail({ swe, mode, selected }: { swe: Swe; mode: Mode; selected: string | null }) {
  const item = swe.leaves.find((one) => one.package_id === selected);
  const times = item && schedule(swe.board, swe.leaves, swe.choice, mode).network.times.get(item.package_id);
  return <>
    {item && times && <><Panel title={item.title} actions={times.critical && <Badge variant="destructive">Critical</Badge>}><FactGrid>
      <Fact label="Earliest start" value={time(times.es)} /><Fact label="Earliest finish" value={time(times.ef)} /><Fact label="Latest start" value={time(times.ls)} /><Fact label="Latest finish" value={time(times.lf)} />
      <Fact label="Duration" value={time(times.duration)} /><Fact label="Total float" value={time(times.totalFloat)} /><Fact label="Free float" value={time(times.freeFloat)} /></FactGrid></Panel><Links swe={swe} id={item.package_id} /></>}
    <Fever swe={swe} baseline={swe.board.baselines[0]} />
    <Settings swe={swe} />
    {swe.board.baselines.length > 0 && <Panel title="Baselines" bodyClassName="p-0"><ul className="divide-y divide-border text-xs">{swe.board.baselines.map((one, index) => <li key={one.baseline_id} className="flex items-center gap-2 px-3 py-1.5"><span className="flex-1 truncate">{one.label}</span>{index === 0 && <Badge variant="secondary">Compared</Badge>}<ConfirmDelete itemName={one.label} itemLabel="baseline" onDelete={() => void swe.remove('baselines', one.baseline_id)} /></li>)}</ul></Panel>}
  </>;
}
