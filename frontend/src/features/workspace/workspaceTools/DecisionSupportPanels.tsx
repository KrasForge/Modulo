// The Decision Journal's support panels: triage and the bias checklist while drafting, the outside
// view from similar past decisions, and on a saved decision its readiness, evidence claims, assumption
// tripwires, scenarios, the people consulted and the decision memo.
import { useState } from 'react';
import { AlertTriangle, Compass, FileText, Plus, ShieldAlert, Trash2, Users } from 'lucide-react';
import { createCoreAPI } from '@modulo/core';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, cn } from '@/ui';
import { newLifeId, type LifeRecord } from '../lifeStore';
import { useLifeCollection } from '../useLifeCollection';
import { parseMatrix } from '../decisionMatrix';
import {
  BIASES, DECISION_CATEGORIES, DEPTH_INFO, REVERSIBILITY, STAKES, TRIPWIRE_KIND, checkedBiases, claimIdsOf, consultations, decisionDepth, decisionEvidenceAlerts,
  decisionMemo, depthGaps, outsideView, parseScenarios, parseTripwires, scenarioProblem, type Scenario, type Tripwire, type TripwireKind,
} from '../decisionSupport';

type Values = Record<string, string>;
const pct = (value: number) => `${Math.round(value * 100)}%`;
const box = 'space-y-2 rounded-md border border-border p-3';

