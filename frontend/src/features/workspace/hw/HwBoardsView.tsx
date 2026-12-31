import { useState } from 'react';
import { Lock, Plus } from 'lucide-react';
import { Badge, Button, Checkbox, cn, Input, Switch, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea } from '@/ui';
import { downloadFile } from '../advancedTools';
import { PcbRevisionsView } from '../ElectronicsProViews';
import { nextRevision } from '../electronicsOps';
import { Segments } from '../swe/SweFrame';
import { useSource } from '../swe/useSource';
import { Choice, ConfirmDelete, EmptyPanel, Field, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { day, without } from './format';
import { HwFrame, UploadButton } from './HwFrame';
import { hwApi, SEVERITIES, type Gate, type GateState, type HwErratum } from './hwApi';
import { stampOf } from './useEvidence';
import type { Hw } from './useHw';
import { useLens } from './useLens';
import { Digest, Verdict } from './ui';

const LENSES = [['gates', 'Gates'], ['errata', 'Errata'], ['log', 'Revision log']] as const;
const GATES: Record<Gate, [string, string]> = { SRR: ['SRR', 'Requirements'], PDR: ['PDR', 'Architecture'], CDR: ['CDR', 'Design'], GERBER_FREEZE: ['Gerber freeze', 'Layout'], PRR: ['PRR', 'Production'] };
const ITEMS: Record<string, string> = {
  previous_gate: 'The gate before it was passed', blocks: 'The product tree has blocks', clauses: 'Each block has a requirement', budgets: 'Each block has a budget', within_budget: 'No budget is over', failure_modes: 'No open failure mode with an RPN of 100 or more', proofs: 'No formal proof failed or was empty',
  erc: 'ERC has no errors', drc: 'DRC has no errors', errata: 'Every erratum for this revision is fixed in CAD', pin_mux: 'Pin functions match the firmware', decoupling: 'Each supply pin has its capacitors', test_points: 'Each rail and bus has a test point', polarity: 'Polarity and pin 1 are marked', keepouts: 'Keepouts and creepage are respected',
  boards: 'Each board passed its newest bench run', critical_errata: 'No erratum needs a new board',
};

/** The way of a revision over the hill: what is unknown lies before the freeze, what is only work lies after it. */
function Hill({ gates, selected, pick }: { gates: GateState[]; selected: Gate; pick: (gate: Gate) => void }) {
  const W = 640, H = 136, x = (index: number) => 60 + index * ((W - 120) / 4), y = (at: number) => 92 - 66 * Math.exp(-(((at - W / 2) / 170) ** 2)), curve = Array.from({ length: 65 }, (_, i) => `${i ? 'L' : 'M'}${i * 10},${y(i * 10)}`).join('');
  return <svg role="group" aria-label="Gates of this revision" viewBox={`0 0 ${W} ${H}`} className="mx-auto h-auto w-full max-w-3xl"><path d={curve} fill="none" className="stroke-border-strong" strokeWidth={2} />
    {gates.map(({ gate, review, items }, index) => { const ready = items.every((one) => one.state !== 'unmet'); return <g key={gate} role="button" tabIndex={0} aria-pressed={selected === gate} aria-label={`${GATES[gate][0]}: ${review ? 'passed' : ready ? 'can be reviewed' : 'something is missing'}`} className="cursor-pointer" onClick={() => pick(gate)} onKeyDown={(event) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); pick(gate); } }}>
      <rect x={x(index) - 48} y={y(x(index)) - 16} width={96} height={H - y(x(index)) + 16} fill="transparent" /><circle cx={x(index)} cy={y(x(index))} r={selected === gate ? 11 : 8} strokeWidth={2.5} className={review ? 'fill-success stroke-success' : ready ? 'fill-background stroke-primary' : 'fill-background stroke-muted-foreground'} />{review && <path d={`M${x(index) - 4},${y(x(index))}l3,3l5,-6`} fill="none" strokeWidth={2} className="stroke-background" />}
      <text x={x(index)} y={114} textAnchor="middle" className={cn('text-xs', selected === gate ? 'fill-foreground font-medium' : 'fill-muted-foreground')}>{GATES[gate][0]}</text><text x={x(index)} y={126} textAnchor="middle" className="fill-muted-foreground text-xxs">{review ? day(review.decided_at) : GATES[gate][1]}</text></g>; })}</svg>;
}

