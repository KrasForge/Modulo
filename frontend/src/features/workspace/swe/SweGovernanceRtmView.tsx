import { useEffect, useState, type ReactNode } from 'react';
import { Download, Plus } from 'lucide-react';
import { Badge, Button, cn, Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea } from '@/ui';
import { downloadFile } from '../advancedTools';
import { Choice, ConfirmDelete, Field, Panel, Sparkline } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { reverts } from './flow';
import { exposure, typst } from './governance';
import { randomUuid } from './ids';
import { Segments, SweFrame } from './SweFrame';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { sweApi, SweError, type Daci, type Matrix, type PostMortem, type Raid, type RaidKind, type Requirement } from './sweApi';

type Lens = 'rtm' | 'raid' | 'daci' | 'learn';
const lines = (text: string) => text.split('\n').map((one) => one.trim()).filter(Boolean);

/** A small form that starts anew with each record. */
function Editor({ title, children, onSave, onDelete, name, disabled }: { title: string; children: ReactNode; onSave: () => void; onDelete?: () => void; name: string; disabled?: boolean }) {
  return <Panel title={title} actions={onDelete && <ConfirmDelete itemName={name} onDelete={onDelete} />}><form className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSave(); }}>{children}<Button type="submit" size="sm" disabled={disabled}>Save</Button></form></Panel>;
}
function useDraft<T extends object>(item: T): [T, <K extends keyof T>(key: K, value: T[K]) => void] {
  const [draft, setDraft] = useState(item);
  useEffect(() => setDraft(item), [item]);
  return [draft, (key, value) => setDraft((now) => ({ ...now, [key]: value }))];
}

// ------------------------------------------------------------------------ RTM

const STATUS: Record<Requirement['status'], [string, 'secondary' | 'destructive' | 'outline', string]> = {
  verified: ['Verified', 'secondary', ''], drift: ['Drift', 'outline', 'border-warning text-warning'], unverified: ['Unverified', 'destructive', ''], unknown: ['Not read', 'outline', ''],
};
const reason = (name: string) => ({ no_test: 'No test', no_code: 'No code', not_confirmed: 'Not confirmed yet' }[name] ?? (name.startsWith('changed:') ? `Changed since: ${name.slice(8)}` : name));

function References({ swe, row, onDone }: { swe: Swe; row: Requirement; onDone: () => void }) {
  const [code, setCode] = useState(row.code.join('\n')), [tests, setTests] = useState(row.tests.join('\n')), [design, setDesign] = useState(row.design ?? '');
  const [note, setNote] = useState<string | null>(null);
  const confirm = (why?: string) => void swe.run(async () => {
    try { await sweApi.confirm(swe.scope, row.key, why); setNote(null); } catch (problem) { if (problem instanceof SweError && problem.code === 'checks_not_green' && !why) { setNote(''); return; } throw problem; }
    onDone();
  });
  return (
    <Panel title={row.key}>
      <p className="mb-3 text-xs">{row.text}</p>
      {row.reasons.length > 0 && <ul className="mb-3 list-disc pl-4 text-xs text-muted-foreground">{row.reasons.map((one) => <li key={one}>{reason(one)}</li>)}</ul>}
      <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void swe.save('traces', row.trace_id ?? null, { requirement_key: row.key, design_ref: design, code_refs: lines(code), test_refs: lines(tests) }).then((saved) => saved && onDone()); }}>
        <Field layout="stacked" label="Code" hint="One on each line, as path or path#symbol. Files that name the requirement are found without this."><Textarea rows={3} className="font-mono text-xs" value={code} onChange={(event) => setCode(event.target.value)} /></Field>
        <Field layout="stacked" label="Tests"><Textarea rows={3} className="font-mono text-xs" value={tests} onChange={(event) => setTests(event.target.value)} /></Field>
        <Field layout="stacked" label="Design section"><Input value={design} onChange={(event) => setDesign(event.target.value)} /></Field>
        <div className="flex gap-2"><Button type="submit" size="sm" variant="outline">Save references</Button><Button type="button" size="sm" disabled={row.status === 'unknown' || !row.code.length || !row.tests.length} onClick={() => confirm()}>Confirm</Button></div>
      </form>
      {row.verified_at && <p className="mt-3 text-xs text-muted-foreground">Confirmed on {new Date(row.verified_at).toLocaleString()} for commit {row.verified_commit?.slice(0, 7)}, checks: {row.verified_checks}.{row.verified_note ? ` ${row.verified_note}` : ''}</p>}
      <Dialog open={note !== null} onOpenChange={(open) => !open && setNote(null)}><DialogContent><DialogHeader><DialogTitle>The checks of this commit are not green</DialogTitle><DialogDescription>Say why the requirement holds anyway. This is kept with the confirmation.</DialogDescription></DialogHeader>
        <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); if (note?.trim()) confirm(note.trim()); }}><Input aria-label="Why it holds anyway" value={note ?? ''} maxLength={400} onChange={(event) => setNote(event.target.value)} /><Button type="submit" size="sm" disabled={!note?.trim()}>Confirm</Button></form></DialogContent></Dialog>
    </Panel>
  );
}

