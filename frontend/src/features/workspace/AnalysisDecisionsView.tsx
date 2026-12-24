// Decision Support for research: method choices logged as they are made (exclusions, the test, outlier
// handling, deviations from the preregistration, the venue), each with its reason and date, exported as
// the paper's "deviations from the protocol" and researcher-choices section.
import { currentSearch } from '../../services/address';
import { useState } from 'react';
import { FileText, FlaskConical, Plus, Trash2 } from 'lucide-react';
import { createCoreAPI } from '@modulo/core';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, cn } from '@/ui';
import type { WorkspaceViewProps } from './plugins/types';
import { ToolEmpty, ToolPage } from './workspaceTools/ToolPage';
import { useLifeCollection } from './useLifeCollection';
import { newLifeId } from './lifeStore';
import { ANALYSIS_KINDS, PREREGISTRATION, analysisLogMarkdown } from './decisionSupport';

const blank = () => ({ kind: ANALYSIS_KINDS[0] as string, choice: '', reason: '', alternatives: '', impact: '', preregistration: PREREGISTRATION[0] as string, date: new Date().toISOString().slice(0, 10) });
const PREREG_CLASS: Record<string, string> = { 'Deviation from preregistration': 'text-warning', 'Not covered by the preregistration': 'text-info' };

export function AnalysisDecisionsView({ navigateView }: WorkspaceViewProps) {
  const [projects] = useLifeCollection('research-projects');
  const [data, persist] = useLifeCollection('analysis-decisions');
  const [projectId, setProjectId] = useState(() => new URLSearchParams(currentSearch()).get('topic') ?? projects.records[0]?.id ?? '');
  const project = projects.records.find((item) => item.id === projectId) ?? projects.records[0];
  const [draft, setDraft] = useState(blank);
  const [filter, setFilter] = useState('All');
  const [note, setNote] = useState<{ id: number; title: string }>();
  const [error, setError] = useState('');
  const entries = data.records.filter((item) => item.projectId === project?.id).sort((a, b) => (b.date ?? '').localeCompare(a.date ?? ''));
  const shown = entries.filter((item) => filter === 'All' || item.category === filter || item.values.preregistration === filter);
  const deviations = entries.filter((item) => item.values.preregistration === 'Deviation from preregistration').length;

  if (!projects.records.length) return <ToolPage title="Analysis decisions" icon={FlaskConical}>
    <ToolEmpty icon={FlaskConical} title="No research topics yet">Analysis decisions are logged per research topic. Create one in Deep Research first.</ToolEmpty>
  </ToolPage>;
  const add = () => {
    if (!draft.choice.trim() || !project) return;
    persist((current) => ({ ...current, records: [{ id: newLifeId('record'), title: draft.choice.trim().slice(0, 1000), status: 'Logged', category: draft.kind, date: draft.date, projectId: project.id,
      recurrence: 'Once', favorite: false, tags: [], checklist: [], log: [], values: { reason: draft.reason.trim(), alternatives: draft.alternatives.trim(), impact: draft.impact.trim(), preregistration: draft.preregistration, loggedAt: new Date().toISOString() } }, ...current.records] }));
    setDraft({ ...blank(), kind: draft.kind, preregistration: draft.preregistration }); setNote(undefined);
  };
  return <ToolPage title="Analysis decisions" icon={FlaskConical} wide
    description={`${entries.length} logged${deviations ? ` · ${deviations} deviation${deviations === 1 ? '' : 's'} from the preregistration` : ''}`}
    actions={<Select value={project?.id ?? ''} onValueChange={(value) => { setProjectId(value); setNote(undefined); }}><SelectTrigger aria-label="Research topic" className="h-8 w-60"><SelectValue placeholder="Research topic" /></SelectTrigger>
      <SelectContent>{projects.records.map((item) => <SelectItem key={item.id} value={item.id}>{item.title.slice(0, 60)}</SelectItem>)}</SelectContent></Select>}>
    <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <section aria-label="Logged decisions" className="space-y-3">
        <div className="flex flex-wrap gap-1">{['All', 'Deviation from preregistration', ...new Set(entries.map((item) => item.category))].map((value) =>
          <Button key={value} size="sm" variant={filter === value ? 'secondary' : 'ghost'} className="h-7 text-xs" onClick={() => setFilter(value)}>{value === 'Deviation from preregistration' ? 'Deviations' : value}</Button>)}</div>
        {!shown.length ? <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">Nothing logged{filter !== 'All' ? ' here' : ''} yet. Log each choice when you make it, with the reason; you will need both when writing the methods and answering reviewers.</p>
          : <ol className="space-y-2">{shown.map((item) => <li key={item.id} className="space-y-1 rounded-lg border border-border bg-card p-3 text-sm">
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1"><p className="text-xs text-muted-foreground">{item.date} · {item.category} · <span className={cn(PREREG_CLASS[item.values.preregistration])}>{item.values.preregistration}</span></p><p className="font-medium">{item.title}</p></div>
              <Button size="icon-sm" variant="ghost" aria-label="Delete entry" onClick={() => persist((current) => ({ ...current, records: current.records.filter((entry) => entry.id !== item.id) }))}><Trash2 /></Button>
            </div>
            {item.values.reason && <p className="text-xs"><span className="text-muted-foreground">Why: </span>{item.values.reason}</p>}
            {item.values.alternatives && <p className="text-xs"><span className="text-muted-foreground">Considered: </span>{item.values.alternatives}</p>}
            {item.values.impact && <p className="text-xs"><span className="text-muted-foreground">Effect on results: </span>{item.values.impact}</p>}
          </li>)}</ol>}
      </section>
      <aside className="space-y-3">
        <form className="space-y-2 rounded-lg border border-border bg-card p-3" onSubmit={(event) => { event.preventDefault(); add(); }}>
          <h3 className="text-xs font-semibold">Log a decision</h3>
          <div className="grid grid-cols-2 gap-2">
            <Select value={draft.kind} onValueChange={(kind) => setDraft({ ...draft, kind })}><SelectTrigger aria-label="Kind" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{ANALYSIS_KINDS.map((kind) => <SelectItem key={kind} value={kind}>{kind}</SelectItem>)}</SelectContent></Select>
            <Input aria-label="Date" type="date" value={draft.date} onChange={(event) => setDraft({ ...draft, date: event.target.value })} className="h-8 text-xs" />
          </div>
          <Textarea aria-label="Decision" rows={2} value={draft.choice} onChange={(event) => setDraft({ ...draft, choice: event.target.value })} placeholder="e.g. Excluded 12 participants who failed the attention check" />
          <Textarea aria-label="Reason" rows={2} value={draft.reason} onChange={(event) => setDraft({ ...draft, reason: event.target.value })} placeholder="Why" />
          <Input aria-label="Alternatives considered" value={draft.alternatives} onChange={(event) => setDraft({ ...draft, alternatives: event.target.value })} placeholder="Alternatives considered" className="h-8 text-xs" />
          <Input aria-label="Effect on results" value={draft.impact} onChange={(event) => setDraft({ ...draft, impact: event.target.value })} placeholder="Effect on results, if known (e.g. robust either way)" className="h-8 text-xs" />
          <div className="grid gap-1"><Label className="text-xs">Preregistration</Label>
            <Select value={draft.preregistration} onValueChange={(preregistration) => setDraft({ ...draft, preregistration })}><SelectTrigger aria-label="Preregistration" className="h-8 text-xs"><SelectValue /></SelectTrigger>
              <SelectContent>{PREREGISTRATION.map((value) => <SelectItem key={value} value={value}>{value}</SelectItem>)}</SelectContent></Select></div>
          <Button size="sm" disabled={!draft.choice.trim()}><Plus />Log decision</Button>
        </form>
        <section className="space-y-2 rounded-lg border border-border p-3 text-sm">
          <p className="text-xs text-muted-foreground">Export the log as the “deviations from the protocol” and researcher-choices section of the paper.</p>
          {note ? <Button size="sm" variant="ghost" onClick={() => navigateView(`notes?note=${note.id}`)}><FileText />Open “{note.title.slice(0, 30)}”</Button>
            : <Button size="sm" variant="outline" disabled={!entries.length || !project} onClick={() => void createCoreAPI().createNote(`Analysis decisions: ${project!.title}`.slice(0, 200), analysisLogMarkdown(project!.title, entries), ['research', 'methods'])
              .then((created) => setNote({ id: created.id, title: created.title })).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)))}><FileText />Write methods note</Button>}
          {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
        </section>
      </aside>
    </div>
  </ToolPage>;
}
