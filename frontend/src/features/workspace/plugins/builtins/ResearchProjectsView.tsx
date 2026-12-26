// Deep Research → Research projects: every Noesis research topic started from Explore (or added by ID),
// with its question, status, budget use, definition of done and pinned sources.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { createCoreAPI } from '@modulo/core';
import { AlertTriangle, BookOpenCheck, Brain, CheckCircle2, Compass, FileText, FlaskConical, Loader2, Pause, Play, Plus, RefreshCw, Send, Trash2 } from 'lucide-react';
import { claimFlashcards, criteriaProgress, evidenceAlerts, parseCriteria, type EvidenceAlert } from '../../researchInsights';
import { Button, Combobox, Input, Progress, Textarea, cn } from '@/ui';
import type { WorkspaceViewProps } from '../types';
import { usePluginState } from '../usePluginState';
import { useLifeCollection, useLifeCollections } from '../../useLifeCollection';
import { MAX_ACTIVE_TOPICS, bundleFor, bundleMarkdown, type Bundle } from '../../researchBundle';
import { useIncomingHandoff, flowFrom } from '../../useIncomingHandoff';
import { useFlowSend } from '../../useFlowSend';
import { exploreRoute } from '../../explore';
import { newLifeId } from '../../lifeStore';
import type { LifeRecord } from '../../lifeStore';
import { ToolEmpty, ToolPage } from '../../workspaceTools/ToolPage';
import { intakeCall } from './noesisIntakeApi';
import { RESEARCH_PROJECTS_ID, trackProject, used } from './researchProjects';

type Project = { project_id: string; revision: number; status: string; questions: string[]; success_criteria: string[];
  budget: { requests: number; tokens: number; usd_micros: number }; spent: { requests: number; tokens: number; usd_micros: number };
  links?: { kind: string; id: string; revision?: number }[];
  reference_availability?: { id: string; status: string }[] };

