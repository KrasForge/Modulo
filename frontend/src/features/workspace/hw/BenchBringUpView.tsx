import { useEffect, useMemo, useState } from 'react';
import { Bug, Plus, Trash2 } from 'lucide-react';
import { ElectronicsLabView } from '@/packs/electronics/ElectronicsWorkbenchViews';
import { Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea } from '@/ui';
import { TaskAgentButton } from '../../praxis/TaskAgentButton';
import { nextRevision } from '../electronicsOps';
import { HobbyKitView } from '../HobbyKitView';
import type { WorkspaceViewProps } from '../plugins/types';
import { Choice, ConfirmDelete, EmptyPanel, Field, Metric, MetricRow, Panel } from '../viewkit';
import { Segments } from '../swe/SweFrame';
import { BenchDspView } from './BenchDspView';
import { BenchInstrumentsView } from './BenchInstrumentsView';
import { nextSerial, protocolOf, yieldOf } from './bench';
import { day, OUTCOMES, seen, wanted } from './format';
import { HwFrame } from './HwFrame';
import { SEVERITIES, type BenchRun, type HwErratum, type Step } from './hwApi';
import { Verdict } from './ui';
import type { Hw } from './useHw';
import { useLens } from './useLens';

const LENSES = [
  ['runs', 'Runs'],
  ['log', 'Lab log'],
  ['instruments', 'Waveforms'],
  ['dsp', 'DSP'],
  ['audio-dsp', 'Audio DSP'],
] as const;

function StepForm({ step, change, remove, fail, erratum }: { step: Step; change: (step: Step) => void; remove: () => void; fail: () => void; erratum?: HwErratum }) {
  const [editing, setEditing] = useState(false), numeric = typeof step.expected === 'number';
  const [text, setText] = useState(numeric ? String(step.observed ?? '') : step.observed_text ?? '');
  const commit = () => {
    if (!numeric) { if (text !== (step.observed_text ?? '')) change({ ...step, observed_text: text }); return; }
    const value = text.trim() === '' ? null : Number(text.replace(',', '.'));
    if (value !== (step.observed ?? null) && (value === null || Number.isFinite(value))) change({ ...step, observed: value });
  };
  return (
    <li className="space-y-1.5 px-3 py-2">
      <div className="flex items-center gap-2 text-sm"><Verdict state={step.outcome ?? 'open'} hideText /><button type="button" className="min-w-0 flex-1 truncate text-left hover:underline" aria-expanded={editing} onClick={() => setEditing(!editing)}>{step.name}</button>
        <span className="text-xs tabular-nums text-muted-foreground">{wanted(step)}</span>
        <Input aria-label={`Observed: ${step.name}`} className="h-8 w-24 text-xs" inputMode={numeric ? 'decimal' : 'text'} value={text} onChange={(event) => setText(event.target.value)} onBlur={commit} onKeyDown={(event) => event.key === 'Enter' && commit()} /></div>
      {step.outcome === 'fail' && (erratum ? <p className="pl-5 text-xs text-muted-foreground">Erratum: {erratum.title}</p> : <Button type="button" size="sm" variant="outline" className="ml-5" onClick={fail}><Bug className="mr-1.5 size-3.5" aria-hidden="true" />Make it an erratum</Button>)}
      {editing && <div className="grid grid-cols-2 gap-2 rounded-md bg-muted/30 p-2">
        <Field layout="stacked" label="Step"><Input defaultValue={step.name} onBlur={(event) => event.target.value.trim() && event.target.value !== step.name && change({ ...step, name: event.target.value.trim() })} /></Field>
        <Choice layout="stacked" label="Compared as" value={numeric ? step.limit ?? 'around' : 'text'} onChange={(value) => change(value === 'text' ? { kind: step.kind, name: step.name, expected_text: 'ok', observed_text: '' } : { ...step, expected: step.expected ?? 0, limit: value as Step['limit'], tolerance_pct: step.tolerance_pct ?? 3, expected_text: undefined, observed_text: undefined, observed: step.observed ?? null })}
          options={[{ value: 'around', label: 'Value with tolerance' }, { value: 'at_most', label: 'At most' }, { value: 'at_least', label: 'At least' }, { value: 'text', label: 'Text' }]} />
        {numeric ? <>
          <Field layout="stacked" label="Expected"><Input type="number" step="any" defaultValue={step.expected ?? 0} onBlur={(event) => Number(event.target.value) !== step.expected && change({ ...step, expected: Number(event.target.value) })} /></Field>
          <Field layout="stacked" label="Unit"><Input defaultValue={step.unit} onBlur={(event) => event.target.value !== (step.unit ?? '') && change({ ...step, unit: event.target.value })} /></Field>
          {(step.limit ?? 'around') === 'around' && <Field layout="stacked" label="Tolerance in %"><Input type="number" min={0} step="any" defaultValue={step.tolerance_pct} onBlur={(event) => Number(event.target.value) !== step.tolerance_pct && change({ ...step, tolerance_pct: Math.max(0, Number(event.target.value)) })} /></Field>}
        </> : <Field layout="stacked" label="Expected"><Input defaultValue={step.expected_text} onBlur={(event) => event.target.value !== (step.expected_text ?? '') && change({ ...step, expected_text: event.target.value })} /></Field>}
        <Button type="button" size="sm" variant="ghost" className="self-end justify-self-start" onClick={remove}><Trash2 className="mr-1.5 size-3.5" aria-hidden="true" />Remove step</Button>
      </div>}
    </li>
  );
}

