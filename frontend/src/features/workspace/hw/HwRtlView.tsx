import { useState } from 'react';
import { Badge, Button, cn, Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/ui';
import { HobbyKitView } from '../HobbyKitView';
import type { WorkspaceViewProps } from '../plugins/types';
import { Segments } from '../swe/SweFrame';
import { useSource } from '../swe/useSource';
import { ConfirmDelete, EmptyPanel, Metric, MetricRow, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { day } from './format';
import { HwFrame, UploadButton } from './HwFrame';
import { hwApi, type Evidence, type RegisterField, type Registers } from './hwApi';
import { newest } from './system';
import { sourceNote } from './source';
import { Digest, Verdict } from './ui';
import { stampOf, useEvidence } from './useEvidence';
import type { Hw } from './useHw';
import { useLens } from './useLens';

const LENSES = [['registers', 'Register map'], ['formal', 'Formal proofs'], ['lint', 'RTL checks'], ['designs', 'Designs']] as const;
const hex = (value: number, digits = 2) => `0x${value.toString(16).toUpperCase().padStart(digits, '0')}`;

/** The bits of a register from the highest to the lowest, with what is not used between them. */
function Bits({ fields, width }: { fields: RegisterField[]; width: number }) {
  const cells: { from: number; to: number; field?: RegisterField }[] = [];
  let next = width - 1;
  for (const field of [...fields].sort((a, b) => b.high - a.high)) { if (field.high < next) cells.push({ from: next, to: field.high + 1 }); cells.push({ from: field.high, to: field.low, field }); next = field.low - 1; }
  if (next >= 0) cells.push({ from: next, to: 0 });
  return <div className="flex min-w-96 text-xxs">{cells.map(({ from, to, field }) => <div key={from} style={{ flexGrow: Math.sqrt(from - to + 1) }} className={cn('min-w-10 basis-0 truncate border border-border px-1 py-0.5 text-center', field ? 'bg-primary/10' : 'text-muted-foreground')} title={field ? `${field.name}, ${field.access}, reset ${hex(field.reset)}` : 'Not used'}><span className="block text-muted-foreground">{from === to ? from : `${from}:${to}`}</span>{field ? field.name : '–'}</div>)}</div>;
}

const REASONS: Record<string, string> = { made_from_another_map: 'made from another version of the map', not_in_the_map: 'not in the map', missing: 'missing in the file', other_value: 'another value' };
function RegisterMaps({ said }: { said: Registers }) {
  if (!said.maps.length) return <EmptyPanel size="page" title="No register map" description="Import a SystemRDL file and the files that were generated from it. They are also found in the public repository of the system." />;
  return <>{said.maps.map(({ file, map, files }) => <Panel key={file} title={map.map} bodyClassName="p-0"><div className="space-y-1 border-b border-border px-3 py-2 text-xs"><p>{file}, base {hex(map.base, 8)} <Digest sha256={map.sha256} /></p>
    {files.length ? <ul className="space-y-1">{files.map((one) => <li key={one.file}><Verdict state={one.drifts.length ? 'fail' : 'pass'} text={one.drifts.length ? `409 ArtifactDrift: ${one.file}` : `${one.file} is current`} />{one.drifts.length > 0 && <ul className="pl-5 text-muted-foreground">{one.drifts.slice(0, 8).map((drift) => <li key={drift.name}><code>{drift.name}</code>: {REASONS[drift.reason] ?? drift.reason}{drift.reason === 'other_value' && `, ${drift.found} instead of ${drift.wanted}`}</li>)}{one.drifts.length > 8 && <li>and {one.drifts.length - 8} more</li>}</ul>}</li>)}</ul> : <p className="text-muted-foreground">No generated file was found for it.</p>}</div>
    <div className="overflow-x-auto"><Table><TableHeader><TableRow><TableHead>Offset</TableHead><TableHead>Register</TableHead><TableHead>Bits</TableHead></TableRow></TableHeader><TableBody>{map.registers.map((one) => <TableRow key={one.name}><TableCell className="font-mono text-xs">{hex(one.offset, 4)}</TableCell><TableCell className="font-medium">{one.name}</TableCell><TableCell><Bits fields={one.fields} width={one.width} /></TableCell></TableRow>)}</TableBody></Table></div></Panel>)}
    {said.orphans.length > 0 && <p className="text-xs text-muted-foreground">Without a map: {said.orphans.join(', ')}</p>}</>;
}

interface Formal { verdict: 'PROVEN' | 'VACUOUS_PASS_BLOCKED' | 'COUNTEREXAMPLE' | 'NOT_FINISHED'; unbounded?: boolean; reason?: string; properties: { name: string; verdict: string; text?: string }[] }
const VERDICTS: Record<Formal['verdict'], ['pass' | 'fail' | 'warn', string]> = { PROVEN: ['pass', 'Proven, covers reached'], VACUOUS_PASS_BLOCKED: ['fail', 'VACUOUS_PASS_BLOCKED'], COUNTEREXAMPLE: ['fail', 'Counterexample'], NOT_FINISHED: ['fail', 'Not finished'] };
const PROPERTY: Record<string, ['pass' | 'fail' | 'open', string]> = { COVER_WITNESSED: ['pass', 'Cover reached'], PROVEN: ['pass', 'Proven'], VACUOUS_PASS_BLOCKED: ['fail', 'Cover not reached'], COUNTEREXAMPLE: ['fail', 'Counterexample'] };

function Proof({ hw, item }: { hw: Hw; item: Evidence<Formal> }) {
  const { value } = useEvidence<Formal>(hw, item.evidence_id), [state, text] = VERDICTS[item.summary.verdict];
  return <Panel title={item.name} actions={<><Verdict state={state} text={text} /><ConfirmDelete itemName={item.name} itemLabel="proof" onDelete={() => void hw.remove('evidence', item.evidence_id)} /></>}>
    <p className="mb-2 text-xs text-muted-foreground">{item.summary.verdict === 'VACUOUS_PASS_BLOCKED' ? item.summary.reason === 'no_cover_statement' ? 'The asserts passed, but there is no cover statement. Nothing shows that they were ever tested.' : 'The asserts passed, but a cover was never reached. They may hold only because nothing happens.' : item.summary.verdict === 'PROVEN' ? item.summary.unbounded ? 'By induction, for any number of clocks.' : 'Only for a limited number of clocks.' : ''} {item.tool}, {day(item.created_at)} <Digest sha256={item.sha256} /></p>
    {value && value.summary.properties.length > 0 && <ul className="space-y-1 text-xs">{value.summary.properties.map((one, index) => { const [mark, word] = PROPERTY[one.verdict] ?? ['open', one.verdict]; return <li key={index} className="flex gap-3"><Verdict state={mark} text={word} className="w-36" /><code className="min-w-0 break-words">{one.name}</code></li>; })}</ul>}</Panel>;
}

const RULES: Record<string, string> = { comb_loop: 'Combinational loop', latch: 'Latch', fsm_default: 'State machine without a default', cdc: 'Clock crossing without a synchroniser', cdc_synchronised: 'Clock crossing with a synchroniser', async_reset: 'Asynchronous reset', debug_unlock: 'Debug access left open', other: 'Other' };
const HARMLESS = new Set(['cdc_synchronised']);
interface Lint { errors: number; warnings: number; findings: { rule: string; severity: string; place: string; text: string }[] }

function Checks({ hw }: { hw: Hw }) {
  const rtl = useSource(() => hwApi.rtl(hw.choice.enclave, hw.system.system_id), stampOf(hw)), log = newest(hw.board.evidence.filter((one) => one.kind === 'lint' && one.revision === hw.revision))[0], lint = useEvidence<Lint>(hw, log?.evidence_id);
  const [rule, setRule] = useState<string | null>(null);
  if (!rtl.value) return <NoSource>{rtl.error ?? 'Reading the source…'}</NoSource>;
  const all = [...(lint.value?.summary.findings ?? []).map((one) => ({ ...one, from: log.tool, sure: true })), ...rtl.value.findings.map((one) => ({ ...one, from: one.module, sure: false }))];
  if (!all.length && !rtl.value.modules) return <EmptyPanel size="page" title="No source" description={`Upload VHDL or Verilog, or the log of Verilator or Yosys. ${sourceNote(rtl.value) ?? ''}`} />;
  const counts = Object.keys(RULES).map((id) => ({ id, count: all.filter((one) => one.rule === id).length })).filter((one) => one.count), shown = rule ? all.filter((one) => one.rule === rule) : all.filter((one) => !HARMLESS.has(one.rule));
  return <><MetricRow className="xl:grid-cols-4"><Metric label="Modules" value={rtl.value.modules} detail={`in ${rtl.value.files} files`} /><Metric label="Tool errors" value={lint.value ? lint.value.summary.errors : '—'} tone={lint.value?.summary.errors ? 'danger' : 'default'} detail={log ? log.tool : 'No log imported'} /><Metric label="Tool warnings" value={lint.value ? lint.value.summary.warnings : '—'} /><Metric label="Candidates" value={rtl.value.findings.filter((one) => !HARMLESS.has(one.rule)).length} detail="from reading the text" /></MetricRow>
    <Panel title="Findings" bodyClassName="p-0"><div className="flex flex-wrap gap-1.5 border-b border-border p-3">{counts.map((one) => <Button key={one.id} type="button" size="sm" variant={rule === one.id ? 'secondary' : 'outline'} aria-pressed={rule === one.id} onClick={() => setRule(rule === one.id ? null : one.id)}>{RULES[one.id]} {one.count}</Button>)}</div>
      <p className="px-3 pt-2 text-xs text-muted-foreground">A candidate comes from patterns in the text and can be wrong. Verilator and Yosys know more.{sourceNote(rtl.value) && ` ${sourceNote(rtl.value)}`}</p>
      {shown.length ? <Table><TableHeader><TableRow>{['Finding', 'Place', 'Detail', 'From'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{shown.slice(0, 200).map((one, index) => <TableRow key={index}><TableCell><Verdict state={HARMLESS.has(one.rule) ? 'pass' : 'severity' in one && one.severity === 'error' ? 'fail' : 'warn'} text={RULES[one.rule] ?? one.rule} /></TableCell><TableCell className="max-w-56 break-words font-mono text-xxs">{one.place}</TableCell><TableCell className="max-w-72 break-words text-xs">{one.text}</TableCell><TableCell>{one.sure ? <Badge variant="secondary">{one.from}</Badge> : <Badge variant="outline">Candidate</Badge>}</TableCell></TableRow>)}</TableBody></Table> : <NoSource>Nothing found.</NoSource>}
      {shown.length > 200 && <p className="px-3 py-2 text-xs text-muted-foreground">and {shown.length - 200} more</p>}</Panel></>;
}

function MapsOf({ hw }: { hw: Hw }) {
  const said = useSource(() => hwApi.registers(hw.choice.enclave, hw.system.system_id), stampOf(hw));
  if (!said.value) return <NoSource>{said.error ?? 'Reading the source…'}</NoSource>;
  const note = sourceNote(said.value);
  return <>{note && <p className="text-xs text-muted-foreground">{note}</p>}<RegisterMaps said={said.value} /></>;
}

export function HwRtlView(props: WorkspaceViewProps) {
  const [lens, setLens] = useLens(LENSES);
  return (
    <HwFrame title="RTL, register map and formal proofs" lenses={<Segments label="RTL" value={lens} onChange={setLens} options={LENSES} />} full={lens === 'designs' ? <HobbyKitView kitId="hobby-hardware-design" navigateView={props.navigateView} /> : undefined}
      actions={(hw) => (lens === 'formal' ? <UploadButton hw={hw} kind="formal" label="Import proof" accept=".log,.txt,.json" /> : lens === 'lint' ? <><UploadButton hw={hw} kind="rtl" label="Source" accept=".vhd,.vhdl,.v,.sv" /><UploadButton hw={hw} kind="lint" label="Lint log" accept=".log,.txt" /></>
        : <><UploadButton hw={hw} kind="rdl" label="SystemRDL" accept=".rdl" /><UploadButton hw={hw} kind="regmap" label="Generated file" accept=".rs,.h,.hpp,.sv,.svh" /></>)}>
      {(hw) => { const proofs = newest(hw.board.evidence.filter((one) => one.kind === 'formal' && one.revision === hw.revision) as unknown as Evidence<Formal>[]);
        return lens === 'lint' ? <Checks hw={hw} /> : lens === 'formal' ? proofs.length ? <>{proofs.map((one) => <Proof key={one.evidence_id} hw={hw} item={one} />)}</> : <EmptyPanel size="page" title={`No proofs for rev ${hw.revision}`} description="Import the log of SymbiYosys or the result of Morphe. A proof counts only when its cover statements were reached." /> : <MapsOf hw={hw} />; }}
    </HwFrame>
  );
}
