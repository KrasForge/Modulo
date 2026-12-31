import { useState } from 'react';
import { Download, Plus } from 'lucide-react';
import { Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea } from '@/ui';
import { downloadFile } from '../advancedTools';
import { DaciCanvas, DaciEditor, Editor, PostMortemEditor, PostMortems, RaidCanvas, RaidEditor, type Registers } from '../swe/registers';
import { Segments } from '../swe/SweFrame';
import { useSource } from '../swe/useSource';
import { Choice, EmptyPanel, Field, Metric, MetricRow, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { day, without } from './format';
import { HwFrame } from './HwFrame';
import { hwApi, type Dfmea, type Htm, type HtmRow } from './hwApi';
import { sourceNote } from './source';
import { Verdict } from './ui';
import { stampOf } from './useEvidence';
import type { Hw } from './useHw';
import { useLens } from './useLens';

const LENSES = [['htm', 'Requirements'], ['dfmea', 'Failure modes'], ['raid', 'RAID'], ['daci', 'DACI'], ['learn', '8D reports']] as const;
const BONES = [['schematic', 'Schematic or concept'], ['layout', 'Layout, SI and PI'], ['component', 'Part or lot tolerance'], ['rtl', 'RTL or firmware timing'], ['assembly', 'Assembly and solder'], ['bench', 'Bench setup and probe ground']] as const;
const RPN = 100;

const STATUS: Record<HtmRow['status'], ['pass' | 'warn' | 'fail' | 'open', string]> = { verified: ['pass', 'Verified'], drift: ['warn', 'ArtifactDrift'], failed: ['fail', 'Proof failed'], unverified: ['open', 'Unverified'] };
function reason(text: string): string {
  const at = text.indexOf(':'), rest = text.slice(at + 1);
  return ({ no_test: 'Nothing proves it', no_design: 'No design is named', not_confirmed: 'Not confirmed yet' } as Record<string, string>)[text] ?? ({ register_map: `${rest} was not generated again from the register map`, changed: `Changed since: ${rest === 'clause' ? 'the requirement' : rest}`, failed: `Failed: ${rest}`, vacuous: `VACUOUS_PASS_BLOCKED: ${rest}`, missing: `Not found: ${rest}`, open: `Not finished: ${rest}` } as Record<string, string>)[text.slice(0, Math.max(0, at))] ?? text;
}

function Requirement({ hw, matrix, row, again }: { hw: Hw; matrix: Htm; row: HtmRow; again: () => void }) {
  const [design, setDesign] = useState(row.design.join('\n')), [proofs, setProofs] = useState(row.proofs.map((one) => one.ref)), [note, setNote] = useState('');
  const { enclave } = hw.choice, open = row.reasons.filter((one) => one !== 'not_confirmed' && !one.startsWith('changed:'));
  return <Panel title={row.key}><p className="mb-3 text-xs">{row.text}</p>{row.reasons.length > 0 && <ul className="mb-3 list-disc pl-4 text-xs text-muted-foreground">{row.reasons.map((one) => <li key={one}>{reason(one)}</li>)}</ul>}
    <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void hw.save('traces', row.trace_id ?? null, { requirement_key: row.key, code_refs: design.split('\n').map((one) => one.trim()).filter(Boolean), test_refs: proofs }).then((id) => id && again()); }}>
      <Field layout="stacked" label="Design" hint="One on each line: a sheet, or a path in the repository."><Textarea rows={2} className="font-mono text-xs" value={design} onChange={(event) => setDesign(event.target.value)} /></Field>
      <div><p className="mb-1 text-xs font-medium text-muted-foreground">Proofs</p><ul className="space-y-1 text-xs">{proofs.map((ref) => <li key={ref} className="flex items-center gap-2"><span className="min-w-0 flex-1 truncate">{ref}</span><Button type="button" size="sm" variant="ghost" className="h-7" onClick={() => setProofs(proofs.filter((one) => one !== ref))}>Remove</Button></li>)}</ul></div>
      <Choice layout="stacked" label="Add a proof" value={undefined} placeholder="Report or bench step" onChange={(ref) => setProofs([...proofs, ref])} options={matrix.proofs.filter((one) => !proofs.includes(one.ref)).map((one) => ({ value: one.ref, label: one.ref }))} />
      <Button type="submit" size="sm" variant="outline">Save links</Button></form>
    <form className="mt-3 flex gap-2 border-t border-border pt-3" onSubmit={(event) => { event.preventDefault(); void hw.run(() => hwApi.confirm(enclave, hw.system.system_id, row.key, note || undefined)).then((done) => { if (done) { setNote(''); again(); } }); }}><Input aria-label="Note" placeholder="Note" maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /><Button type="submit" size="sm" disabled={open.length > 0}>Confirm</Button></form>
    {row.verified_at && <p className="mt-2 text-xs text-muted-foreground">Confirmed on {day(row.verified_at)}{row.verified_commit && ` for commit ${row.verified_commit.slice(0, 7)}`}.{row.verified_note && ` ${row.verified_note}`}</p>}</Panel>;
}

