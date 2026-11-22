// Deep Research → Research projects: every Noesis research topic started from Explore (or added by ID),
// with its question, status, budget use, definition of done and pinned sources.
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { createCoreAPI } from '@modulo/core';
import { AlertTriangle, CheckCircle2, Compass, FileText, FlaskConical, Loader2, Map as MapIcon, Pause, Play, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { Button, Input, Progress, Textarea, cn } from '@/ui';
import type { WorkspaceViewProps } from '../types';
import { usePluginState } from '../usePluginState';
import { useLifeCollection, useLifeCollections } from '../../useLifeCollection';
import { MAX_ACTIVE_TOPICS, bundleFor, bundleMarkdown, type Bundle } from '../../researchBundle';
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
    {data.records.length === 0 ? (
      <ToolEmpty icon={FlaskConical} title="No research projects yet" action={<Button size="sm" onClick={() => navigateView('information-intake')}><Compass />Go to Explore</Button>}>
        Start one from a saved page in an Exploration (“Research this source”), or track an existing Noesis project by its ID.
      </ToolEmpty>
    ) : (
      <div className="grid gap-4 xl:grid-cols-2">
        {data.records.map((record) => <ProjectCard key={record.id} record={record} refresh={refresh}
          bundle={bundleFor(record.id, claims, sources, annotations)} allSources={sources}
          onStatus={(status) => patch(record.id, { status })} onValues={(values) => patch(record.id, { values })}
          onOpen={() => void openSession(record)}
          onRemove={() => { if (window.confirm('Stop tracking this project here? It stays in Noesis.')) persist((current) => ({ ...current, records: current.records.filter((item) => item.id !== record.id) })); }}
          onTitle={(title) => persist((current) => ({ ...current, records: current.records.map((item) => item.id === record.id && item.title !== title ? { ...item, title } : item) }))} />)}
      </div>
    )}
  </ToolPage>;
}

function ProjectCard({ record, refresh, bundle, allSources, onStatus, onValues, onOpen, onRemove, onTitle }: { record: LifeRecord; refresh: number; bundle: Bundle; allSources: LifeRecord[]; onStatus: (status: string) => void; onValues: (values: Record<string, string>) => void; onOpen: () => void; onRemove: () => void; onTitle: (title: string) => void }) {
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
        <p className="text-xxs text-muted-foreground">{record.status} here · {projectId} · {namespace}{project ? ` · v${project.revision}` : ''}</p>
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
      <div><h3 className="text-xs font-semibold">Definition of done</h3>
        <ul className="mt-1 space-y-0.5">{project.success_criteria.map((criterion) => <li key={criterion} className="flex gap-1.5 text-xs"><CheckCircle2 className={cn('mt-0.5 size-3 shrink-0', done ? 'text-success' : 'text-muted-foreground')} />{criterion}</li>)}</ul></div>
      {pinned.length > 0 && <div><h3 className="text-xs font-semibold">Pinned sources</h3>
        <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">{pinned.map((link) => <li key={`${link.id}:${link.revision}`}>{link.id} · rev {link.revision} · {project.reference_availability?.find((item) => item.id === link.id)?.status ?? 'not checked'}</li>)}</ul></div>}
    </>}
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
      <Button size="sm" variant="outline" onClick={onOpen}><Compass />{record.values.sessionId ? 'Open session' : 'Open Explore'}</Button>
      <Button size="sm" variant="outline" onClick={() => void api.createNote(bundleMarkdown({ ...record, values: { ...record.values, brief, mentalModel: model } }, bundle, allSources).title, bundleMarkdown({ ...record, values: { ...record.values, brief, mentalModel: model } }, bundle, allSources).content, ['research-bundle']).then((created) => setNote({ id: created.id, title: created.title }))}><FileText />Write bundle note</Button>
      {note && <Link className="self-center text-xs text-primary hover:underline" to={`/app/notes?note=${note.id}`}>Open “{note.title}”</Link>}
      <Button size="sm" variant="ghost" asChild><Link to="/app/canvas"><MapIcon />Map</Link></Button>
      {record.status === 'Active'
        ? <><Button size="sm" variant="ghost" onClick={() => onStatus('Parked')}><Pause />Park</Button><Button size="sm" variant="ghost" onClick={() => onStatus('Done')}><CheckCircle2 />Done</Button></>
        : <Button size="sm" variant="ghost" onClick={() => onStatus('Active')}><Play />{record.status === 'Done' ? 'Reopen' : 'Activate'}</Button>}
      <Button size="sm" variant="ghost" className="ml-auto text-muted-foreground" aria-label="Stop tracking" onClick={onRemove}><Trash2 /></Button>
    </div>
  </article>;
}