export default function ResearchProjectsView({ navigateView }: WorkspaceViewProps) {
  const [data, persist] = useLifeCollection(RESEARCH_PROJECTS_ID);
  const preferences = usePluginState<{ namespace: string; lastSessionId?: string }>('information-intake', 'preferences', { namespace: 'research' }, 'modulo.intake.preferences');
  const [projectId, setProjectId] = useState('');
  const [refresh, setRefresh] = useState(0);
  const evidence = useLifeCollections(['evidence-claims', 'evidence-library', 'reading-annotations']);
  const claims = evidence['evidence-claims']?.records ?? [];
  const sources = evidence['evidence-library']?.records ?? [];
  const annotations = evidence['reading-annotations']?.records ?? [];
  const active = data.records.filter((record) => record.status === 'Active').length;
  const [, persistSources] = useLifeCollection('evidence-library');
  // Internalization: claims of a topic become recall cards in the Flashcards deck named after it.
  const [cards, persistCards] = useLifeCollection('flashcards-spaced-repetition');
  const makeCards = (record: LifeRecord, bundle: Bundle) => {
    const made = claimFlashcards(record.title, bundle, sources, cards.records);
    if (made.length) persistCards((current) => ({ ...current, records: [...made, ...current.records] }));
    return made.length;
  };
  const { send } = useFlowSend();
  // Awareness and Exploration hand items to Deep Research: attach them to an active topic or open a candidate topic.
  const incoming = useIncomingHandoff();
  const handoff = incoming.handoff;
  const attach = (topicId: string, topicTitle: string) => {
    if (!handoff) return;
    persistSources((current) => {
      const existing = handoff.url ? current.records.find((item) => item.values.url === handoff.url) : undefined;
      if (existing) return { ...current, records: current.records.map((item) => item === existing ? { ...item, values: { ...item.values, researchProjectId: topicId } } : item) };
      return { ...current, records: [{ id: newLifeId('record'), title: handoff.title, status: 'Inbox', category: 'Web', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
        values: { url: handoff.url ?? '', researchProjectId: topicId, flowFrom: flowFrom(handoff) } }, ...current.records] };
    });
    incoming.complete(handoff.id, `Added to research topic: ${topicTitle}`); incoming.consume();
  };
  const candidate = () => {
    if (!handoff) return;
    persist((current) => ({ ...current, records: [{ id: newLifeId('record'), title: handoff.title, status: 'Candidate', category: 'Deep Research', recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [],
      values: { projectId: '', namespace: preferences.value.namespace, candidateUrl: handoff.url ?? '', candidateNote: [handoff.note, handoff.selection].filter(Boolean).join('\n\n').slice(0, 2000), flowFrom: flowFrom(handoff), startedAt: new Date().toISOString() } }, ...current.records] }));
    incoming.complete(handoff.id, 'Became a candidate research topic'); incoming.consume();
  };
  const decide = (record: LifeRecord, bundle: Bundle) => void send('Deep Research', 'Decision Support', {
    title: record.title, kind: 'topic', ref: `research-projects:${record.id}`,
    note: [record.values.brief && `Brief: ${record.values.brief}`, bundle.known.length && `Known:\n${bundle.known.map((claim) => `- ${claim.title}`).join('\n')}`,
      bundle.uncertain.length && `Uncertain:\n${bundle.uncertain.map((claim) => `- ${claim.title}`).join('\n')}`].filter(Boolean).join('\n\n').slice(0, 4000),
  }, 'research topic');
  const patch = (id: string, update: Partial<LifeRecord>) => persist((current) => ({ ...current, records: current.records.map((item) => item.id === id ? { ...item, ...update, values: { ...item.values, ...(update.values ?? {}) } } : item) }));
  const add = () => {
    if (!projectId.trim()) return;
    persist((current) => trackProject(current, { projectId: projectId.trim(), question: '', namespace: preferences.value.namespace }));
    setProjectId('');
  };
  const openSession = async (record: LifeRecord) => {
    if (record.values.sessionId) await preferences.set({ ...preferences.value, namespace: record.values.namespace || preferences.value.namespace, lastSessionId: record.values.sessionId });
    navigateView('information-intake');
  };

  return <ToolPage title="Research projects" icon={FlaskConical} wide
    description={`${active} of ${MAX_ACTIVE_TOPICS} active topics · each bundles its claims, sources, evidence cards, brief and mental model`}
    notice={active > MAX_ACTIVE_TOPICS ? <p role="status" className="flex items-center gap-2 rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm"><AlertTriangle className="size-4 text-warning" />{active} topics are active. Keep at most {MAX_ACTIVE_TOPICS}: park or finish one before going deeper.</p> : undefined}
    actions={<>
      <form className="flex gap-2" onSubmit={(event) => { event.preventDefault(); add(); }}>
        <Input aria-label="Noesis project ID" value={projectId} onChange={(event) => setProjectId(event.target.value)} placeholder="Track a project by ID…" className="h-8 w-56" />
        <Button size="sm" variant="outline" disabled={!projectId.trim()}><Plus />Track</Button>
      </form>
      <Button size="sm" variant="ghost" aria-label="Refresh projects" onClick={() => setRefresh((value) => value + 1)}><RefreshCw /></Button>
    </>}>
    {handoff && <section aria-label="Incoming" className="space-y-2 rounded-lg border border-primary/40 bg-card p-4 text-sm">
      <p><span className="text-xs font-semibold uppercase tracking-wide text-primary">From {handoff.from}</span> · {handoff.url ? <a href={handoff.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">{handoff.title}</a> : <span className="font-medium">{handoff.title}</span>}</p>
      {(handoff.note || handoff.selection) && <p className="line-clamp-3 text-xs text-muted-foreground">{handoff.note || handoff.selection}</p>}
      <div className="flex flex-wrap gap-2">
        {data.records.filter((record) => record.status === 'Active').map((record) => <Button key={record.id} size="sm" variant="outline" onClick={() => attach(record.id, record.title)}>Add to “{record.title.slice(0, 40)}”</Button>)}
        <Button size="sm" onClick={candidate}><Plus />New candidate topic</Button>
        <Button size="sm" variant="ghost" onClick={incoming.consume}>Later</Button>
      </div>
    </section>}
    {data.records.length === 0 ? (
      <ToolEmpty icon={FlaskConical} title="No research projects yet" action={<Button size="sm" onClick={() => navigateView('information-intake')}><Compass />Go to Explore</Button>}>
        Start one from a saved page in an Exploration (“Research this source”), or track an existing Noesis project by its ID.
      </ToolEmpty>
    ) : (
      <div className="grid gap-4 xl:grid-cols-2">
        {data.records.map((record) => <ProjectCard key={record.id} record={record} refresh={refresh}
          bundle={bundleFor(record.id, claims, sources, annotations)} allSources={sources}
          onStatus={(status) => patch(record.id, { status })} onValues={(values) => patch(record.id, { values })}
          onDecide={() => decide(record, bundleFor(record.id, claims, sources, annotations))}
          alerts={evidenceAlerts(record.id, claims, sources)} cardsMade={cards.records.filter((card) => card.values.deck === record.title && card.values.source?.startsWith('claim:')).length}
          onCards={() => makeCards(record, bundleFor(record.id, claims, sources, annotations))} onExplore={() => navigateView(exploreRoute(record.title, record.values.candidateUrl))}
          onOpen={() => void openSession(record)}
          onRemove={() => { if (window.confirm('Stop tracking this project here? It stays in Noesis.')) persist((current) => ({ ...current, records: current.records.filter((item) => item.id !== record.id) })); }}
          onTitle={(title) => persist((current) => ({ ...current, records: current.records.map((item) => item.id === record.id && item.title !== title ? { ...item, title } : item) }))} />)}
      </div>
    )}
  </ToolPage>;
}

function ProjectCard({ record, refresh, bundle, allSources, alerts, cardsMade, onCards, onStatus, onValues, onDecide, onExplore, onOpen, onRemove, onTitle }: { record: LifeRecord; refresh: number; bundle: Bundle; allSources: LifeRecord[]; alerts: EvidenceAlert[]; cardsMade: number; onCards: () => number; onStatus: (status: string) => void; onValues: (values: Record<string, string>) => void; onDecide: () => void; onExplore: () => void; onOpen: () => void; onRemove: () => void; onTitle: (title: string) => void }) {
  const [decided, setDecided] = useState(false);
  const [carded, setCarded] = useState<number | null>(null);
  const api = useMemo(() => createCoreAPI(), []);
  const [note, setNote] = useState<{ id: number; title: string }>();
  const [brief, setBrief] = useState(record.values.brief ?? '');
  const [model, setModel] = useState(record.values.mentalModel ?? '');
  const [project, setProject] = useState<Project>();
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const namespace = record.values.namespace || 'research';
  const projectId = record.values.projectId;
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    if (!projectId) { setLoading(false); return () => { active = false; }; }
    void intakeCall<Project>('inspect_research_project', { namespace, project_id: projectId })
      .then((value) => { if (!active) return; setProject(value); if (value.questions?.[0]) onTitle(value.questions[0]); })
      .catch((cause) => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
    // onTitle is recreated every render; the project only needs reloading when its identity or refresh changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [namespace, projectId, refresh]);
  const pinned = project?.links?.filter((link) => link.kind === 'intake_source') ?? [];
  const done = project?.status && /complete|done|closed/i.test(project.status);
  return <article className="space-y-3 rounded-lg border border-border bg-card p-4">
    <div className="flex items-start gap-2">
      <div className="min-w-0 flex-1">
        <h2 className="text-sm font-semibold">{project?.questions?.[0] ?? record.title}</h2>
        <p className="text-xxs text-muted-foreground">{record.status} here · {projectId || 'candidate: start it in Explore from a saved page'} · {namespace}{project ? ` · v${project.revision}` : ''}</p>
        {record.values.flowFrom && <p className="text-xxs text-muted-foreground">from {record.values.flowFrom}</p>}
        {!projectId && record.values.candidateNote && <p className="mt-1 line-clamp-3 text-xs text-muted-foreground">{record.values.candidateNote}</p>}
      </div>
      {loading ? <Loader2 className="size-4 animate-spin text-muted-foreground" /> : project && <span className={cn('rounded px-1.5 py-0.5 text-xxs font-medium', done ? 'bg-success/15 text-success' : 'bg-primary/15 text-primary')}>{project.status}</span>}
    </div>
    {error && <p role="alert" className="text-xs text-destructive">Project unavailable: {error}</p>}
    {project && <>
      {project.questions.length > 1 && <ul className="list-inside list-disc text-xs text-muted-foreground">{project.questions.slice(1).map((question) => <li key={question}>{question}</li>)}</ul>}
      <div className="grid grid-cols-3 gap-3 text-xxs text-muted-foreground">
        {([['Requests', project.spent.requests, project.budget.requests, (n: number) => String(n)], ['Tokens', project.spent.tokens, project.budget.tokens, (n: number) => n.toLocaleString()],
          ['Spend', project.spent.usd_micros, project.budget.usd_micros, (n: number) => `$${(n / 1_000_000).toFixed(2)}`]] as const).map(([label, spent, budget, format]) =>
          <div key={label}><p>{label}</p><Progress value={used(spent, budget)} className="mt-1 h-1" /><p className="mt-0.5 tabular-nums">{format(spent)} / {format(budget)}</p></div>)}
      </div>
      <CriteriaChecklist criteria={project.success_criteria} raw={record.values.criteria} bundle={bundle} onChange={(criteria) => onValues({ criteria })} />
      {pinned.length > 0 && <div><h3 className="text-xs font-semibold">Pinned sources</h3>
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">{pinned.map((link) => <li key={`${link.id}:${link.revision}`}>{link.id} · rev {link.revision} · {project.reference_availability?.find((item) => item.id === link.id)?.status ?? 'not checked'}</li>)}</ul></div>}
    </>}
    {alerts.length > 0 && <details open className="rounded-md border border-warning/40 bg-warning/5 p-2">
      <summary className="cursor-pointer text-xs font-semibold text-warning"><AlertTriangle className="mr-1 inline size-3.5" />{alerts.length} evidence {alerts.length === 1 ? 'alert' : 'alerts'}</summary>
      <ul className="mt-1 space-y-1">{alerts.map((alert, index) => <li key={`${alert.claim.id}-${alert.kind}-${index}`} className="text-xs"><span className="font-medium">{alert.claim.title}</span> <span className="text-muted-foreground">· {alert.detail}</span></li>)}</ul>
    </details>}
    <div className="space-y-2 border-t border-border pt-3">
      <h3 className="text-xs font-semibold">Bundle <span className="font-normal text-muted-foreground">· {bundle.sources.length} sources · {bundle.annotations.length} evidence cards · link claims, sources and annotations with their “Research topic” field</span></h3>
      <div className="grid gap-2 sm:grid-cols-3">
        {([['Known', bundle.known, 'text-success'], ['Uncertain', bundle.uncertain, 'text-warning'], ['Unresolved', bundle.unresolved, 'text-muted-foreground']] as const).map(([label, items, tone]) =>
          <div key={label} className="rounded-md bg-muted/30 p-2"><p className={cn('text-xs font-semibold', tone)}>{label} <span className="tabular-nums">{items.length}</span></p>
            <ul className="mt-1 space-y-0.5 text-xxs">{items.slice(0, 4).map((claim) => <li key={claim.id} className="line-clamp-2">{claim.title}</li>)}{items.length > 4 && <li className="text-muted-foreground">+{items.length - 4} more</li>}</ul></div>)}
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <label className="grid gap-1 text-xs font-medium">L1 brief<Textarea rows={3} value={brief} onChange={(event) => setBrief(event.target.value)} onBlur={() => brief !== (record.values.brief ?? '') && onValues({ brief })} placeholder="What is known, in five sentences." /></label>
        <label className="grid gap-1 text-xs font-medium">Mental model<Textarea rows={3} value={model} onChange={(event) => setModel(event.target.value)} onBlur={() => model !== (record.values.mentalModel ?? '') && onValues({ mentalModel: model })} placeholder="How the pieces fit together." /></label>
      </div>
    </div>
    <div className="flex flex-wrap gap-2 border-t border-border pt-3">
      {projectId ? <Button size="sm" variant="outline" onClick={onOpen}><Compass />{record.values.sessionId ? 'Open session' : 'Open Explore'}</Button>
        : <Button size="sm" onClick={onExplore}><Compass />Start in Explore</Button>}
      <Button size="sm" variant="outline" disabled={decided} onClick={() => { onDecide(); setDecided(true); }}><Send />{decided ? 'Sent to Decision Support' : 'Decide on this'}</Button>
      <Button size="sm" variant="outline" disabled={!bundle.known.length && !bundle.uncertain.length}
        title="One recall card per known or uncertain claim, in a deck named after the topic"
        onClick={() => setCarded(onCards())}><Brain />{carded === null ? `Practice this${cardsMade ? ` (${cardsMade} cards)` : ''}` : carded ? `${carded} cards added` : 'All claims already carded'}</Button>
      <Button size="sm" variant="outline" onClick={() => void api.createNote(bundleMarkdown({ ...record, values: { ...record.values, brief, mentalModel: model } }, bundle, allSources).title, bundleMarkdown({ ...record, values: { ...record.values, brief, mentalModel: model } }, bundle, allSources).content, ['research-bundle']).then((created) => setNote({ id: created.id, title: created.title }))}><FileText />Write bundle note</Button>
      {note && <Link className="self-center text-xs text-primary hover:underline" to={`/app/notes?note=${note.id}`}>Open “{note.title}”</Link>}
      <Button size="sm" variant="outline" asChild><Link to={`/app/literature-search?topic=${encodeURIComponent(record.id)}`}><BookOpenCheck />Literature</Link></Button>
      <Button size="sm" variant="outline" asChild><Link to={`/app/analysis-decisions?topic=${encodeURIComponent(record.id)}`}><FlaskConical />Analysis decisions</Link></Button>
      {record.status === 'Active'
        ? <><Button size="sm" variant="ghost" onClick={() => onStatus('Parked')}><Pause />Park</Button><Button size="sm" variant="ghost" onClick={() => onStatus('Done')}><CheckCircle2 />Done</Button></>
        : <Button size="sm" variant="ghost" onClick={() => onStatus('Active')}><Play />{record.status === 'Done' ? 'Reopen' : 'Activate'}</Button>}
      <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" aria-label="Stop tracking" onClick={onRemove}><Trash2 /></Button>
    </div>
  </article>;
}

/** Definition of done as a checklist: tick each criterion and link the claims or sources that meet it. */
function CriteriaChecklist({ criteria, raw, bundle, onChange }: { criteria: string[]; raw?: string; bundle: Bundle; onChange: (value: string) => void }) {
  const state = parseCriteria(raw);
  const progress = criteriaProgress(criteria, state);
  const evidence = [...bundle.known, ...bundle.uncertain, ...bundle.unresolved, ...bundle.sources];
  const title = (id: string) => evidence.find((item) => item.id === id)?.title ?? id;
  const save = (criterion: string, next: { met: boolean; evidence: string[] }) => onChange(JSON.stringify({ ...state, [criterion]: next }));
  return <div className="space-y-1.5">
    <div className="flex items-center gap-2"><h3 className="text-xs font-semibold">Definition of done</h3>
      <span className="text-xxs tabular-nums text-muted-foreground">{progress.met}/{progress.total}</span>
      <Progress value={progress.ratio * 100} className="h-1 max-w-40 flex-1" aria-label="Definition of done progress" /></div>
    {progress.total > 0 && progress.met === progress.total && <p className="text-xxs text-success">Every criterion is met — time to stop researching and decide or write.</p>}
    <ul className="space-y-1">{criteria.map((criterion) => {
      const current = state[criterion] ?? { met: false, evidence: [] };
      return <li key={criterion} className="rounded-md bg-muted/30 px-2 py-1.5 text-xs">
        <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={current.met} onChange={(event) => save(criterion, { ...current, met: event.target.checked })} />
          <span className={cn(current.met && 'text-muted-foreground line-through')}>{criterion}</span></label>
        <div className="ml-5 mt-1 flex flex-wrap items-center gap-1">
          {current.evidence.map((id) => <span key={id} className="inline-flex items-center gap-1 rounded-full bg-background px-2 py-0.5 text-xxs">{title(id).slice(0, 50)}
            <button type="button" aria-label={`Unlink ${title(id)}`} className="text-muted-foreground hover:text-foreground" onClick={() => save(criterion, { ...current, evidence: current.evidence.filter((item) => item !== id) })}>×</button></span>)}
          {evidence.length > 0 && <Combobox
            aria-label={`Link evidence to ${criterion}`}
            className="h-6 px-1.5 text-xxs"
            value=""
            onValueChange={(next) => next && save(criterion, { ...current, evidence: [...new Set([...current.evidence, next])] })}
            options={[
              { value: '', label: '+ evidence' },
              ...evidence
                .filter((item) => !current.evidence.includes(item.id))
                .map((item) => ({ value: item.id, label: item.title.slice(0, 70) })),
            ]}
          />}
        </div>
      </li>;
    })}</ul>
  </div>;
}