function Passed({ hw, state }: { hw: Hw; state: GateState }) {
  const review = state.review!, items = (review.package_json.items ?? []) as { id: string; state: string; about: string[] }[];
  return <Panel title={`${GATES[state.gate][0]} of rev ${review.revision} passed`} actions={<Button type="button" size="sm" variant="ghost" onClick={() => downloadFile(`${hw.system.name}-${review.revision}-${state.gate}.json`, JSON.stringify(review, null, 2), 'application/json')}>Download</Button>}>
    <p className="mb-3 flex flex-wrap items-center gap-3 text-xs"><span>{day(review.decided_at)}</span><Digest sha256={review.package_sha256} />{review.receipt_json ? <Badge variant="secondary"><Lock className="mr-1 size-3" aria-hidden="true" />Signed with Ed25519</Badge> : <Badge variant="outline">Not signed, the server has no key</Badge>}</p>
    <ul className="space-y-1.5 text-sm">{items.map((one) => <li key={one.id}><Verdict state={one.state === 'waived' ? 'warn' : 'pass'} text={ITEMS[one.id] ?? one.id} />{one.state === 'waived' && <p className="pl-5 text-xs text-muted-foreground">Waived: {review.waivers_json[one.id]}{one.about.length > 0 && ` (${one.about.join(', ')})`}</p>}</li>)}</ul></Panel>;
}

function Open({ hw, state, onPassed }: { hw: Hw; state: GateState; onPassed: () => void }) {
  const [looked, setLooked] = useState<string[]>([]), [waivers, setWaivers] = useState<Record<string, string>>({});
  const waive = (id: string, text?: string) => setWaivers((now) => (text === undefined ? without(now, id) : { ...now, [id]: text }));
  const missing = state.items.filter((one) => one.state !== 'met' && !(one.state === 'look' && looked.includes(one.id)) && !waivers[one.id]?.trim());
  return <Panel title={`${GATES[state.gate][0]} of rev ${hw.revision}`} actions={state.gate === 'GERBER_FREEZE' && <><UploadButton hw={hw} kind="erc" label="ERC" accept=".json" /><UploadButton hw={hw} kind="drc" label="DRC" accept=".json" /></>}>
    <ul className="space-y-2.5 text-sm">{state.items.map((one) => { const checked = looked.includes(one.id); return <li key={one.id}><div className="flex min-h-7 items-center justify-between gap-3">{one.state === 'look' ? <label className="flex items-center gap-2 text-xs"><Checkbox checked={checked} onCheckedChange={(next) => { setLooked(next ? [...looked, one.id] : looked.filter((id) => id !== one.id)); if (next) waive(one.id); }} />{ITEMS[one.id]}</label> : <Verdict state={one.state === 'met' ? 'pass' : 'fail'} text={ITEMS[one.id] ?? one.id} className="whitespace-normal" />}{one.state !== 'met' && !checked && <Button type="button" size="sm" variant="ghost" className="h-7" aria-label={`${one.id in waivers ? 'Do not waive' : 'Waive'}: ${ITEMS[one.id] ?? one.id}`} onClick={() => waive(one.id, one.id in waivers ? undefined : '')}>{one.id in waivers ? 'Cancel' : 'Waive'}</Button>}</div>
      {one.about.length > 0 && <p className="pl-5 text-xs text-muted-foreground">{one.about.join(', ')}</p>}
      {one.state !== 'met' && !checked && one.id in waivers && <Input autoFocus aria-label={`Reason to waive: ${ITEMS[one.id] ?? one.id}`} placeholder="Why it may pass" maxLength={500} className="mt-1 ml-5 h-8 w-[calc(100%-1.25rem)] text-xs" value={waivers[one.id] ?? ''} onChange={(event) => waive(one.id, event.target.value)} />}</li>; })}</ul>
    <div className="mt-4 flex items-center gap-3"><Button type="button" size="sm" disabled={missing.length > 0} onClick={() => void hw.run(() => hwApi.pass(hw.choice.enclave, hw.system.system_id, hw.revision, state.gate, { looked_at: looked, waivers })).then((done) => done && onPassed())}><Lock className="mr-1.5 size-3.5" aria-hidden="true" />Sign and lock</Button>
      <span className="text-xs text-muted-foreground">{missing.length ? `${missing.length} still open` : state.gate === 'GERBER_FREEZE' ? 'After this, no other layout report is taken for this revision.' : 'This cannot be changed later.'}</span></div></Panel>;
}

