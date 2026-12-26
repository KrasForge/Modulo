import { readLegacyValue } from '../../../services/legacy/browserLegacyStorage';
import { useSearchParams } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import type { WorkspaceViewProps } from '../plugins/types';
import { lifeStoreKey, type LifeRecord } from '../lifeStore';
import { decisionIsDue, newLearningRecord, reviewDecision, validateDecision } from '../learningTools';
import { FilterTabs, ToolEmpty, ToolPage } from './ToolPage';
import { Archive, ArchiveRestore, Download, Pencil, Plus, Scale, Trash2 } from 'lucide-react';
import { Button, Combobox, Input, Label, Textarea, cn } from '@/ui';
import { SearchInput } from '../viewkit';
import { DecisionMatrixPanel } from './DecisionMatrixPanel';
import { HandOffMenu } from '../FlowControls';
import { emptyMatrix } from '../decisionMatrix';
import { flowFrom, handoffText, useIncomingHandoff } from '../useIncomingHandoff';
import { download, useAction, useToolStore } from './shared';
import { emptyDecisions, validateDecisions } from './decisions';
import { DecisionCalibration } from './DecisionCalibration';
import { useHandoffs } from '../useHandoffs';
import { DecisionConsult, DecisionEvidence, DecisionReadiness, DecisionScenarios, DecisionTripwires, DecisionTriageFields, OutsideViewPanel } from './DecisionSupportPanels';
import { useTripwireSync } from './useTripwireSync';
import { hasTripped } from '../decisionSupport';