function RunPanel({ hw, run }: { hw: Hw; run: BenchRun }) {
  const steps = (next: Step[]) => void hw.save('runs', run.run_id, { steps_json: next });
  const errata = hw.board.errata.filter((one) => one.linked_bench_run_id === run.run_id);
  const titleOf = (step: Step) => `${step.name}: ${seen(step)} instead of ${wanted(step)}`;
  const failed = run.steps_json.filter((step) => step.outcome === 'fail');
  return <>
    <Panel title={`${run.serial}, rev ${run.revision}`} bodyClassName="p-0" actions={<><Verdict state={run.result} text={OUTCOMES[run.result]} /><ConfirmDelete itemName={`${run.serial}, ${day(run.started_at)}`} itemLabel="run" onDelete={() => void hw.remove('runs', run.run_id)} /></>}>
      <ul className="divide-y divide-border">{run.steps_json.map((step, index) => <StepForm key={`${index} ${step.name} ${step.limit} ${typeof step.expected}`} step={step} erratum={errata.find((one) => one.title === titleOf(step))} change={(next) => steps(run.steps_json.map((one, i) => (i === index ? next : one)))} remove={() => steps(run.steps_json.filter((_, i) => i !== index))}
        fail={() => void hw.save('errata', null, { board: hw.system.name, found_in_rev: run.revision, target_fix_rev: nextRevision(run.revision), title: titleOf(step), linked_bench_run_id: run.run_id })} />)}</ul>
      <div className="flex items-center justify-between border-t border-border px-3 py-2"><Button type="button" size="sm" variant="ghost" onClick={() => steps([...run.steps_json, { kind: 'other', name: 'New step', expected: 0, tolerance_pct: 3, unit: 'V', observed: null }])}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Step</Button>
        {failed.length > 0 && <TaskAgentButton source="hw" id={hw.system.system_id} enclave={hw.choice.enclave} caption="Ask an agent" title={`Find likely causes for the failed bring-up of ${hw.system.name} rev ${run.revision}, board ${run.serial}.`}
          details={['Steps in order, with what was expected and what was measured:', ...run.steps_json.map((step) => `- ${step.name}: expected ${wanted(step)}, observed ${seen(step) || 'not measured'} (${step.outcome ?? 'open'})`), run.notes && `Notes: ${run.notes}`, 'Name the next measurements that tell the causes apart, in the order in which they are safe for the board.'].filter(Boolean).join('\n')} />}</div>
    </Panel>
    <Panel title="Notes"><Textarea key={run.run_id} aria-label="Notes" defaultValue={run.notes} rows={3} onBlur={(event) => event.target.value !== run.notes && void hw.save('runs', run.run_id, { notes: event.target.value })} /></Panel>
  </>;
}

function Errata({ hw }: { hw: Hw }) {
  const shown = hw.board.errata.filter((one) => one.found_in_rev === hw.revision);
  if (!shown.length) return null;
  return <Panel title={`Errata of rev ${hw.revision}`} bodyClassName="p-0"><ul className="divide-y divide-border">{shown.map((one) => <li key={one.erratum_id} className="space-y-2 px-3 py-2 text-sm">
    <div className="flex items-start gap-2"><span className="min-w-0 flex-1">{one.title}</span><Badge variant={one.severity === 'critical_respin' ? 'destructive' : 'outline'}>{SEVERITIES[one.severity]}</Badge><ConfirmDelete itemName={one.title} itemLabel="erratum" onDelete={() => void hw.remove('errata', one.erratum_id)} /></div>
    <Input aria-label={`Bodge for ${one.title}`} placeholder="What to change on the bench" className="h-8 text-xs" defaultValue={one.bench_bodge_notes} onBlur={(event) => event.target.value !== one.bench_bodge_notes && void hw.save('errata', one.erratum_id, { bench_bodge_notes: event.target.value })} />
    <p className="text-xs text-muted-foreground">Fix in rev {one.target_fix_rev}: {one.fix_verified_in_cad ? 'verified in CAD' : 'not verified in CAD yet'}</p></li>)}</ul></Panel>;
}