function Gates({ hw }: { hw: Hw }) {
  const { errata, runs, dfmea, blocks, reviews } = hw.board, gates = useSource(() => hwApi.gates(hw.choice.enclave, hw.system.system_id, hw.revision), `${stampOf(hw)} ${hw.revision} ${JSON.stringify([errata, runs, dfmea, blocks, reviews])}`);
  const [chosen, pick] = useState<Gate>();
  if (!gates.value) return <NoSource>{gates.error ?? 'Loading…'}</NoSource>;
  const state = gates.value.find((one) => one.gate === chosen) ?? gates.value.find((one) => !one.review) ?? gates.value[4];
  return <><Panel title={`Rev ${hw.revision}`}><Hill gates={gates.value} selected={state.gate} pick={pick} /></Panel>{state.review ? <Passed hw={hw} state={state} /> : <Open key={`${hw.revision} ${state.gate}`} hw={hw} state={state} onPassed={() => { pick(undefined); gates.again(); }} />}</>;
}

function Errata({ hw, selected, pick }: { hw: Hw; selected: string | null; pick: (id: string) => void }) {
  if (!hw.board.errata.length) return <EmptyPanel size="page" title="No errata" description="A failed step of a bench run becomes an erratum with one click. It has to be fixed in CAD before the next revision goes to the fab." />;
  return <Panel title="Errata" bodyClassName="overflow-x-auto p-0"><Table><TableHeader><TableRow>{['Found', 'Erratum', 'Severity', 'Fix in', 'Verified in CAD'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader><TableBody>{hw.board.errata.map((one) => <TableRow key={one.erratum_id} className={cn(selected === one.erratum_id && 'bg-primary/10')}><TableCell>Rev {one.found_in_rev}</TableCell><TableCell><button type="button" className="text-left hover:underline" onClick={() => pick(one.erratum_id)}>{one.title}</button></TableCell><TableCell><Badge variant={one.severity === 'critical_respin' ? 'destructive' : 'outline'}>{SEVERITIES[one.severity]}</Badge></TableCell><TableCell>Rev {one.target_fix_rev}</TableCell>
    <TableCell><Switch aria-label={`${one.title} is verified in CAD`} checked={one.fix_verified_in_cad} onCheckedChange={(next) => void hw.save('errata', one.erratum_id, { fix_verified_in_cad: next })} /></TableCell></TableRow>)}</TableBody></Table></Panel>;
}

function ErratumEditor({ hw, item, onGone }: { hw: Hw; item: HwErratum; onGone: () => void }) {
  const [draft, setDraft] = useState(item), run = hw.board.runs.find((one) => one.run_id === item.linked_bench_run_id);
  return <Panel title="Erratum" actions={<ConfirmDelete itemName={item.title} itemLabel="erratum" onDelete={() => void hw.remove('errata', item.erratum_id).then((gone) => gone && onGone())} />}><form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void hw.save('errata', item.erratum_id, { title: draft.title, severity: draft.severity, target_fix_rev: draft.target_fix_rev, bench_bodge_notes: draft.bench_bodge_notes }); }}>
    <Field layout="stacked" label="Title"><Input required maxLength={300} value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></Field><div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Severity" value={draft.severity} onChange={(value) => setDraft({ ...draft, severity: value as HwErratum['severity'] })} options={Object.entries(SEVERITIES).map(([value, label]) => ({ value, label }))} /><Field layout="stacked" label="Fix in revision"><Input required value={draft.target_fix_rev} onChange={(event) => setDraft({ ...draft, target_fix_rev: event.target.value })} /></Field></div>
    <Field layout="stacked" label="Bodge on the bench"><Textarea rows={3} value={draft.bench_bodge_notes} onChange={(event) => setDraft({ ...draft, bench_bodge_notes: event.target.value })} /></Field>{run && <p className="text-xs text-muted-foreground">Found on {run.serial}, {day(run.started_at)}.</p>}<Button type="submit" size="sm">Save</Button></form></Panel>;
}

export function HwBoardsView() {
  const [lens, setLens] = useLens(LENSES), [selected, pick] = useState<string | null>(null);
  return (
    <HwFrame title="PCB revisions and freeze gates" lenses={<Segments label="Revisions" value={lens} onChange={setLens} options={LENSES} />} full={lens === 'log' ? <PcbRevisionsView /> : undefined}
      actions={(hw) => lens === 'errata' && <Button type="button" size="sm" onClick={() => void hw.save('errata', null, { board: hw.system.name, title: 'New erratum', found_in_rev: hw.revision, target_fix_rev: nextRevision(hw.revision) }).then((id) => id && pick(id))}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Erratum</Button>}
      inspector={(hw) => { const item = hw.board.errata.find((one) => one.erratum_id === selected); return lens === 'errata' && item && <ErratumEditor key={item.erratum_id} hw={hw} item={item} onGone={() => pick(null)} />; }}>
      {(hw) => (lens === 'errata' ? <Errata hw={hw} selected={selected} pick={pick} /> : <Gates key={`${hw.system.system_id} ${hw.revision}`} hw={hw} />)}
    </HwFrame>
  );
}
