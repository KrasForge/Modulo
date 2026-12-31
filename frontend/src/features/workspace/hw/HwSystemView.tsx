import { useMemo, useState } from 'react';
import { ListTree, Plus, Trash2 } from 'lucide-react';
import { ElectronicsProjectsView } from '@/packs/electronics/ElectronicsWorkbenchViews';
import { Alert, AlertDescription, Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';
import { TimeChart } from '../swe/charts';
import { clauseProblem } from '../swe/structure';
import { Segments } from '../swe/SweFrame';
import { useSource } from '../swe/useSource';
import { Choice, ConfirmDelete, EmptyPanel, Field, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { exact, figure, without } from './format';
import { HwBoardsView } from './HwBoardsView';
import { HwFabView } from './HwFabView';
import { HwFrame, UploadButton } from './HwFrame';
import { BLOCK_KINDS, hwApi, STAGE_GATES, type Block, type Budget, type EvidenceKind, type Rollup } from './hwApi';
import { meeting, newest, overlaps, rtlDsm, sheetsDsm, treeOf, trendOf, type Dsm, type Netlist } from './system';
import type { Hw } from './useHw';
import { stampOf, useEvidence } from './useEvidence';
import { useLens } from './useLens';
import { Verdict } from './ui';

const LENSES = [
  ['tree', 'Product tree'],
  ['budgets', 'Budgets'],
  ['interfaces', 'Interfaces'],
  ['projects', 'Projects'],
  ['boards', 'PCB revisions'],
  ['fab', 'Fab & BOM'],
] as const;
/** The metrics that a block may have a budget for, with their units. */
const METRICS: Record<string, [string, string]> = {
  current_ma: ['Current', 'mA'], power_mw: ['Power', 'mW'], junction_c: ['Junction temperature', '°C'], droop_mv: ['Supply droop', 'mV'], area_mm2: ['Board area', 'mm²'], area_um2: ['Die area', 'µm²'], cost_eur: ['Cost', '€'],
  lut: ['LUT', ''], ff: ['Flip-flops', ''], bram: ['Block RAM', ''], dsp: ['DSP', ''], io: ['Pins', ''], fmax_mhz: ['Clock', 'MHz'], slack_ns: ['Slack', 'ns'], jitter_ps: ['Jitter', 'ps'],
};
const metricName = (id: string) => METRICS[id]?.[0] ?? id;
const sheetName = (name: string) => name.replace(/^\/|\/$/g, '') || 'Top sheet';
const hex = (value: number) => `0x${value.toString(16).toUpperCase().padStart(8, '0')}`;
const nullable = (text: string) => (text.trim() === '' || !Number.isFinite(Number(text)) ? null : Number(text));

function BudgetRow({ budget, change, remove }: { budget: Budget; change: (next: Budget) => void; remove: () => void }) {
  return <li className="space-y-1 rounded-md bg-muted/30 p-2"><div className="flex items-center gap-1 text-xs"><span className="flex-1 font-medium">{metricName(budget.metric)}{budget.unit && ` in ${budget.unit}`}</span><Button type="button" size="icon" variant="ghost" className="size-7" aria-label={`Remove ${metricName(budget.metric)}`} onClick={remove}><Trash2 className="size-3.5" aria-hidden="true" /></Button></div>
    <div className="grid grid-cols-4 gap-1">{([['allocated', 'Given'], ['estimated', 'Estimate'], ['measured', 'Measured'], ['hard_max', 'Limit']] as const).map(([key, name]) => <label key={key} className="text-xxs text-muted-foreground">{name}<Input className="h-8 px-1.5 text-xs" inputMode="decimal" defaultValue={budget[key] ?? ''} onBlur={(event) => { const value = nullable(event.target.value.replace(',', '.')); if (value !== budget[key]) change({ ...budget, [key]: value }); }} /></label>)}</div></li>;
}

function BlockEditor({ hw, block, onGone }: { hw: Hw; block: Block; onGone: () => void }) {
  const [draft, setDraft] = useState(block), set = <K extends keyof Block>(key: K, value: Block[K]) => setDraft((now) => ({ ...now, [key]: value }));
  const text = (key: 'code' | 'name' | 'voltage_domain' | 'clock_domain' | 'rdl_or_sheet_path') => ({ value: draft[key], onChange: (event: { target: { value: string } }) => set(key, event.target.value) });
  const [base, setBase] = useState(block.address_base === null ? '' : hex(block.address_base)), [size, setSize] = useState(block.address_size === null ? '' : hex(block.address_size));
  const save = () => {
    void hw.save('blocks', block.block_id, { ...without(draft, 'block_id', 'tpm_budgets_json'), code: draft.code.toUpperCase(), address_base: nullable(base), address_size: nullable(size), clauses_json: draft.clauses_json.filter((one) => one.text.trim()) });
  };
  const budgets = (next: Budget[]) => void hw.save('blocks', block.block_id, { tpm_budgets_json: next });
  const nextClause = `REQ-${String(Math.max(0, ...draft.clauses_json.map((one) => Number(/(\d+)$/.exec(one.id)?.[1] ?? 0))) + 1).padStart(3, '0')}`;
  const kindOf = (file: File): EvidenceKind | null => (/\.(vhdl?|s?v)$/i.test(file.name) ? 'rtl' : /\.rdl$/i.test(file.name) ? 'rdl' : /\.(rs|h|hpp|svh)$/i.test(file.name) ? 'regmap' : null);
  return <>
    <Panel title={`${block.code} ${block.name}`} actions={<ConfirmDelete itemName={`${block.name} and everything below it`} itemLabel="block" onDelete={() => void hw.remove('blocks', block.block_id).then((gone) => gone && onGone())} />}>
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); save(); }}>
        <div className="grid grid-cols-3 gap-2"><Field layout="stacked" label="Code"><Input required {...text('code')} /></Field><Field layout="stacked" label="Name" className="col-span-2"><Input required {...text('name')} /></Field></div>
        <div className="grid grid-cols-2 gap-2">
          <Choice layout="stacked" label="Kind" value={draft.block_kind} onChange={(value) => set('block_kind', value as Block['block_kind'])} options={Object.entries(BLOCK_KINDS).map(([value, label]) => ({ value, label }))} />
          <Choice layout="stacked" label="Stage" value={draft.stage_gate} onChange={(value) => set('stage_gate', value as Block['stage_gate'])} options={Object.entries(STAGE_GATES).map(([value, label]) => ({ value, label }))} />
          <Choice layout="stacked" label="Part of" clearable value={draft.parent_id ?? undefined} onChange={(value) => set('parent_id', value || null)} options={hw.board.blocks.filter((one) => one.block_id !== block.block_id).map((one) => ({ value: one.block_id, label: `${one.code} ${one.name}` }))} />
          <Field layout="stacked" label="Pins"><Input type="number" min={0} value={draft.pin_budget ?? ''} onChange={(event) => set('pin_budget', nullable(event.target.value))} /></Field>
          <Field layout="stacked" label="Voltage"><Input placeholder="3V3" {...text('voltage_domain')} /></Field><Field layout="stacked" label="Clock"><Input placeholder="clk_100" {...text('clock_domain')} /></Field>
          <Field layout="stacked" label="Address"><Input placeholder="0x40000000" value={base} onChange={(event) => setBase(event.target.value)} /></Field><Field layout="stacked" label="Size"><Input placeholder="0x1000" value={size} onChange={(event) => setSize(event.target.value)} /></Field></div>
        <Field layout="stacked" label="Sheet, register map or source" hint="The name of a sheet, or a path in the repository."><Input {...text('rdl_or_sheet_path')} /></Field>
        <fieldset className="space-y-2"><legend className="text-xs font-medium text-muted-foreground">Requirements</legend>{draft.clauses_json.map((clause, index) => { const problem = clause.text.trim() ? clauseProblem(clause.text) : null; return <div key={clause.id}>
          <Input aria-label={clause.id} className="h-8 text-xs" value={clause.text} placeholder="WHEN … the block SHALL …" onChange={(event) => set('clauses_json', draft.clauses_json.map((one, i) => (i === index ? { ...one, text: event.target.value } : one)))} />{problem && <p className="mt-0.5 text-xxs text-warning">{problem}</p>}</div>; })}
          <Button type="button" size="sm" variant="ghost" onClick={() => set('clauses_json', [...draft.clauses_json, { id: nextClause, text: '' }])}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Requirement</Button></fieldset>
        <div className="flex flex-wrap items-center gap-2"><Button type="submit" size="sm">Save</Button>
          <TaskAgentButton source="hw" id={block.block_id} enclave={hw.choice.enclave} caption="Ask an agent" title={`Review the block ${block.name} of ${hw.system.name}.`} details={[`Block ${block.code}, ${BLOCK_KINDS[block.block_kind]}, voltage ${block.voltage_domain || 'not given'}, clock ${block.clock_domain || 'not given'}.`, hw.system.repo && `Source: https://github.com/${hw.system.repo} ${block.rdl_or_sheet_path}`, ...block.clauses_json.map((one) => `- ${one.id}: ${one.text}`), 'Name requirements that the design does not meet or that nobody can test.'].filter(Boolean).join('\n')} /></div>
      </form></Panel>
    <Panel title="Budgets"><ul className="space-y-2">{block.tpm_budgets_json.map((one, index) => <BudgetRow key={`${one.metric} ${JSON.stringify(one)}`} budget={one} change={(next) => budgets(block.tpm_budgets_json.map((each, i) => (i === index ? next : each)))} remove={() => budgets(block.tpm_budgets_json.filter((_, i) => i !== index))} />)}</ul>
      <div className="mt-2"><Choice layout="stacked" label="Add a budget" value={undefined} placeholder="Metric" onChange={(metric) => budgets([...block.tpm_budgets_json, { metric, unit: METRICS[metric][1], allocated: null, estimated: null, measured: null, hard_max: null }])} options={Object.entries(METRICS).filter(([id]) => !block.tpm_budgets_json.some((one) => one.metric === id)).map(([value, [label]]) => ({ value, label }))} /></div></Panel>
    <Panel title="Reports on this block"><ul className="mb-2 space-y-1 text-xs">{newest(hw.board.evidence.filter((one) => one.block_id === block.block_id && one.revision === hw.revision)).map((one) => <li key={one.evidence_id} className="flex gap-2"><span className="min-w-0 flex-1 truncate">{one.name}</span><Verdict state={one.result} /></li>)}</ul>
      <div className="flex flex-wrap gap-2">{([['timing', 'Timing'], ['formal', 'Proof'], ['physics', 'Physics'], ['physical', 'Layout']] as const).map(([kind, label]) => <UploadButton key={kind} hw={hw} kind={kind} label={label} block={block.block_id} />)}<UploadButton hw={hw} kind={kindOf} label="Source" block={block.block_id} /></div></Panel>
  </>;
}