function Runs({ hw, selected, pick }: { hw: Hw; selected: string | null; pick: (id: string) => void }) {
  const runs = useMemo(() => hw.board.runs.filter((one) => one.revision === hw.revision), [hw.board.runs, hw.revision]);
  const { newest, passed, failed, firstPass } = yieldOf(runs), names = [...new Set(newest.flatMap((one) => one.steps_json.map((step) => step.name)))];
  if (!runs.length) return <EmptyPanel size="page" title={`No bench runs of rev ${hw.revision}`} description="A run takes one board through the steps in a safe order, from the visual check to the loopback. Each value is compared with its limit." />;
  return <>
    <MetricRow className="xl:grid-cols-4"><Metric label="Boards" value={newest.length} detail={`${newest.length - passed - failed} still open`} /><Metric label="Passed" value={passed} tone={passed ? 'success' : 'default'} /><Metric label="Failed" value={failed} tone={failed ? 'danger' : 'default'} />
      <Metric label="Passed at first" value={firstPass === null ? '—' : `${Math.round(firstPass * 100)} %`} detail="of finished boards" /></MetricRow>
    <Panel title="Boards and steps" bodyClassName="overflow-x-auto p-0"><Table><TableHeader><TableRow><TableHead>Board</TableHead>{names.map((name) => <TableHead key={name} className="whitespace-normal text-xs">{name}</TableHead>)}<TableHead>Result</TableHead></TableRow></TableHeader>
      <TableBody>{newest.map((one) => <TableRow key={one.run_id} className={cn(selected === one.run_id && 'bg-primary/10')}><TableCell><button type="button" className="whitespace-nowrap font-medium hover:underline" onClick={() => pick(one.run_id)}>{one.serial}</button></TableCell>
        {names.map((name) => { const step = one.steps_json.find((each) => each.name === name); return <TableCell key={name}>{step ? <Verdict state={step.outcome ?? 'open'} text={seen(step) || '—'} className={cn('tabular-nums', step.outcome === 'fail' && 'font-medium text-destructive')} /> : null}</TableCell>; })}
        <TableCell><Verdict state={one.result} text={OUTCOMES[one.result]} /></TableCell></TableRow>)}</TableBody></Table></Panel>
    {runs.length > newest.length && <Panel title="Earlier runs" bodyClassName="p-0"><ul className="divide-y divide-border text-sm">{runs.filter((one) => !newest.includes(one)).map((one) => <li key={one.run_id} className="flex items-center gap-3 px-3 py-1.5"><button type="button" className="flex-1 text-left hover:underline" onClick={() => pick(one.run_id)}>{one.serial}</button><span className="text-xs text-muted-foreground">{day(one.started_at)}</span><Verdict state={one.result} text={OUTCOMES[one.result]} /></li>)}</ul></Panel>}
  </>;
}

function NewRun({ hw, onCreated }: { hw: Hw; onCreated: (id: string) => void }) {
  const next = nextSerial(hw.board.runs), [serial, setSerial] = useState(next);
  useEffect(() => setSerial(next), [next]);
  return <form className="flex items-center gap-1" onSubmit={(event) => { event.preventDefault(); void hw.save('runs', null, { revision: hw.revision, serial: serial.trim(), steps_json: protocolOf(hw.board.runs) }).then((id) => id && onCreated(id)); }}>
    <Input aria-label="Serial number" className="h-8 w-24 text-xs" value={serial} onChange={(event) => setSerial(event.target.value)} /><Button type="submit" size="sm" disabled={!serial.trim()}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Start run</Button></form>;
}

export function BenchBringUpView(props?: Partial<WorkspaceViewProps>) {
  const [lens, setLens] = useLens(LENSES);
  const [selected, pick] = useState<string | null>(null);
  const full =
    lens === 'log' ? (
      <ElectronicsLabView />
    ) : lens === 'instruments' ? (
      <BenchInstrumentsView />
    ) : lens === 'dsp' ? (
      <BenchDspView {...(props as WorkspaceViewProps)} />
    ) : lens === 'audio-dsp' ? (
      <HobbyKitView kitId="hobby-audio-dsp" navigateView={props?.navigateView ?? (() => {})} />
    ) : undefined;
  return (
    <HwFrame title="Bring-up and V&V runs" lenses={<Segments label="Bring-up" value={lens} onChange={setLens} options={LENSES} />} full={full}
      actions={(hw) => <NewRun hw={hw} onCreated={pick} />} inspector={(hw) => { const run = hw.board.runs.find((one) => one.run_id === selected); return <>{run && <RunPanel key={run.run_id} hw={hw} run={run} />}<Errata hw={hw} /></>; }}>
      {(hw) => <Runs hw={hw} selected={selected} pick={pick} />}
    </HwFrame>
  );
}
