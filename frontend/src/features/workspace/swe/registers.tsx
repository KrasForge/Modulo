import { useEffect, useState, type ReactNode } from 'react';
import { Badge, Button, cn, Input, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, Textarea } from '@/ui';
import { Choice, ConfirmDelete, Field, Panel, Sparkline } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { exposure } from './governance';
import type { Daci, PostMortem, Raid, RaidKind } from './sweApi';

/** RAID, DACI and post-mortems of a repository or of a hardware system. */
export interface Registers {
  board: { raid: Raid[]; daci: Daci[]; postmortems: PostMortem[] };
  save: (register: 'raid' | 'daci' | 'postmortems', id: string | null, body: unknown) => Promise<unknown>; remove: (register: 'raid' | 'daci' | 'postmortems', id: string) => Promise<unknown>;
}
/** The bones of a cause diagram: the first half lies above the spine. */
export type Causes = readonly (readonly [id: string, name: string])[];

/** A small form that starts anew with each record. */
export function Editor({ title, children, onSave, onDelete, name, disabled }: { title: string; children: ReactNode; onSave: () => void; onDelete?: () => void; name: string; disabled?: boolean }) {
  return <Panel title={title} actions={onDelete && <ConfirmDelete itemName={name} onDelete={onDelete} />}><form className="space-y-3" onSubmit={(event) => { event.preventDefault(); onSave(); }}>{children}<Button type="submit" size="sm" disabled={disabled}>Save</Button></form></Panel>;
}
function useDraft<T extends object>(item: T): [T, <K extends keyof T>(key: K, value: T[K]) => void] {
  const [draft, setDraft] = useState(item);
  useEffect(() => setDraft(item), [item]);
  return [draft, (key, value) => setDraft((now) => ({ ...now, [key]: value }))];
}

// ----------------------------------------------------------------------- RAID

const KINDS: Record<RaidKind, string> = { risk: 'Risk', assumption: 'Assumption', issue: 'Issue', dependency: 'Dependency' };
const RAID_STATUS = ['open', 'mitigated', 'validated', 'falsified', 'closed'] as const;