function Tree({ hw, selected, pick }: { hw: Hw; selected: string | null; pick: (id: string) => void }) {
  const rows = treeOf(hw.board.blocks), clashes = overlaps(hw.board.blocks), over = new Set(hw.board.rollup.filter((one) => one.over).map((one) => one.block_id));
  if (!rows.length) return <EmptyPanel size="page" icon={ListTree} title="No blocks yet" description="Start with the whole system. Then add its boards, supplies, logic and firmware below it." />;
  return <>
    {clashes.length > 0 && <Alert variant="destructive"><AlertDescription>Addresses overlap: {clashes.map(([a, b]) => `${a.code} and ${b.code}`).join(', ')}.</AlertDescription></Alert>}
    <Panel title="Product tree" bodyClassName="overflow-x-auto p-0"><Table><TableHeader><TableRow>{['Block', 'Kind', 'Voltage', 'Clock', 'Address', 'Requirements', 'Budget', 'Stage'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
      <TableBody>{rows.map(({ block, depth }) => <TableRow key={block.block_id} className={cn(selected === block.block_id && 'bg-primary/10')}><TableCell style={{ paddingLeft: `${0.5 + depth * 1.25}rem` }}><button type="button" className="whitespace-nowrap text-left hover:underline" onClick={() => pick(block.block_id)}><span className="font-medium">{block.code}</span> {block.name}</button></TableCell>
        <TableCell className="whitespace-nowrap text-xs">{BLOCK_KINDS[block.block_kind]}</TableCell><TableCell className="text-xs">{block.voltage_domain || '—'}</TableCell><TableCell className="text-xs">{block.clock_domain || '—'}</TableCell><TableCell className="font-mono text-xxs">{block.address_base === null ? '—' : hex(block.address_base)}</TableCell><TableCell className="tabular-nums">{block.clauses_json.length || '—'}</TableCell>
        <TableCell>{over.has(block.block_id) ? <Verdict state="fail" text="Over" /> : hw.board.rollup.some((one) => one.block_id === block.block_id && one.allocated !== null) ? <Verdict state="pass" text="Within" /> : <span className="text-xs text-muted-foreground">None</span>}</TableCell><TableCell className="whitespace-nowrap text-xs">{STAGE_GATES[block.stage_gate]}</TableCell></TableRow>)}</TableBody></Table></Panel></>;
}

function Budgets({ hw, pick }: { hw: Hw; pick: (id: string) => void }) {
  const metrics = [...new Set(hw.board.rollup.map((one) => one.metric))], bad = new Set(hw.board.rollup.filter((one) => one.over).map((one) => one.metric));
  const [chosen, choose] = useState<string>(), metric = chosen && metrics.includes(chosen) ? chosen : metrics.find((one) => bad.has(one)) ?? metrics[0];
  if (!metric) return <EmptyPanel size="page" title="No budgets yet" description="Give a block a budget in the product tree. Its parts add up to what their parent needs." />;
  const rows = treeOf(hw.board.blocks).flatMap((placed) => { const row = hw.board.rollup.find((one) => one.block_id === placed.block.block_id && one.metric === metric); return row ? [{ ...placed, row }] : []; });
  const unit = rows[0].row.unit, most = Math.max(...rows.flatMap(({ row }) => [row.current ?? 0, row.allocated ?? 0, row.hard_max ?? 0]), 1e-12), trend = trendOf(hw.board.reviews, rows[0].block.block_id, metric);
  const show = (value: number | null) => (value === null ? '—' : exact(Number(value.toPrecision(6))));
  const source = (row: Rollup) => (row.current === null ? '' : row.from === 'report' ? 'from a report' : row.from === 'parts' ? row.measured ? 'sum of measurements' : 'from its parts' : row.measured ? 'measured' : 'estimated');
  return <>
    <Panel title={`${metricName(metric)}${unit && ` in ${unit}`}`} bodyClassName="overflow-x-auto p-0" actions={<Choice layout="stacked" label="Metric" value={metric} onChange={choose} options={metrics.map((one) => ({ value: one, label: `${metricName(one)}${bad.has(one) ? ' (over)' : ''}` }))} />}>
      <Table><TableHeader><TableRow>{['Block', 'Given', 'Now', 'Limit', 'Margin', 'Share'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{rows.map(({ block, depth, row }) => <TableRow key={block.block_id} className={cn(row.over && 'bg-destructive/10')}>
        <TableCell style={{ paddingLeft: `${0.5 + depth * 1.25}rem` }}><button type="button" className="text-left hover:underline" onClick={() => pick(block.block_id)}>{block.code} {block.name}</button></TableCell><TableCell className="tabular-nums">{show(row.allocated)}</TableCell><TableCell className="tabular-nums"><span className={cn(row.over && 'font-medium text-destructive')}>{show(row.current)}</span><span className="block text-xxs text-muted-foreground">{source(row)}</span></TableCell>
        <TableCell className="tabular-nums">{show(row.hard_max)}</TableCell><TableCell>{row.margin === undefined ? '—' : <Verdict state={row.over ? 'fail' : 'pass'} text={`${show(row.margin)}${typeof row.margin_pct === 'number' ? ` (${Math.round(row.margin_pct)} %)` : ''}`} />}</TableCell>
        <TableCell className="min-w-32"><span className="relative block h-3 rounded-sm bg-muted" aria-hidden="true"><span className={cn('absolute inset-y-0 left-0 rounded-sm', row.over ? 'bg-destructive' : 'bg-primary')} style={{ width: `${Math.max(0, Math.min(100, ((row.current ?? 0) / most) * 100))}%` }} />{row.allocated !== null && <span className="absolute -inset-y-0.5 w-0.5 bg-foreground" style={{ left: `calc(${Math.min(100, (row.allocated / most) * 100)}% - 1px)` }} />}</span></TableCell></TableRow>)}</TableBody></Table>
      <p className="px-3 py-2 text-xs text-muted-foreground">{rows[0].row.rule === 'sum' ? 'The parts add up.' : 'The worst part counts.'} The mark shows what was given.</p></Panel>
    {trend.length > 1 && <Panel title={`${rows[0].block.name} across the gates`}><TimeChart label={`${metricName(metric)} at each gate`} unit={unit || 'count'} x={trend.map((_, index) => index)} formatX={(index) => trend[index]?.name ?? ''} formatY={figure} series={[{ name: metricName(metric), values: trend.map((one) => one.value), strength: 1 }]} /></Panel>}
  </>;
}

function Interfaces({ hw }: { hw: Hw }) {
  const sheet = newest(hw.board.evidence.filter((one) => one.kind === 'netlist' && one.revision === hw.revision))[0];
  const [form, setForm] = useState<'sheets' | 'logic'>(sheet ? 'sheets' : 'logic'), [top, setTop] = useState<string>(), [cell, setCell] = useState<[number, number] | null>(null);
  const netlist = useEvidence<Netlist>(hw, form === 'sheets' ? sheet?.evidence_id : undefined);
  const rtl = useSource(form === 'logic' ? () => hwApi.rtl(hw.choice.enclave, hw.system.system_id, top) : null, `${stampOf(hw)} ${top ?? ''} ${form}`);
  const dsm: Dsm | null = useMemo(() => (form === 'sheets' ? netlist.value && sheetsDsm(netlist.value.summary, hw.board.blocks) : rtl.value && rtlDsm(rtl.value, hw.board.blocks)), [form, netlist.value, rtl.value, hw.board.blocks]);
  const switcher = <><Segments label="Interfaces of" value={form} onChange={(next) => { setForm(next); setCell(null); }} options={[['sheets', 'Schematic'], ['logic', 'Logic']]} />{form === 'sheets' ? <UploadButton hw={hw} kind="netlist" label="Import netlist" accept=".xml" /> : (rtl.value?.matrix.tops.length ?? 0) > 1 && <Choice layout="stacked" label="Top module" value={rtl.value!.matrix.top ?? undefined} onChange={(next) => { setTop(next); setCell(null); }} options={rtl.value!.matrix.tops} />}</>;
  const problem = form === 'sheets' ? !sheet ? 'Import the netlist that KiCad exports as XML.' : netlist.error : rtl.error ?? (rtl.value && !rtl.value.matrix.blocks.length ? 'No module with parts was found. Upload VHDL or Verilog to a block, or name the public repository of the system.' : null);
  const shown = cell && dsm ? meeting(dsm, ...cell) : null, wrong = dsm ? [...dsm.cells.values()].filter((one) => one.mismatch).length : 0;
  return <><Panel title="Interfaces between the blocks" actions={switcher} bodyClassName="overflow-x-auto">
    {problem ? <NoSource>{problem}</NoSource> : !dsm ? <NoSource>Loading…</NoSource> : <>
      <p className="mb-2 text-xs"><Verdict state={wrong ? 'fail' : 'pass'} text={wrong ? `${wrong} signal${wrong === 1 ? '' : 's'} between two voltages` : 'No signal between two known voltages'} /></p>
      <table className="border-collapse text-xs"><thead><tr><th /><th />{dsm.names.map((_, index) => <th key={index} scope="col" className="w-16 font-normal text-muted-foreground">{index + 1}</th>)}</tr></thead><tbody>{dsm.names.map((name, a) => <tr key={name}><td className="pr-1 text-right text-muted-foreground">{a + 1}</td><th scope="row" className="max-w-56 truncate pr-2 text-left font-normal" title={dsm.notes[a]}>{sheetName(name)}</th>
        {dsm.names.map((other, b) => { const one = a === b ? undefined : meeting(dsm, a, b), words = one && [one.mismatch && 'VLS', one.cdc.length && 'CDC', (one.bus.length || one.signal.length) && `${one.bus.length + one.signal.length}`, one.power.length && 'PWR'].filter(Boolean);
          return <td key={b} className={cn('h-9 border border-border p-0 text-center', a === b && 'bg-muted', one?.mismatch ? 'bg-destructive/25' : one?.cdc.length ? 'bg-warning/20' : one && 'bg-primary/10')}>{one && <button type="button" aria-label={`${sheetName(name)} and ${sheetName(other)}: ${words!.join(', ')}`} aria-pressed={cell?.[0] === a && cell[1] === b} className="size-full min-w-16 px-1 text-xxs hover:bg-muted/60" onClick={() => setCell([a, b])}>{words!.join(' · ')}</button>}</td>; })}</tr>)}</tbody></table>
      <p className="mt-2 text-xxs text-muted-foreground">PWR: shared supply. A number: shared signals. CDC: signals between two clocks. VLS: signals between two voltages.</p></>}</Panel>
    {shown && dsm && <Panel title={`${sheetName(dsm.names[cell![0]])} and ${sheetName(dsm.names[cell![1]])}`}><dl className="space-y-2 text-xs">{shown.mismatch && <div><dt className="font-medium text-destructive">Two voltages</dt><dd>{shown.mismatch}. Check that a level shifter lies between them.</dd></div>}
      {([['cdc', 'Between two clocks'], ['bus', 'Buses'], ['signal', 'Signals'], ['power', 'Supplies']] as const).filter(([key]) => shown[key].length).map(([key, label]) => <div key={key}><dt className="font-medium">{label}</dt><dd className="break-words font-mono text-xxs text-muted-foreground">{shown[key].join(', ')}</dd></div>)}</dl></Panel>}</>;
}

export function HwSystemView() {
  const [lens, setLens] = useLens(LENSES), [selected, pick] = useState<string | null>(null);
  const add = (hw: Hw) => {
    const parent = hw.board.blocks.find((one) => one.block_id === selected), first = !hw.board.blocks.length;
    const numbers = hw.board.blocks.map((one) => Number(/^B(\d+)$/.exec(one.code)?.[1] ?? 0));
    void hw.save('blocks', null, first ? { code: 'SYS', name: hw.system.name, block_kind: 'system' } : { code: `B${Math.max(0, ...numbers) + 1}`, name: 'New block', parent_id: parent?.block_id ?? null }).then((id) => id && pick(id));
  };
  const full =
    lens === 'projects' ? (
      <ElectronicsProjectsView />
    ) : lens === 'boards' ? (
      <HwBoardsView />
    ) : lens === 'fab' ? (
      <HwFabView />
    ) : undefined;
  return (
    <HwFrame title="System, budgets and interfaces" lenses={<Segments label="System" value={lens} onChange={setLens} options={LENSES} />} full={full}
      actions={(hw) => <Button type="button" size="sm" onClick={() => add(hw)}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />{hw.board.blocks.some((one) => one.block_id === selected) ? 'Block below' : 'Block'}</Button>}
      inspector={(hw) => { const block = hw.board.blocks.find((one) => one.block_id === selected); return block ? <BlockEditor key={block.block_id} hw={hw} block={block} onGone={() => pick(null)} /> : <Panel title="Block"><p className="text-xs text-muted-foreground">Choose a block to see its requirements and budgets.</p>{hw.system.repo && <Badge variant="outline" className="mt-2">{hw.system.repo}</Badge>}</Panel>; }}>
      {(hw) => (lens === 'budgets' ? <Budgets hw={hw} pick={pick} /> : lens === 'interfaces' ? <Interfaces hw={hw} /> : <Tree hw={hw} selected={selected} pick={pick} />)}
    </HwFrame>
  );
}