// ── Drafting ───────────────────────────────────────────────────────────────
export function DecisionTriageFields({ draft, onChange }: { draft: LifeRecord; onChange: (next: LifeRecord) => void }) {
  const depth = decisionDepth(draft.values.reversibility, draft.values.stakes);
  const set = (values: Values) => onChange({ ...draft, values: { ...draft.values, ...values } });
  const biases = checkedBiases(draft);
  return <div className="grid gap-3 sm:col-span-2 sm:grid-cols-3">
    <div className="grid gap-1.5"><Label>Can it be undone?</Label>
      <Select value={draft.values.reversibility ?? ''} onValueChange={(reversibility) => set({ reversibility })}><SelectTrigger aria-label="Reversibility"><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{REVERSIBILITY.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
    <div className="grid gap-1.5"><Label>What is at stake?</Label>
      <Select value={draft.values.stakes ?? ''} onValueChange={(stakes) => set({ stakes })}><SelectTrigger aria-label="Stakes"><SelectValue placeholder="Choose" /></SelectTrigger>
        <SelectContent>{STAKES.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
    <div className="grid gap-1.5"><Label>Category</Label>
      <Select value={draft.category} onValueChange={(category) => onChange({ ...draft, category })}><SelectTrigger aria-label="Category"><SelectValue /></SelectTrigger>
        <SelectContent>{[...new Set([...DECISION_CATEGORIES, draft.category])].map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select></div>
    {depth && <p role="status" className={cn('rounded-md border p-2 text-xs sm:col-span-3', depth === 'full' ? 'border-warning/40 bg-warning/5' : 'border-border bg-muted/30')}>
      <span className="font-medium">{DEPTH_INFO[depth].label}.</span> {DEPTH_INFO[depth].advice}</p>}
    {depth === 'quick' && <div className="grid gap-1.5"><Label htmlFor="decision-decide-by">Decide by</Label>
      <Input id="decision-decide-by" type="date" value={draft.values.decideBy ?? ''} onChange={(event) => set({ decideBy: event.target.value })} /></div>}
    {depth && depth !== 'quick' && <fieldset className="space-y-1 sm:col-span-3">
      <legend className="text-xs font-medium">Bias check</legend>
      {BIASES.map((bias) => <label key={bias.id} className="flex items-start gap-2 text-xs">
        <input type="checkbox" className="mt-0.5" checked={biases.has(bias.id)} onChange={(event) => { const next = new Set(biases); if (event.target.checked) next.add(bias.id); else next.delete(bias.id); set({ biases: [...next].join(',') }); }} />
        <span><span className="font-medium">{bias.label}:</span> {bias.question}</span></label>)}
    </fieldset>}
  </div>;
}

/** Similar past decisions from your own journal: how they turned out and what you learned. */
export function OutsideViewPanel({ draft, records, onOpen }: { draft: LifeRecord; records: LifeRecord[]; onOpen: (id: string) => void }) {
  const view = outsideView(draft, records);
  if (!view.similar.length) return null;
  return <section aria-label="Outside view" className={cn(box, 'text-xs sm:col-span-2')}>
    <h3 className="flex items-center gap-1.5 font-semibold"><Compass className="size-3.5" aria-hidden="true" />Outside view: {view.similar.length} similar past decisions</h3>
    {view.heldRate !== undefined ? <p>Of {view.reviewed} reviewed, the expected outcome held {pct(view.heldRate)} of the time. Set your confidence with that in mind.</p>
      : <p className="text-muted-foreground">None of them is reviewed yet.</p>}
    <ul className="space-y-0.5">{view.similar.slice(0, 5).map((item) => <li key={item.id}><button type="button" className="hover:underline" onClick={() => onOpen(item.id)}>{item.title.slice(0, 90)}</button>
      <span className="text-muted-foreground"> · {item.values.held === 'yes' ? 'held' : item.values.held === 'no' ? 'didn’t hold' : item.values.held === 'partly' ? 'partly held' : item.status.toLowerCase()}</span></li>)}</ul>
    {view.lessons.length > 0 && <div><p className="font-medium">Lessons you recorded</p>{view.lessons.map((item) => <p key={item.decision.id} className="text-muted-foreground">“{item.lesson.slice(0, 200)}” ({item.decision.title.slice(0, 40)})</p>)}</div>}
  </section>;
}

// ── Saved decision ─────────────────────────────────────────────────────────
interface PanelProps { decision: LifeRecord; disabled?: boolean; onSave: (values: Values) => void }

export function DecisionReadiness({ decision }: { decision: LifeRecord }) {
  const depth = decisionDepth(decision.values.reversibility, decision.values.stakes);
  if (!depth) return null;
  const gaps = depthGaps(decision, parseMatrix(decision.values.matrix));
  const due = depth === 'quick' && decision.values.decideBy && decision.values.decideBy < new Date().toISOString().slice(0, 10);
  return <p role="status" className={cn('rounded-md border p-2 text-xs', gaps.length ? 'border-warning/40 bg-warning/5' : 'border-border')}>
    <span className="font-medium">{DEPTH_INFO[depth].label}</span> · {decision.values.reversibility?.toLowerCase()}, {decision.values.stakes?.toLowerCase()} stakes
    {gaps.length ? <> · <span className="font-medium text-warning">Not ready to commit:</span> {gaps.join('; ')}.</> : depth === 'full' ? ' · Ready: matrix, pre-mortem and a second opinion are done.' : ''}
    {due && <span className="text-warning"> · The time box ended {decision.values.decideBy}: pick one.</span>}
  </p>;
}

export function DecisionEvidence({ decision, disabled, onSave }: PanelProps) {
  const [claims] = useLifeCollection('evidence-claims');
  const [sources] = useLifeCollection('evidence-library');
  const [query, setQuery] = useState('');
  const ids = claimIdsOf(decision);
  const linked = ids.map((id) => claims.records.find((claim) => claim.id === id)).filter((claim): claim is LifeRecord => Boolean(claim));
  const alerts = decisionEvidenceAlerts(decision, claims.records, sources.records);
  const candidates = query.trim().length < 2 ? [] : claims.records.filter((claim) => !ids.includes(claim.id) && claim.title.toLowerCase().includes(query.toLowerCase())).slice(0, 6);
  const save = (next: string[]) => onSave({ claimIds: next.join(',') });
  return <section aria-label="Evidence claims" className={box}>
    <h3 className="text-sm font-semibold">Evidence from research</h3>
    {alerts.length > 0 && <div role="alert" className="space-y-0.5 rounded-md border border-warning/40 bg-warning/5 p-2 text-xs">
      <p className="flex items-center gap-1 font-medium"><AlertTriangle className="size-3.5" aria-hidden="true" />The evidence behind this decision changed</p>
      {alerts.map((alert, index) => <p key={index}>{alert.claim ? `“${alert.claim.title.slice(0, 80)}” ` : ''}{alert.detail}</p>)}</div>}
    {linked.length ? <ul className="space-y-1 text-xs">{linked.map((claim) => <li key={claim.id} className="flex items-start gap-2">
      <span className="min-w-0 flex-1">{claim.title} <span className={cn('text-muted-foreground', ['Contested', 'Refuted'].includes(claim.status) && 'text-warning')}>({claim.status.toLowerCase()})</span></span>
      <Button size="icon-sm" variant="ghost" aria-label={`Unlink ${claim.title.slice(0, 40)}`} disabled={disabled} onClick={() => save(ids.filter((id) => id !== claim.id))}><Trash2 /></Button></li>)}</ul>
      : <p className="text-xs text-muted-foreground">Link the Deep Research claims this decision rests on; you’ll be told when one becomes contested or loses its source.</p>}
    {claims.records.length > 0 && <Input aria-label="Find a claim" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Find a claim to link…" className="h-8 text-xs" />}
    {candidates.length > 0 && <ul className="space-y-0.5 text-xs">{candidates.map((claim) => <li key={claim.id}><button type="button" disabled={disabled} className="text-left hover:underline" onClick={() => { save([...ids, claim.id]); setQuery(''); }}>
      <Plus className="mr-1 inline size-3" aria-hidden="true" />{claim.title.slice(0, 100)} <span className="text-muted-foreground">({claim.status.toLowerCase()})</span></button></li>)}</ul>}
  </section>;
}

export function DecisionTripwires({ decision, disabled, onSave }: PanelProps) {
  const [claims] = useLifeCollection('evidence-claims');
  const wires = parseTripwires(decision);
  const [draft, setDraft] = useState<{ text: string; kind: TripwireKind; due: string; claimId: string; keyword: string }>({ text: '', kind: 'date', due: '', claimId: '', keyword: '' });
  const save = (next: Tripwire[]) => onSave({ tripwires: JSON.stringify(next), tripped: next.some((wire) => wire.state === 'tripped') ? 'yes' : '' });
  const assumptions = (decision.values.assumptions ?? '').split('\n').map((line) => line.replace(/^[-*\d.)\s]+/, '').trim()).filter((line) => line && !wires.some((wire) => wire.text === line));
  const ready = draft.text.trim() && (draft.kind === 'manual' || (draft.kind === 'date' && draft.due) || (draft.kind === 'claim' && draft.claimId) || (draft.kind === 'feed' && draft.keyword.trim()));
  return <section aria-label="Tripwires" className={box}>
    <h3 className="flex items-center gap-1.5 text-sm font-semibold"><ShieldAlert className="size-4" aria-hidden="true" />What would tell you it was wrong</h3>
    <p className="text-xs text-muted-foreground">Each assumption or kill criterion gets a check. A tripped one brings the review forward.</p>
    {wires.length > 0 && <ul className="space-y-1 text-xs">{wires.map((wire) => <li key={wire.id} className="flex items-start gap-2">
      <span className={cn('mt-0.5 size-2 shrink-0 rounded-full', wire.state === 'tripped' ? 'bg-destructive' : wire.state === 'cleared' ? 'bg-muted-foreground/40' : 'bg-success')} aria-hidden="true" />
      <span className="min-w-0 flex-1"><span className={cn(wire.state === 'cleared' && 'line-through')}>{wire.text}</span>
        <span className="text-muted-foreground"> · {wire.kind === 'date' ? `check on ${wire.due}` : wire.kind === 'claim' ? `claim: ${claims.records.find((claim) => claim.id === wire.claimId)?.title.slice(0, 50) ?? 'deleted'}` : wire.kind === 'feed' ? `feeds mention “${wire.keyword}”` : 'manual'}</span>
        {wire.state === 'tripped' && <span className="block text-destructive">Tripped {wire.trippedAt}: {wire.reason}</span>}</span>
      {wire.state !== 'tripped' && <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={disabled} onClick={() => save(wires.map((item) => item.id === wire.id ? { ...item, state: 'tripped', trippedAt: new Date().toISOString().slice(0, 10), reason: 'Marked by you.' } : item))}>Tripped</Button>}
      {wire.state !== 'cleared' && <Button size="sm" variant="ghost" className="h-6 text-xs" disabled={disabled} onClick={() => save(wires.map((item) => item.id === wire.id ? { ...item, state: 'cleared' } : item))}>{wire.state === 'tripped' ? 'Still fine' : 'Clear'}</Button>}
      <Button size="icon-sm" variant="ghost" aria-label="Remove tripwire" disabled={disabled} onClick={() => save(wires.filter((item) => item.id !== wire.id))}><Trash2 /></Button>
    </li>)}</ul>}
    {assumptions.length > 0 && <p className="text-xs">From your assumptions: {assumptions.slice(0, 4).map((line) => <button key={line} type="button" className="mr-2 text-primary hover:underline" onClick={() => setDraft({ ...draft, text: line })}>{line.slice(0, 50)}</button>)}</p>}
    <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_11rem_10rem_auto]">
      <Input aria-label="Tripwire" value={draft.text} onChange={(event) => setDraft({ ...draft, text: event.target.value })} placeholder="e.g. If fewer than 20 sign-ups by June, stop" className="h-8 text-xs" />
      <Select value={draft.kind} onValueChange={(kind) => setDraft({ ...draft, kind: kind as TripwireKind })}><SelectTrigger aria-label="How it is checked" className="h-8 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>{(Object.keys(TRIPWIRE_KIND) as TripwireKind[]).map((kind) => <SelectItem key={kind} value={kind}>{TRIPWIRE_KIND[kind]}</SelectItem>)}</SelectContent></Select>
      {draft.kind === 'date' ? <Input aria-label="Check date" type="date" value={draft.due} onChange={(event) => setDraft({ ...draft, due: event.target.value })} className="h-8 text-xs" />
        : draft.kind === 'feed' ? <Input aria-label="Keyword" value={draft.keyword} onChange={(event) => setDraft({ ...draft, keyword: event.target.value })} placeholder="Keyword" className="h-8 text-xs" />
          : draft.kind === 'claim' ? <Select value={draft.claimId} onValueChange={(claimId) => setDraft({ ...draft, claimId })}><SelectTrigger aria-label="Claim" className="h-8 text-xs"><SelectValue placeholder="Claim" /></SelectTrigger>
            <SelectContent>{claims.records.slice(0, 200).map((claim) => <SelectItem key={claim.id} value={claim.id}>{claim.title.slice(0, 60)}</SelectItem>)}</SelectContent></Select> : <span />}
      <Button size="sm" className="h-8" disabled={disabled || !ready} onClick={() => { save([...wires, { id: newLifeId('check'), text: draft.text.trim(), kind: draft.kind, state: 'watching',
        ...(draft.kind === 'date' ? { due: draft.due } : draft.kind === 'claim' ? { claimId: draft.claimId } : draft.kind === 'feed' ? { keyword: draft.keyword.trim() } : {}) }]); setDraft({ text: '', kind: draft.kind, due: '', claimId: '', keyword: '' }); }}><Plus />Add</Button>
    </div>
  </section>;
}

export function DecisionScenarios({ decision, disabled, onSave }: PanelProps) {
  const options = [decision.values.choice, ...(decision.values.alternatives ?? '').split('\n')].map((item) => item?.trim()).filter((item): item is string => Boolean(item)).slice(0, 6);
  const stored = parseScenarios(decision);
  const [rows, setRows] = useState<Scenario[]>(() => options.map((option) => stored.find((item) => item.option === option) ?? { option, best: '', likely: '', worst: '', pBest: 0, pLikely: 0, pWorst: 0 }));
  const [open, setOpen] = useState(stored.length > 0);
  if (!options.length) return null;
  if (!open) return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Write best, likely and worst cases</Button>;
  const set = (index: number, patch: Partial<Scenario>) => setRows(rows.map((row, i) => (i === index ? { ...row, ...patch } : row)));
  return <section aria-label="Scenarios" className={box}>
    <h3 className="text-sm font-semibold">Scenarios</h3>
    <p className="text-xs text-muted-foreground">For each option: what the best, likely and worst case look like, with rough probabilities.</p>
    {rows.map((row, index) => <div key={row.option} className="space-y-1 border-t border-border pt-2 first:border-0 first:pt-0">
      <p className="text-xs font-medium">{row.option}{row.option === decision.values.choice && <span className="text-muted-foreground"> (chosen)</span>}</p>
      <div className="grid gap-1.5 sm:grid-cols-3">{(['best', 'likely', 'worst'] as const).map((key) => {
        const pKey = key === 'best' ? 'pBest' : key === 'likely' ? 'pLikely' : 'pWorst';
        return <div key={key} className="flex gap-1">
          <Input aria-label={`${row.option}: ${key} case`} value={row[key]} onChange={(event) => set(index, { [key]: event.target.value })} placeholder={`${key[0].toUpperCase()}${key.slice(1)} case`} className="h-8 text-xs" />
          <Input aria-label={`${row.option}: ${key} case probability`} type="number" min={0} max={100} value={row[pKey] || ''} onChange={(event) => set(index, { [pKey]: Math.max(0, Math.min(100, Number(event.target.value) || 0)) })} placeholder="%" className="h-8 w-16 text-xs" />
        </div>;
      })}</div>
      {scenarioProblem(row) && (row.best || row.likely || row.worst) && <p className="text-xs text-warning">{scenarioProblem(row)}</p>}
    </div>)}
    <Button size="sm" disabled={disabled} onClick={() => onSave({ scenarios: JSON.stringify(rows.filter((row) => row.best || row.likely || row.worst)) })}>Save scenarios</Button>
  </section>;
}

export function DecisionConsult({ decision, disabled, onSave, onOpenNote }: PanelProps & { onOpenNote: (id: number) => void }) {
  const asked = consultations(decision);
  const [who, setWho] = useState('');
  const [input, setInput] = useState('');
  const [stakeholders, setStakeholders] = useState(decision.values.stakeholders ?? '');
  const [memo, setMemo] = useState<{ id: number; title: string }>();
  const [error, setError] = useState('');
  return <section aria-label="Consult" className={box}>
    <h3 className="flex items-center gap-1.5 text-sm font-semibold"><Users className="size-4" aria-hidden="true" />People</h3>
    <div className="grid gap-1.5"><Label htmlFor="decision-stakeholders" className="text-xs">Who is affected</Label>
      <Textarea id="decision-stakeholders" rows={2} value={stakeholders} onChange={(event) => setStakeholders(event.target.value)} onBlur={() => stakeholders !== (decision.values.stakeholders ?? '') && onSave({ stakeholders })} placeholder="e.g. co-authors, the team, my partner" /></div>
    {asked.length > 0 && <ul className="space-y-1 text-xs">{asked.map((item) => <li key={item.id} className="flex items-start gap-2"><span className="min-w-0 flex-1"><span className="font-medium">{item.who}</span> <span className="text-muted-foreground">({item.at})</span>: {item.input || <span className="text-muted-foreground">no input recorded</span>}</span>
      <Button size="icon-sm" variant="ghost" aria-label={`Remove ${item.who}`} disabled={disabled} onClick={() => onSave({ consulted: JSON.stringify(asked.filter((entry) => entry.id !== item.id)) })}><Trash2 /></Button></li>)}</ul>}
    <div className="grid gap-2 sm:grid-cols-[10rem_minmax(0,1fr)_auto]">
      <Input aria-label="Who you asked" value={who} onChange={(event) => setWho(event.target.value)} placeholder="Who you asked" className="h-8 text-xs" />
      <Input aria-label="What they said" value={input} onChange={(event) => setInput(event.target.value)} placeholder="What they said" className="h-8 text-xs" />
      <Button size="sm" className="h-8" disabled={disabled || !who.trim()} onClick={() => { onSave({ consulted: JSON.stringify([...asked, { id: newLifeId('check'), who: who.trim(), input: input.trim(), at: new Date().toISOString().slice(0, 10) }]) }); setWho(''); setInput(''); }}><Plus />Add</Button>
    </div>
    <div className="flex flex-wrap items-center gap-2">
      {memo ? <Button size="sm" variant="ghost" onClick={() => onOpenNote(memo.id)}><FileText />Open “{memo.title.slice(0, 40)}”</Button>
        : <Button size="sm" variant="outline" disabled={disabled} onClick={() => void createCoreAPI().createNote(`Decision memo: ${decision.title}`.slice(0, 200), decisionMemo(decision), ['decision'])
          .then((note) => setMemo({ id: note.id, title: note.title })).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))}><FileText />Write decision memo</Button>}
      <span className="text-xs text-muted-foreground">Context, options, choice, why, and what would change it, as a note to share.</span>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
  </section>;
}