export function RaidCanvas({ swe, selected, pick }: { swe: Registers; selected: string | null; pick: (id: string) => void }) {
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

export function RaidEditor({ swe, item, onGone }: { swe: Registers; item: Raid; onGone: () => void }) {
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

export function DaciEditor({ swe, item, onGone }: { swe: Registers; item: Daci; onGone: () => void }) {
  const [draft, set] = useDraft(item);
  return <Editor title="Decision" name={item.topic} onDelete={() => void swe.remove('daci', item.daci_id).then((gone) => gone && onGone())} onSave={() => void swe.save('daci', item.daci_id, { topic: draft.topic, driver: draft.driver, contributors: draft.contributors.filter(Boolean), informed: draft.informed.filter(Boolean) })}>
    <Field layout="stacked" label="Topic"><Input required maxLength={300} value={draft.topic} onChange={(event) => set('topic', event.target.value)} /></Field>
    <Field layout="stacked" label="Driver" hint="A person or an agent."><Input required maxLength={200} value={draft.driver} onChange={(event) => set('driver', event.target.value)} /></Field>
    <p className="text-xs"><span className="text-muted-foreground">Approver:</span> you, and nobody else. The database takes no agent and no second person here.</p>
    <Field layout="stacked" label="Contributors" hint="One on each line."><Textarea rows={2} value={draft.contributors.join('\n')} onChange={(event) => set('contributors', event.target.value.split('\n'))} /></Field>
    <Field layout="stacked" label="Informed" hint="One on each line."><Textarea rows={2} value={draft.informed.join('\n')} onChange={(event) => set('informed', event.target.value.split('\n'))} /></Field>
  </Editor>;
}

export function DaciCanvas({ swe, selected, pick }: { swe: Registers; selected: string | null; pick: (id: string) => void }) {
  return <Panel title="Who decides what" bodyClassName="p-0">{!swe.board.daci.length ? <NoSource>No decision is assigned yet.</NoSource> : <Table><TableHeader><TableRow>{['Topic', 'Driver', 'Approver', 'Contributors', 'Informed'].map((one) => <TableHead key={one}>{one}</TableHead>)}</TableRow></TableHeader>
    <TableBody>{swe.board.daci.map((one) => <TableRow key={one.daci_id} className={cn(selected === one.daci_id && 'bg-primary/10')}><TableCell><button type="button" className="text-left font-medium" onClick={() => pick(one.daci_id)}>{one.topic}</button></TableCell><TableCell>{one.driver}</TableCell><TableCell><Badge variant="secondary">You</Badge></TableCell><TableCell>{one.contributors.join(', ')}</TableCell><TableCell>{one.informed.join(', ')}</TableCell></TableRow>)}</TableBody></Table>}</Panel>;
}

// --------------------------------------------------------------- post-mortems

function Fishbone({ item, causes }: { item: PostMortem; causes: Causes }) {
  return <div className="space-y-2 text-xs"><div className="grid grid-cols-3 gap-2">{causes.map(([id, name], index) => <div key={id} className={cn('border-primary/40 px-2 py-1', index < 3 ? 'border-b-2' : 'order-last border-t-2')}><p className="font-medium">{name}</p><ul className="text-muted-foreground">{(item.causes[id] ?? []).map((one) => <li key={one}>{one}</li>)}</ul></div>)}</div><p className="rounded bg-destructive/15 px-2 py-1 text-center font-medium">{item.title}</p></div>;
}

export function PostMortems({ swe, selected, pick, causes, title }: { swe: Registers; selected: string | null; pick: (id: string) => void; causes: Causes; title: string }) {
  const item = swe.board.postmortems.find((one) => one.postmortem_id === selected);
  return <>
    <Panel title={title} bodyClassName="p-0">{!swe.board.postmortems.length ? <NoSource>None yet.</NoSource> : <ul className="divide-y divide-border text-xs">{swe.board.postmortems.map((one) => <li key={one.postmortem_id}><button type="button" onClick={() => pick(one.postmortem_id)} className={cn('flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-muted/40', selected === one.postmortem_id && 'bg-primary/10')}><Badge variant="outline">{one.kind === 'retro' ? 'Retro' : 'Incident'}</Badge><span className="min-w-0 flex-1 truncate">{one.title}</span><span className="text-muted-foreground">{one.occurred_on}, {one.status}</span></button></li>)}</ul>}</Panel>
    {item && <Panel title="Causes"><Fishbone item={item} causes={causes} />{item.whys.length > 0 && <ol className="mt-3 space-y-1 text-xs">{item.whys.map((why, index) => <li key={index} style={{ paddingLeft: `${index}rem` }}><span className="text-muted-foreground">Why {index + 1}:</span> {why}</li>)}</ol>}</Panel>}
  </>;
}

export function PostMortemEditor({ swe, item, onGone, causes }: { causes: Causes; swe: Registers; item: PostMortem; onGone: () => void }) {
  const [draft, set] = useDraft(item);
  return <Editor title={draft.kind === 'retro' ? 'Retro' : 'Incident'} name={item.title} onDelete={() => void swe.remove('postmortems', item.postmortem_id).then((gone) => gone && onGone())}
    onSave={() => void swe.save('postmortems', item.postmortem_id, { kind: draft.kind, title: draft.title, occurred_on: draft.occurred_on, source_ref: draft.source_ref, whys: draft.whys.map((one) => one.trim()).filter(Boolean), causes: Object.fromEntries(Object.entries(draft.causes).map(([id, list]) => [id, list.map((one) => one.trim()).filter(Boolean)])), regression_rule: draft.regression_rule, status: draft.status })}>
    <Field layout="stacked" label="Title"><Input required maxLength={300} value={draft.title} onChange={(event) => set('title', event.target.value)} /></Field>
    <div className="grid grid-cols-2 gap-2"><Choice layout="stacked" label="Kind" value={draft.kind} onChange={(value) => set('kind', value as PostMortem['kind'])} options={[{ value: 'incident', label: 'Incident' }, { value: 'retro', label: 'Retro' }]} /><Field layout="stacked" label="Date"><Input type="date" required value={draft.occurred_on} onChange={(event) => set('occurred_on', event.target.value)} /></Field></div>
    <fieldset className="space-y-1"><legend className="text-xs font-medium text-muted-foreground">Five whys</legend>{Array.from({ length: Math.min(5, draft.whys.length + 1) }, (_, index) => <Input key={index} aria-label={`Why ${index + 1}`} placeholder={`Why ${index + 1}`} value={draft.whys[index] ?? ''} onChange={(event) => set('whys', Object.assign([...draft.whys], { [index]: event.target.value }))} />)}</fieldset>
    {causes.map(([id, name]) => <Field key={id} layout="stacked" label={name}><Textarea rows={1} className="min-h-0" value={(draft.causes[id] ?? []).join('\n')} onChange={(event) => set('causes', { ...draft.causes, [id]: event.target.value.split('\n') })} /></Field>)}
    <Field layout="stacked" label="Rule or test that would have caught it" hint="Without it, this cannot be closed."><Textarea rows={2} value={draft.regression_rule} onChange={(event) => set('regression_rule', event.target.value)} /></Field>
    <Choice layout="stacked" label="Status" value={draft.status} onChange={(value) => set('status', value as PostMortem['status'])} options={['open', 'closed']} />
  </Editor>;
}