const id = 'decision-journal';
const fields = [['choice', 'Chosen option'], ['alternatives', 'Alternatives'], ['evidence', 'Supporting evidence'], ['assumptions', 'Assumptions'], ['expectedOutcome', 'Expected outcome'], ['premortem', 'Pre-mortem: a year from now this failed. Why?']] as const;
const HELD = [['yes', 'Held'], ['partly', 'Partly'], ['no', 'Didn’t hold']] as const;
export default function DecisionJournalView({ data, onOpenNote }: WorkspaceViewProps) {
  const [params] = useSearchParams();
  const store = useToolStore(id, emptyDecisions, validateDecisions); const action = useAction();
  const [draft, setDraft] = useState<LifeRecord>(); const [selected, setSelected] = useState('');
  const [query, setQuery] = useState(''); const [filter, setFilter] = useState('All');
  const [outcome, setOutcome] = useState(''); const [lessons, setLessons] = useState(''); const [held, setHeld] = useState('');
  const flow = useHandoffs();
  const reviewHandoff = useRef<string | null>(null);
  const [legacy, setLegacy] = useState(() => readLegacyValue(lifeStoreKey(id)));
  useEffect(() => { setSelected(params.get('decision') ?? ''); setDraft(undefined); setOutcome(''); setLessons(''); setHeld(''); }, [params]);
  const decision = store.value.records.find(record => record.id === selected);
  // Tripwires whose condition is met are tripped and saved here (and on the Hub), so the decision comes up early.
  useTripwireSync(store.value.records, store.ready, updates => void store.save(previous => ({ ...previous, records: previous.records.map(record => updates.has(record.id) ? { ...record, values: { ...record.values, ...updates.get(record.id) } } : record) })).catch(() => undefined));
  const saveValues = (id: string, values: Record<string, string>) => void action.run(() => store.save(previous => ({ ...previous, records: previous.records.map(record => record.id === id ? { ...record, values: { ...record.values, ...values } } : record) })));
  const records = store.value.records.filter(record => (filter === 'All' || (filter === 'Due' ? decisionIsDue(record) : record.status === filter)) && `${record.title} ${Object.values(record.values).join(' ')}`.toLowerCase().includes(query.toLowerCase()));
  const FILTERS = ['All', 'Due', 'Pending review', 'Reviewed', 'Archived'];
  const countOf = (value: string) => store.value.records.filter(record => value === 'All' || (value === 'Due' ? decisionIsDue(record) : record.status === value)).length;
  const startNew = () => { setDraft(newLearningRecord('Pending review', 'Personal')); setSelected(''); };
  // Deep Research, Exploration and Problem-Solving hand decisions over: open them as prefilled drafts.
  const incoming = useIncomingHandoff();
  const fromHandoff = useRef<string | null>(null);
  useEffect(() => {
    const handoff = incoming.handoff;
    if (!handoff) return;
    // Iteration's "Review the outcome" opens the decision itself (selected from ?decision=).
    if (handoff.ref?.startsWith('decision-review:')) { reviewHandoff.current = handoff.id; incoming.consume(); return; }
    const record = newLearningRecord('Pending review', handoff.from === 'Problem-Solving' ? 'Problem' : 'Personal');
    const lines = (handoff.note ?? '').split('\n').map(line => line.replace(/^[-*\d.)\s]+/, '').trim()).filter(Boolean);
    const options = handoff.from === 'Problem-Solving' ? lines.slice(0, 6) : [];
    setDraft({ ...record, title: handoff.title, values: { ...record.values, flowFrom: flowFrom(handoff), evidence: handoffText(handoff),
      ...(options.length ? { alternatives: options.join('\n'), matrix: JSON.stringify(emptyMatrix('', options.join('\n'))) } : {}) } });
    setSelected('');
    fromHandoff.current = handoff.id;
    incoming.consume();
    // Prefill once when the handoff arrives.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incoming.handoff?.id]);
  const newButton = <Button size="sm" disabled={!store.ready || action.busy} onClick={startNew}><Plus />New decision</Button>;
  return <ToolPage title="Decision Journal" icon={Scale} wide notice={<>{store.notice}{action.alert}</>}
    description={`${store.value.records.length} decisions · ${countOf('Due')} due for review`}
    actions={<>{newButton}<Button size="sm" variant="ghost" disabled={!store.ready} onClick={() => download('decision-journal.json', store.value)} aria-label="Export journal"><Download /></Button></>}
    toolbar={<><FilterTabs label="Decision filter" value={filter} onChange={setFilter} options={FILTERS.map(value => ({ value, label: value, count: countOf(value) }))} />
      <SearchInput className="ml-auto" value={query} onChange={setQuery} label="Search decisions" /></>}>
    {legacy && <section className="space-y-2 rounded-lg border border-warning/40 bg-warning/10 p-4 text-sm"><p>Decisions from the earlier browser journal are available. Review them before copying them into this account.</p>
      <details><summary className="cursor-pointer">Preview browser journal</summary><pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap text-xs">{legacy}</pre></details>
      <Button size="sm" variant="outline" disabled={!store.ready || action.busy} onClick={() => void action.run(async () => {
        const incoming = validateDecisions(JSON.parse(legacy));
        await store.save(previous => ({ ...previous, records: [...previous.records, ...incoming.records.filter(record => !previous.records.some(old => old.id === record.id))] })); setLegacy(null);
      })}>Copy browser decisions into this account</Button><p className="text-xs text-muted-foreground">The original browser journal is retained for recovery. Existing decision IDs are preserved.</p>
    </section>}
    {store.value.records.length === 0 && !draft ? (
      <ToolEmpty icon={Scale} title="No decisions yet">Write down the choice, the alternatives, what you expect to happen and how sure you are. On the review date, compare the outcome with the prediction.</ToolEmpty>
    ) : (
    <div className="grid gap-6 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
      <section aria-label="Decisions" className="space-y-3">
        <DecisionCalibration records={store.value.records} />
        {!records.length ? <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No matching decisions.</p> : (
          <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">{records.map(record => <li key={record.id} className={cn('px-3 py-2', record.id === selected && !draft ? 'bg-muted' : 'hover:bg-muted/40')}>
            <button className="w-full text-left text-sm font-medium" disabled={action.busy} onClick={() => { setSelected(record.id); setDraft(undefined); setOutcome(''); setLessons(''); }}>{record.title}</button>
            <p className="flex gap-2 text-xxs text-muted-foreground"><span className={decisionIsDue(record) ? 'text-warning' : ''}>{hasTripped(record) && record.status === 'Pending review' ? 'Tripwire tripped' : decisionIsDue(record) ? 'Due for review' : record.status}</span>{record.date && <span>Review {record.date}</span>}{record.values.confidence && <span>{record.values.confidence}% sure</span>}</p>
          </li>)}</ul>
        )}
      </section>
      <div className="min-w-0">
    {draft && <form className="rounded-lg border border-border bg-card p-4" onSubmit={e => { e.preventDefault(); void action.run(async () => {
      validateDecision(draft); const saved = { ...draft, title: draft.title.trim(), values: { ...draft.values, decidedAt: draft.values.decidedAt || new Date().toISOString() } }; await store.save(previous => ({ ...previous, records: [saved, ...previous.records.filter(record => record.id !== draft.id)] })); setSelected(draft.id); setDraft(undefined);
      if (fromHandoff.current) { incoming.complete(fromHandoff.current, `Became decision: ${draft.title.trim()}`); fromHandoff.current = null; }
    }); }}><fieldset disabled={!store.ready || action.busy} className="grid gap-3 sm:grid-cols-2"><legend className="mb-3 text-base font-semibold">{store.value.records.some(record => record.id === draft.id) ? 'Edit decision' : 'New decision'}</legend>
      <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="decision-title">Title</Label><Input id="decision-title" required value={draft.title} onChange={e => setDraft({ ...draft, title: e.target.value })} /></div>
      <DecisionTriageFields draft={draft} onChange={setDraft} />
      <OutsideViewPanel draft={draft} records={store.value.records} onOpen={id => { setSelected(id); setDraft(undefined); }} />
      {fields.map(([key, label]) => <div key={key} className={cn('grid gap-1.5', (key === 'choice' || key === 'expectedOutcome' || key === 'premortem') && 'sm:col-span-2')}><Label htmlFor={`decision-${key}`}>{label}</Label><Textarea id={`decision-${key}`} rows={2} required={key === 'choice' || key === 'expectedOutcome'} value={draft.values[key] ?? ''} onChange={e => setDraft({ ...draft, values: { ...draft.values, [key]: e.target.value } })} /></div>)}
      <div className="grid gap-1.5"><Label htmlFor="decision-confidence">Confidence (%)</Label><Input id="decision-confidence" type="number" min="0" max="100" value={draft.values.confidence ?? ''} onChange={e => setDraft({ ...draft, values: { ...draft.values, confidence: e.target.value } })} /></div>
      <div className="grid gap-1.5"><Label htmlFor="decision-date">Review date</Label><Input id="decision-date" type="date" value={draft.date ?? ''} onChange={e => setDraft({ ...draft, date: e.target.value || undefined })} /></div>
      <div className="grid gap-1.5 sm:col-span-2"><Label htmlFor="decision-note">Evidence note</Label><Combobox id="decision-note" aria-label="Evidence note" className="w-full" value={draft.values.sourceNoteId ?? ''} onValueChange={sourceNoteId => setDraft({ ...draft, values: { ...draft.values, sourceNoteId } })} options={[{ value: '', label: 'None' }, ...data.notes.map(note => ({ value: String(note.id), label: note.title }))]} /></div>
      <div className="flex gap-2 sm:col-span-2"><Button size="sm">Save decision</Button><Button size="sm" type="button" variant="ghost" onClick={() => setDraft(undefined)}>Cancel</Button></div>
    </fieldset></form>}
    {decision && !draft && <section className="space-y-4 rounded-lg border border-border bg-card p-4">
      <div className="flex flex-wrap items-start gap-2">
        <div className="min-w-0 flex-1"><h2 className="text-base font-semibold">{decision.title}</h2><p className="text-xs text-muted-foreground">{decisionIsDue(decision) ? 'Due for review' : decision.status}{decision.date && ` · Review ${decision.date}`} · Confidence {decision.values.confidence ? `${decision.values.confidence}%` : 'not recorded'}</p></div>
        <fieldset disabled={action.busy || !store.ready} className="flex gap-1">
          <Button size="sm" variant="ghost" onClick={() => setDraft(decision)}><Pencil />Edit decision</Button>
          <Button size="sm" variant="ghost" aria-label={decision.status === 'Archived' ? 'Unarchive decision' : 'Archive decision'} onClick={() => void action.run(() => store.save(previous => ({ ...previous, records: previous.records.map(record => record.id === decision.id ? { ...record, status: record.status === 'Archived' ? record.values.reviewedOn ? 'Reviewed' : 'Pending review' : 'Archived' } : record) })))}>{decision.status === 'Archived' ? <ArchiveRestore /> : <Archive />}</Button>
          <Button size="sm" variant="ghost" className="text-destructive" aria-label="Delete decision" onClick={() => { if (window.confirm('Delete this decision and its review history?')) void action.run(async () => { await store.save(previous => ({ ...previous, records: previous.records.filter(record => record.id !== decision.id) })); setSelected(''); }); }}><Trash2 /></Button>
        </fieldset>
      </div>
      {decision.values.held && <p className="text-xs"><span className="text-muted-foreground">Outcome check: </span><span className={decision.values.held === 'yes' ? 'text-success' : decision.values.held === 'no' ? 'text-destructive' : 'text-warning'}>{HELD.find(([value]) => value === decision.values.held)?.[1]}</span>{decision.values.confidence && <span className="text-muted-foreground"> at {decision.values.confidence}% confidence</span>}</p>}
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-2">{[...fields, ['actualOutcome', 'Actual outcome'], ['lessons', 'Lessons learned']].map(([key, label]) => <div key={key} className={key === 'expectedOutcome' || key === 'actualOutcome' ? 'rounded-md bg-muted/40 p-3' : ''}><dt className="text-xs font-medium text-muted-foreground">{label}</dt><dd className={cn('whitespace-pre-wrap text-sm', !decision.values[key] && 'text-muted-foreground')}>{decision.values[key] || 'Not recorded'}</dd></div>)}</dl>
      <DecisionReadiness decision={decision} />
      {decision.values.flowFrom && <p className="text-xs text-muted-foreground">Came from {decision.values.flowFrom}</p>}
      <div className="flex flex-wrap gap-2">
        {decision.values.sourceNoteId && <Button size="sm" variant="outline" onClick={() => onOpenNote(Number(decision.values.sourceNoteId))}>Open evidence note</Button>}
        <HandOffMenu from="Decision Support" origin="decision journal" variant="outline" item={{ title: decision.title, note: [decision.values.choice && `Decision: ${decision.values.choice}`, decision.values.expectedOutcome && `Expected: ${decision.values.expectedOutcome}`].filter(Boolean).join('\n'), ref: `decision-journal:${decision.id}`, kind: 'decision' }} />
      </div>
      <DecisionMatrixPanel key={decision.id} decision={decision} disabled={action.busy || !store.ready}
        onSave={values => saveValues(decision.id, values)} />
      <DecisionEvidence decision={decision} disabled={action.busy || !store.ready} onSave={values => saveValues(decision.id, values)} />
      <DecisionTripwires decision={decision} disabled={action.busy || !store.ready} onSave={values => saveValues(decision.id, values)} />
      <DecisionScenarios key={`${decision.id}:${decision.values.choice}:${decision.values.alternatives}`} decision={decision} disabled={action.busy || !store.ready} onSave={values => saveValues(decision.id, values)} />
      <DecisionConsult key={decision.id} decision={decision} disabled={action.busy || !store.ready} onSave={values => saveValues(decision.id, values)} onOpenNote={onOpenNote} />
      <fieldset disabled={action.busy || !store.ready} className="grid gap-3 border-t border-border pt-4 sm:grid-cols-2">
        <legend className="sr-only">Review</legend>
        <div className="grid gap-1.5"><Label htmlFor="decision-actual">Actual outcome</Label><Textarea id="decision-actual" rows={2} value={outcome} onChange={e => setOutcome(e.target.value)} /></div>
        <div className="grid gap-1.5"><Label htmlFor="decision-lessons">Lessons learned</Label><Textarea id="decision-lessons" rows={2} value={lessons} onChange={e => setLessons(e.target.value)} /></div>
        <div className="flex flex-wrap items-center gap-2 sm:col-span-2" role="radiogroup" aria-label="Did the expected outcome hold?">
          <span className="text-xs text-muted-foreground">Did “{decision.values.expectedOutcome?.slice(0, 60) || 'the expected outcome'}” hold?</span>
          {HELD.map(([value, label]) => <Button key={value} type="button" size="sm" role="radio" aria-checked={held === value} variant={held === value ? 'secondary' : 'outline'} onClick={() => setHeld(value)}>{label}</Button>)}
        </div>
        <div className="sm:col-span-2"><Button size="sm" disabled={!outcome.trim() || !held} onClick={() => void action.run(async () => {
          await store.save(previous => ({ ...previous, records: previous.records.map(record => record.id === decision.id ? { ...reviewDecision(record, outcome, lessons), values: { ...reviewDecision(record, outcome, lessons).values, held } } : record) }));
          const open = flow.handoffs.find(item => item.ref === `decision-review:${decision.id}` && item.status !== 'done' && item.status !== 'dropped');
          const handoffId = reviewHandoff.current ?? open?.id;
          if (handoffId) void flow.update(handoffId, { status: 'done', outcome: `Reviewed: ${HELD.find(([value]) => value === held)?.[1] ?? held}` }).catch(() => undefined);
          reviewHandoff.current = null; setOutcome(''); setLessons(''); setHeld('');
        })}>Complete review</Button></div>
      </fieldset>
      {decision.log.length > 0 && <div className="border-t border-border pt-3"><h3 className="text-sm font-semibold">Review history</h3><ol className="mt-2 space-y-2">{decision.log.map(log => <li key={log.id} className="text-sm"><time className="text-xs text-muted-foreground">{log.date}</time><p className="whitespace-pre-wrap">{log.title}</p></li>)}</ol></div>}
    </section>}
    {!draft && !decision && <ToolEmpty icon={Scale} title="Pick a decision">Open a decision to compare its expected and actual outcome.</ToolEmpty>}
      </div>
    </div>
    )}
  </ToolPage>;
}