function Matrix({ hw }: { hw: Hw }) {
  const [selected, pick] = useState<string | null>(null), { enclave } = hw.choice, id = hw.system.system_id;
  const said = useSource(() => hwApi.htm(enclave, id), `${stampOf(hw)} ${hw.system.revision} ${JSON.stringify([hw.board.blocks, hw.board.runs])}`), matrix = said.value;
  if (!matrix) return <NoSource>{said.error ?? 'Loading…'}</NoSource>;
  if (!matrix.rows.length) return <EmptyPanel size="page" title="No requirements" description="Write the requirements of each block in the product tree. Here you see what designs and proves them." />;
  const count = (status: HtmRow['status']) => matrix.rows.filter((one) => one.status === status).length, row = matrix.rows.find((one) => one.key === selected), note = sourceNote(matrix);
  return <><MetricRow className="xl:grid-cols-4"><Metric label="Verified" value={count('verified')} detail={`of ${matrix.rows.length}`} tone={count('verified') === matrix.rows.length ? 'success' : 'default'} /><Metric label="Drift" value={count('drift')} tone={count('drift') ? 'warning' : 'default'} /><Metric label="Proof failed" value={count('failed')} tone={count('failed') ? 'danger' : 'default'} /><Metric label="Unverified" value={count('unverified')} /></MetricRow>
    <Panel title={`Requirements of rev ${matrix.revision}`} bodyClassName="overflow-x-auto p-0" actions={<Button type="button" size="sm" variant="ghost" onClick={() => void hw.run(async () => downloadFile(`${hw.system.name}-requirements.json`, JSON.stringify(await hwApi.exportHtm(enclave, id), null, 2), 'application/json'))}><Download className="mr-1 size-3.5" aria-hidden="true" />Export</Button>}>
      {(note || matrix.stale_registers.length > 0) && <div className="space-y-1 border-b border-border px-3 py-2 text-xs">{matrix.stale_registers.map((one) => <p key={one}><Verdict state="fail" text={`409 ArtifactDrift: ${reason(one)}`} className="whitespace-normal" /></p>)}{note && <p className="text-muted-foreground">{note}</p>}</div>}
      <Table><TableHeader><TableRow>{['Requirement', 'Design', 'Proof', 'Status'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{matrix.rows.map((one) => { const [state, text] = STATUS[one.status]; return <TableRow key={one.key} className={cn(selected === one.key && 'bg-primary/10')}><TableCell className="max-w-80"><button type="button" className="text-left" onClick={() => pick(selected === one.key ? null : one.key)}><span className="block text-xs font-medium">{one.key}</span><span className="line-clamp-2 text-xs text-muted-foreground">{one.text}</span></button></TableCell><TableCell className="max-w-40 break-words text-xs">{one.design.join(', ') || '—'}</TableCell>
        <TableCell>{one.proofs.length ? <ul className="space-y-0.5">{one.proofs.map((proof) => <li key={proof.ref}><Verdict state={proof.result === 'missing' ? 'fail' : proof.result} text={proof.ref} /></li>)}</ul> : '—'}</TableCell><TableCell title={one.reasons.map(reason).join('\n')}><Verdict state={state} text={text} /></TableCell></TableRow>; })}</TableBody></Table></Panel>
    {row && <Requirement key={`${row.key} ${row.trace_id ?? ''} ${row.proofs.length}`} hw={hw} matrix={matrix} row={row} again={said.again} />}</>;
}

const STATES: Record<Dfmea['status'], string> = { open: 'Open', mitigated_verified: 'Mitigated and verified', waived_signed: 'Accepted' };
function FailureModes({ hw, selected, pick }: { hw: Hw; selected: string | null; pick: (id: string) => void }) {
  const list = hw.board.dfmea;
  if (!list.length) return <EmptyPanel size="page" title="No failure modes" description="Think of what can go wrong in each block. Severity, occurrence and detection from 1 to 10 multiply to the risk number." />;
  return <Panel title="Failure modes" bodyClassName="overflow-x-auto p-0"><Table><TableHeader><TableRow>{['RPN', 'Failure', 'Block', 'S', 'O', 'D', 'Status'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{[...list].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || b.rpn_score - a.rpn_score).map((one) => <TableRow key={one.dfmea_id} className={cn(selected === one.dfmea_id && 'bg-primary/10')}><TableCell>{one.status === 'open' && one.rpn_score >= RPN ? <Badge variant="destructive">{one.rpn_score}</Badge> : <span className="tabular-nums">{one.rpn_score}</span>}</TableCell>
    <TableCell><button type="button" className="text-left hover:underline" onClick={() => pick(one.dfmea_id)}>{one.failure_mode}</button><span className="block text-xs text-muted-foreground">{one.failure_effect}</span></TableCell><TableCell className="text-xs">{hw.board.blocks.find((block) => block.block_id === one.block_id)?.code ?? '—'}</TableCell>{[one.severity_1_10, one.occurrence_1_10, one.detection_1_10].map((value, index) => <TableCell key={index} className="tabular-nums">{value}</TableCell>)}<TableCell className="text-xs">{STATES[one.status]}</TableCell></TableRow>)}</TableBody></Table><p className="px-3 py-2 text-xs text-muted-foreground">An open failure mode with {RPN} or more holds the CDR.</p></Panel>;
}

function FailureEditor({ hw, item, onGone }: { hw: Hw; item: Dfmea; onGone: () => void }) {
  const [draft, setDraft] = useState(item), set = <K extends keyof Dfmea>(key: K, value: Dfmea[K]) => setDraft((now) => ({ ...now, [key]: value }));
  const score = (key: 'severity_1_10' | 'occurrence_1_10' | 'detection_1_10', label: string) => <Choice layout="stacked" label={label} value={String(draft[key])} onChange={(value) => set(key, Number(value))} options={Array.from({ length: 10 }, (_, index) => String(index + 1))} />;
  return <Editor title={`RPN ${draft.severity_1_10 * draft.occurrence_1_10 * draft.detection_1_10}`} name={item.failure_mode} onDelete={() => void hw.remove('dfmea', item.dfmea_id).then((gone) => gone && onGone())} disabled={draft.status !== 'open' && !draft.verification_test_ref.trim()}
    onSave={() => void hw.save('dfmea', item.dfmea_id, without(draft, 'dfmea_id', 'rpn_score'))}>
    <Field layout="stacked" label="What fails"><Input required maxLength={300} value={draft.failure_mode} onChange={(event) => set('failure_mode', event.target.value)} /></Field><Field layout="stacked" label="What happens then"><Input value={draft.failure_effect} onChange={(event) => set('failure_effect', event.target.value)} /></Field>
    <Choice layout="stacked" label="Block" clearable value={draft.block_id ?? undefined} onChange={(value) => set('block_id', value || null)} options={hw.board.blocks.map((one) => ({ value: one.block_id, label: `${one.code} ${one.name}` }))} />
    <div className="grid grid-cols-3 gap-2">{score('severity_1_10', 'Severity')}{score('occurrence_1_10', 'Occurrence')}{score('detection_1_10', 'Detection')}</div><p className="text-xxs text-muted-foreground">Detection 10 means that nobody would notice.</p>
    <Field layout="stacked" label="What the design does about it"><Textarea rows={2} value={draft.design_mitigation} onChange={(event) => set('design_mitigation', event.target.value)} /></Field><Field layout="stacked" label="Test that shows it" hint="Without it, this stays open."><Input value={draft.verification_test_ref} onChange={(event) => set('verification_test_ref', event.target.value)} /></Field>
    <Choice layout="stacked" label="Status" value={draft.status} onChange={(value) => set('status', value as Dfmea['status'])} options={Object.entries(STATES).map(([value, label]) => ({ value, label }))} /></Editor>;
}

const NEW = {
  dfmea: ['dfmea', { failure_mode: 'New failure mode', severity_1_10: 5, occurrence_1_10: 5, detection_1_10: 5 }], raid: ['raid', { raid_kind: 'risk', title: 'New risk', likelihood_1_5: 3, impact_1_5: 3 }],
  daci: ['daci', { topic: 'New topic', driver: 'Me' }], learn: ['postmortems', { title: 'New 8D report' }],
} as const;

export function HwGovernanceView() {
  const [lens, setLens] = useLens(LENSES), [selected, pick] = useState<string | null>(null), gone = () => pick(null);
  const registers = (hw: Hw): Registers => ({ board: hw.board, save: hw.save, remove: hw.remove });
  return (
    <HwFrame title="Governance, failure modes and requirements" lenses={<Segments label="Governance" value={lens} onChange={(next) => { setLens(next); pick(null); }} options={LENSES} />}
      actions={(hw) => lens !== 'htm' && <Button type="button" size="sm" onClick={() => void hw.save(NEW[lens][0], null, NEW[lens][1]).then((id) => id && pick(id))}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Add</Button>}
      inspector={(hw) => {
        const { dfmea, raid, daci, postmortems } = hw.board, mode = dfmea.find((one) => one.dfmea_id === selected), risk = raid.find((one) => one.raid_id === selected), choice = daci.find((one) => one.daci_id === selected), report = postmortems.find((one) => one.postmortem_id === selected), swe = registers(hw);
        return mode ? <FailureEditor key={selected} hw={hw} item={mode} onGone={gone} /> : risk ? <RaidEditor key={selected} swe={swe} item={risk} onGone={gone} /> : choice ? <DaciEditor key={selected} swe={swe} item={choice} onGone={gone} /> : report ? <PostMortemEditor key={selected} causes={BONES} swe={swe} item={report} onGone={gone} /> : null;
      }}>
      {(hw) => (lens === 'htm' ? <Matrix hw={hw} /> : lens === 'dfmea' ? <FailureModes hw={hw} selected={selected} pick={pick} /> : lens === 'raid' ? <RaidCanvas swe={registers(hw)} selected={selected} pick={pick} /> : lens === 'daci' ? <DaciCanvas swe={registers(hw)} selected={selected} pick={pick} /> : <PostMortems swe={registers(hw)} selected={selected} pick={pick} causes={BONES} title="8D reports" />)}
    </HwFrame>
  );
}