function Rtm({ swe, matrix, error, selected, pick }: { swe: Swe; matrix: Matrix | null; error: string | null; selected: string | null; pick: (key: string) => void }) {
  if (error) return <NoSource>{error}</NoSource>;
  if (!matrix) return <NoSource>Reading the repository…</NoSource>;
  const save = (kind: 'json' | 'typst') => void swe.run(async () => {
    const whole = await sweApi.exportRtm(swe.scope), name = `requirements-${swe.scope.repo.replace('/', '-')}`;
    if (kind === 'json') downloadFile(`${name}.json`, JSON.stringify(whole, null, 2), 'application/json'); else downloadFile(`${name}.typ`, typst(whole, swe.scope.repo), 'text/plain');
  });
  return (
    <Panel title="Requirements" bodyClassName="p-0"
      actions={<>{(['json', 'typst'] as const).map((kind) => <Button key={kind} type="button" size="sm" variant="ghost" disabled={!matrix.commit || !matrix.rows.length} onClick={() => save(kind)}><Download className="mr-1 size-3.5" aria-hidden="true" />{kind === 'json' ? 'JSON' : 'Typst'}</Button>)}</>}>
      <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">{matrix.commit ? `Commit ${matrix.commit.slice(0, 7)}. A confirmed row drifts when its clause, code or test changes.` : 'The repository was not read, so nothing can be verified.'}</p>
      {!matrix.rows.length ? <NoSource>No requirements. They come from the acceptance clauses of the packages, and from changes/*/spec.md in the repository.</NoSource>
        : <Table><TableHeader><TableRow>{['Requirement', 'Design', 'Code', 'Tests', 'Status'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
          <TableBody>{matrix.rows.map((row) => { const [name, variant, tone] = STATUS[row.status]; const cell = (list: string[]) => (list.length ? <span title={list.join('\n')} className={cn(list.some((one) => row.reasons.includes(`changed:${one}`)) && 'text-warning')}>{list[0].split('/').pop()}{list.length > 1 && ` +${list.length - 1}`}</span> : <span className="text-destructive">None</span>);
            return <TableRow key={row.key} className={cn(selected === row.key && 'bg-primary/10')}><TableCell className="max-w-72"><button type="button" className="text-left" onClick={() => pick(row.key)}><span className="block text-xs font-medium">{row.key}</span><span className="line-clamp-2 text-xs text-muted-foreground">{row.text}</span></button></TableCell>
              <TableCell className="max-w-32 truncate text-xs">{row.design || '—'}</TableCell><TableCell className="text-xs">{cell(row.code)}</TableCell><TableCell className="text-xs">{cell(row.tests)}</TableCell><TableCell><Badge variant={variant} className={tone} title={row.code_name}>{name}</Badge></TableCell></TableRow>; })}</TableBody></Table>}
    </Panel>
  );
}

// ----------------------------------------------------------------------- RAID

const KINDS: Record<RaidKind, string> = { risk: 'Risk', assumption: 'Assumption', issue: 'Issue', dependency: 'Dependency' };
const RAID_STATUS = ['open', 'mitigated', 'validated', 'falsified', 'closed'] as const;

function RaidCanvas({ swe, selected, pick }: { swe: Swe; selected: string | null; pick: (id: string) => void }) {
  const [now] = useState(() => Date.now()), [cell, setCell] = useState<string | null>(null);
  const risks = swe.board.raid.filter((one) => one.raid_kind === 'risk' && one.status === 'open'), trend = exposure(swe.board.raid, now);
  const list = cell ? risks.filter((one) => `${one.likelihood_1_5} ${one.impact_1_5}` === cell) : swe.board.raid;
  return <>
    <Panel title="Risks by likelihood and impact" actions={<span className="flex items-center gap-2 text-xs">Exposure {trend.at(-1)}<Sparkline values={trend} label="Open risk over 14 days" /></span>}>
      <table className="mx-auto text-xs"><caption className="sr-only">Number of open risks</caption><tbody>{[5, 4, 3, 2, 1].map((likelihood) => <tr key={likelihood}><th scope="row" className="pr-2 font-normal text-muted-foreground">{likelihood === 5 ? 'Likelihood 5' : likelihood}</th>{[1, 2, 3, 4, 5].map((impact) => { const count = risks.filter((one) => one.likelihood_1_5 === likelihood && one.impact_1_5 === impact).length, score = likelihood * impact, id = `${likelihood} ${impact}`; return (
        <td key={impact} className="p-0.5"><button type="button" aria-pressed={cell === id} aria-label={`Likelihood ${likelihood}, impact ${impact}: ${count} risks`} onClick={() => setCell(cell === id ? null : id)} className={cn('block size-11 rounded border font-medium tabular-nums', score >= 15 ? 'bg-destructive/30' : score >= 6 ? 'bg-warning/20' : 'bg-success/15', cell === id ? 'border-foreground' : 'border-transparent')}>{count || ''}</button></td>); })}</tr>)}
        <tr><td />{[1, 2, 3, 4, 5].map((impact) => <td key={impact} className="text-center text-muted-foreground">{impact === 5 ? 'Impact 5' : impact}</td>)}</tr></tbody></table></Panel>
    <Panel title="Register" bodyClassName="p-0">{!list.length ? <NoSource>Nothing is recorded.</NoSource> : <ul className="divide-y divide-border">{[...list].sort((a, b) => Number(b.status === 'open') - Number(a.status === 'open') || (b.likelihood_1_5 ?? 0) * (b.impact_1_5 ?? 0) - (a.likelihood_1_5 ?? 0) * (a.impact_1_5 ?? 0)).map((one) => <li key={one.raid_id}>
      <button type="button" onClick={() => pick(one.raid_id)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left text-xs hover:bg-muted/40', selected === one.raid_id && 'bg-primary/10')}><Badge variant="outline">{KINDS[one.raid_kind]}</Badge><span className="min-w-0 flex-1 truncate">{one.title}</span>{one.likelihood_1_5 && one.impact_1_5 && <span className="tabular-nums">{one.likelihood_1_5 * one.impact_1_5}</span>}<span className="text-muted-foreground">{one.status}</span></button></li>)}</ul>}</Panel>
  </>;
}

function RaidEditor({ swe, item, onGone }: { swe: Swe; item: Raid; onGone: () => void }) {
  const [draft, set] = useDraft(item), scores = ['1', '2', '3', '4', '5'];
  return <Editor title={KINDS[draft.raid_kind]} name={item.title} onDelete={() => void swe.remove('raid', item.raid_id).then((gone) => gone && onGone())}
    onSave={() => void swe.save('raid', item.raid_id, { raid_kind: draft.raid_kind, title: draft.title, likelihood_1_5: draft.likelihood_1_5, impact_1_5: draft.impact_1_5, mitigation_or_test: draft.mitigation_or_test, owner_daci_driver: draft.owner_daci_driver, due_at: draft.due_at, status: draft.status })}>
    <Field layout="stacked" label="Title"><Input required maxLength={300} value={draft.title} onChange={(event) => set('title', event.target.value)} /></Field>
    <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Kind" value={draft.raid_kind} onChange={(value) => set('raid_kind', value as RaidKind)} options={Object.entries(KINDS).map(([value, label]) => ({ value, label }))} /><Choice layout="stacked" label="Status" value={draft.status} onChange={(value) => set('status', value as Raid['status'])} options={RAID_STATUS} />
      <Choice layout="stacked" label="Likelihood" clearable value={draft.likelihood_1_5 ? String(draft.likelihood_1_5) : undefined} onChange={(value) => set('likelihood_1_5', value ? Number(value) : null)} options={scores} /><Choice layout="stacked" label="Impact" clearable value={draft.impact_1_5 ? String(draft.impact_1_5) : undefined} onChange={(value) => set('impact_1_5', value ? Number(value) : null)} options={scores} /></div>
    <Field layout="stacked" label={draft.raid_kind === 'assumption' ? 'Test that would prove it wrong' : 'What is done about it'}><Textarea rows={3} value={draft.mitigation_or_test} onChange={(event) => set('mitigation_or_test', event.target.value)} /></Field>
    <div className="grid grid-cols-2 gap-2"><Field layout="stacked" label="Driver"><Input value={draft.owner_daci_driver} onChange={(event) => set('owner_daci_driver', event.target.value)} /></Field><Field layout="stacked" label="Due"><Input type="date" value={draft.due_at ?? ''} onChange={(event) => set('due_at', event.target.value || null)} /></Field></div>
  </Editor>;
}

// ----------------------------------------------------------------------- DACI

function DaciEditor({ swe, item, onGone }: { swe: Swe; item: Daci; onGone: () => void }) {
  const [draft, set] = useDraft(item);
  return <Editor title="Decision" name={item.topic} onDelete={() => void swe.remove('daci', item.daci_id).then((gone) => gone && onGone())} onSave={() => void swe.save('daci', item.daci_id, { topic: draft.topic, driver: draft.driver, contributors: draft.contributors.filter(Boolean), informed: draft.informed.filter(Boolean) })}>
    <Field layout="stacked" label="Topic"><Input required maxLength={300} value={draft.topic} onChange={(event) => set('topic', event.target.value)} /></Field>
    <Field layout="stacked" label="Driver" hint="A person or an agent."><Input required maxLength={200} value={draft.driver} onChange={(event) => set('driver', event.target.value)} /></Field>
    <p className="text-xs"><span className="text-muted-foreground">Approver:</span> you, and nobody else. The database takes no agent and no second person here.</p>
    <Field layout="stacked" label="Contributors" hint="One on each line."><Textarea rows={2} value={draft.contributors.join('\n')} onChange={(event) => set('contributors', event.target.value.split('\n'))} /></Field>
    <Field layout="stacked" label="Informed" hint="One on each line."><Textarea rows={2} value={draft.informed.join('\n')} onChange={(event) => set('informed', event.target.value.split('\n'))} /></Field>
  </Editor>;
}

function DaciCanvas({ swe, selected, pick }: { swe: Swe; selected: string | null; pick: (id: string) => void }) {
  return <Panel title="Who decides what" bodyClassName="p-0">{!swe.board.daci.length ? <NoSource>No decision is assigned yet.</NoSource> : <Table><TableHeader><TableRow>{['Topic', 'Driver', 'Approver', 'Contributors', 'Informed'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{swe.board.daci.map((one) => <TableRow key={one.daci_id} className={cn(selected === one.daci_id && 'bg-primary/10')}><TableCell><button type="button" className="text-left font-medium" onClick={() => pick(one.daci_id)}>{one.topic}</button></TableCell><TableCell>{one.driver}</TableCell><TableCell><Badge variant="secondary">You</Badge></TableCell><TableCell>{one.contributors.join(', ')}</TableCell><TableCell>{one.informed.join(', ')}</TableCell></TableRow>)}</TableBody></Table>}</Panel>;
}

// --------------------------------------------------------------- post-mortems

const CAUSES = [['spec', 'Requirements'], ['code', 'Code and logic'], ['test', 'Tests that missed it'], ['toolchain', 'Tools'], ['environment', 'Environment'], ['review', 'Review']] as const;

function Fishbone({ item }: { item: PostMortem }) {
  return <div className="space-y-2 text-xs"><div className="grid grid-cols-3 gap-2">{CAUSES.map(([id, name], index) => <div key={id} className={cn('border-primary/40 px-2 py-1', index < 3 ? 'border-b-2' : 'order-last border-t-2')}><p className="font-medium">{name}</p><ul className="text-muted-foreground">{(item.causes[id] ?? []).map((one) => <li key={one}>{one}</li>)}</ul></div>)}</div><p className="rounded bg-destructive/15 px-2 py-1 text-center font-medium">{item.title}</p></div>;
}

function Learn({ swe, selected, pick }: { swe: Swe; selected: string | null; pick: (id: string) => void }) {
  const delivery = useSource(() => sweApi.delivery(swe.scope), `${swe.scope.enclave} ${swe.scope.repo}`), known = new Set(swe.board.postmortems.map((one) => one.source_ref));
  const open = (delivery.value ? reverts(delivery.value) : []).filter((pull) => !known.has(`#${pull.number}`)).slice(0, 5), item = swe.board.postmortems.find((one) => one.postmortem_id === selected);
  return <>
    {open.length > 0 && <Panel title="Reverts without a post-mortem" bodyClassName="p-0"><ul className="divide-y divide-border text-xs">{open.map((pull) => <li key={pull.number} className="flex items-center gap-2 px-3 py-2"><span className="min-w-0 flex-1 truncate">#{pull.number} {pull.title}</span><Button type="button" size="sm" variant="outline" onClick={() => { const id = randomUuid(); void swe.save('postmortems', id, { title: pull.title.slice(0, 300), source_ref: `#${pull.number}`, occurred_on: pull.merged_at!.slice(0, 10) }).then((saved) => saved && pick(id)); }}>Start</Button></li>)}</ul></Panel>}
    <Panel title="Post-mortems and retros" bodyClassName="p-0">{!swe.board.postmortems.length ? <NoSource>None yet.</NoSource> : <ul className="divide-y divide-border text-xs">{swe.board.postmortems.map((one) => <li key={one.postmortem_id}><button type="button" onClick={() => pick(one.postmortem_id)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/40', selected === one.postmortem_id && 'bg-primary/10')}><Badge variant="outline">{one.kind === 'retro' ? 'Retro' : 'Incident'}</Badge><span className="min-w-0 flex-1 truncate">{one.title}</span><span className="text-muted-foreground">{one.occurred_on}, {one.status}</span></button></li>)}</ul>}</Panel>
    {item && <Panel title="Causes"><Fishbone item={item} />{item.whys.length > 0 && <ol className="mt-3 space-y-1 text-xs">{item.whys.map((why, index) => <li key={index} style={{ paddingLeft: `${index}rem` }}><span className="text-muted-foreground">Why {index + 1}:</span> {why}</li>)}</ol>}</Panel>}
  </>;
}

function PostMortemEditor({ swe, item, onGone }: { swe: Swe; item: PostMortem; onGone: () => void }) {
  const [draft, set] = useDraft(item);
  return <Editor title={draft.kind === 'retro' ? 'Retro' : 'Incident'} name={item.title} onDelete={() => void swe.remove('postmortems', item.postmortem_id).then((gone) => gone && onGone())}
    onSave={() => void swe.save('postmortems', item.postmortem_id, { kind: draft.kind, title: draft.title, occurred_on: draft.occurred_on, source_ref: draft.source_ref, whys: draft.whys.map((one) => one.trim()).filter(Boolean), causes: Object.fromEntries(Object.entries(draft.causes).map(([id, list]) => [id, list.map((one) => one.trim()).filter(Boolean)])), regression_rule: draft.regression_rule, status: draft.status })}>
    <Field layout="stacked" label="Title"><Input required maxLength={300} value={draft.title} onChange={(event) => set('title', event.target.value)} /></Field>
    <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Kind" value={draft.kind} onChange={(value) => set('kind', value as PostMortem['kind'])} options={[{ value: 'incident', label: 'Incident' }, { value: 'retro', label: 'Retro' }]} /><Field layout="stacked" label="Date"><Input type="date" required value={draft.occurred_on} onChange={(event) => set('occurred_on', event.target.value)} /></Field></div>
    <fieldset className="space-y-1"><legend className="text-xs font-medium text-muted-foreground">Five whys</legend>{Array.from({ length: Math.min(5, draft.whys.length + 1) }, (_, index) => <Input key={index} aria-label={`Why ${index + 1}`} placeholder={`Why ${index + 1}`} value={draft.whys[index] ?? ''} onChange={(event) => set('whys', Object.assign([...draft.whys], { [index]: event.target.value }))} />)}</fieldset>
    {CAUSES.map(([id, name]) => <Field key={id} layout="stacked" label={name}><Textarea rows={1} className="min-h-0" value={(draft.causes[id] ?? []).join('\n')} onChange={(event) => set('causes', { ...draft.causes, [id]: event.target.value.split('\n') })} /></Field>)}
    <Field layout="stacked" label="Rule or test that would have caught it" hint="Without it, this cannot be closed."><Textarea rows={2} value={draft.regression_rule} onChange={(event) => set('regression_rule', event.target.value)} /></Field>
    <Choice layout="stacked" label="Status" value={draft.status} onChange={(value) => set('status', value as PostMortem['status'])} options={['open', 'closed']} />
  </Editor>;
}

const NEW: Record<Exclude<Lens, 'rtm'>, { register: 'raid' | 'daci' | 'postmortems'; body: object }> = {
  raid: { register: 'raid', body: { raid_kind: 'risk', title: 'New risk', likelihood_1_5: 3, impact_1_5: 3 } }, daci: { register: 'daci', body: { topic: 'New topic', driver: 'Me' } }, learn: { register: 'postmortems', body: { title: 'New post-mortem' } },
};

function Governance({ swe, lens, selected, pick, matrix }: { swe: Swe; lens: Lens; selected: string | null; pick: (id: string) => void; matrix: { value: Matrix | null; error: string | null } }) {
  if (lens === 'rtm') return <Rtm swe={swe} matrix={matrix.value} error={matrix.error} selected={selected} pick={pick} />;
  const { register, body } = NEW[lens], add = () => { const id = randomUuid(); void swe.save(register, id, body).then((saved) => saved && pick(id)); };
  return <><div className="flex justify-end"><Button type="button" size="sm" variant="outline" onClick={add}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Add</Button></div>
    {lens === 'raid' ? <RaidCanvas swe={swe} selected={selected} pick={pick} /> : lens === 'daci' ? <DaciCanvas swe={swe} selected={selected} pick={pick} /> : <Learn swe={swe} selected={selected} pick={pick} />}</>;
}

/** The matrix is read once for the canvas and the rail. */
function WithMatrix({ swe, lens, children }: { swe: Swe; lens: Lens; children: (matrix: { value: Matrix | null; error: string | null; again: () => void }) => ReactNode }) {
  const matrix = useSource(lens === 'rtm' ? () => sweApi.rtm(swe.scope) : null, `${swe.scope.enclave} ${swe.scope.repo} ${lens === 'rtm'}`);
  return children(matrix);
}

export function SweGovernanceRtmView() {
  const [lens, setLens] = useState<Lens>('rtm'), [selected, pick] = useState<string | null>(null);
  const gone = () => pick(null);
  return (
    <SweFrame title="Governance, RAID and requirements" lenses={<Segments label="View" value={lens} onChange={(next) => { setLens(next); pick(null); }} options={[['rtm', 'Requirements'], ['raid', 'RAID'], ['daci', 'DACI'], ['learn', 'Post-mortems']]} />}
      inspector={(swe) => {
        const raid = swe.board.raid.find((one) => one.raid_id === selected), daci = swe.board.daci.find((one) => one.daci_id === selected), post = swe.board.postmortems.find((one) => one.postmortem_id === selected);
        return raid ? <RaidEditor key={selected} swe={swe} item={raid} onGone={gone} /> : daci ? <DaciEditor key={selected} swe={swe} item={daci} onGone={gone} /> : post ? <PostMortemEditor key={selected} swe={swe} item={post} onGone={gone} /> : undefined;
      }}>
      {(swe) => <WithMatrix swe={swe} lens={lens}>{(matrix) => { const row = matrix.value?.rows.find((one) => one.key === selected); return <><Governance swe={swe} lens={lens} selected={selected} pick={pick} matrix={matrix} />{lens === 'rtm' && row && <References key={row.key} swe={swe} row={row} onDone={matrix.again} />}</>; }}</WithMatrix>}
    </SweFrame>
  );
}
