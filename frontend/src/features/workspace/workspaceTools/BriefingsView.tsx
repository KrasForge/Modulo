import { useEffect, useState, type ReactNode } from 'react';
import { CheckCheck, History } from 'lucide-react';
import { Button } from '@/ui';
import { Link } from 'react-router-dom';
import type { WorkspaceViewProps } from '../plugins/types';
import { usePlugins } from '../plugins/pluginsContext';
import { emptyDecisions, validateDecisions } from './decisions';
import { DECISION_JOURNAL_PLUGIN_ID } from '../foundationTools';
import { dayKey } from '../noteDates';
import { decisionIsDue } from '../learningTools';
import { bodyOf, fingerprint, now, object, request, useAction, useToolStore } from './shared';
import { ToolPage } from './ToolPage';

interface BriefingState { since: string; notes: Record<string, string>; plugins: string[] }
const empty: BriefingState = { since: '', notes: {}, plugins: [] };
function validate(value: unknown): BriefingState {
  const root = object(value); object(root.notes);
  if (typeof root.since !== 'string' || !Array.isArray(root.plugins) || root.plugins.some(id => typeof id !== 'string') || Object.values(root.notes as object).some(v => typeof v !== 'string')) throw new Error('Invalid briefing checkpoint.');
  return value as BriefingState;
}
export default function BriefingsView({ data, onOpenNote }: WorkspaceViewProps) {
  const store = useToolStore('workspace-briefings', empty, validate); const action = useAction(); const plugins = usePlugins();
  const [baseline, setBaseline] = useState<{ notes: typeof data.notes; hashes: Record<string, string> }>();
  const hashes = baseline?.notes === data.notes ? baseline.hashes : {}; const [failures, setFailures] = useState<{ id: string; blueprint_name?: string; error_class?: string }[]>([]); const [error, setError] = useState('');
  useEffect(() => { let active = true; void Promise.all(data.notes.map(async note => [String(note.id), await fingerprint([note.title, bodyOf(note), note.tags])])).then(pairs => { if (active) setBaseline({ notes: data.notes, hashes: Object.fromEntries(pairs) }); }).catch(() => { if (active) setError('Note changes could not be calculated.'); }); return () => { active = false; }; }, [data.notes]);
  useEffect(() => { let active = true; setFailures([]); setError(''); void request<{ items: typeof failures }>('/api/workflow-runs?state=FAILED&size=100' + (store.value.since ? `&after=${encodeURIComponent(store.value.since)}` : '')).then(result => { if (active) setFailures(result.items); }).catch(() => { if (active) setError('Workflow failures could not be loaded.'); }); return () => { active = false; }; }, [store.value.since]);
  const changed = data.notes.filter(note => hashes[note.id] && hashes[note.id] !== store.value.notes[note.id]);
  const removed = Object.keys(store.value.notes).filter(id => !data.notes.some(note => String(note.id) === id));
  const today = dayKey(new Date());
  const overdue = data.notes.flatMap(note => bodyOf(note).split('\n').filter(line => /^\s*[-*] \[ \]/.test(line)).flatMap(line => { const date = /(?:due::\s*|📅\s*)(\d{4}-\d{2}-\d{2})/.exec(line)?.[1]; return date && date < today ? [{ note, line, date }] : []; }));
  const installed = [...plugins.installedIds].sort();
  const pluginChanges = [...installed.filter(id => !store.value.plugins.includes(id)).map(id => `Installed: ${plugins.manifest(id)?.name ?? id}`), ...store.value.plugins.filter(id => !installed.includes(id)).map(id => `Removed: ${plugins.manifest(id)?.name ?? id}`)];
  const first = !store.value.since;
  const link = 'text-left text-sm hover:text-primary hover:underline';
  return <ToolPage title="What Changed?" icon={History}
    description={first ? 'First briefing — your current workspace becomes the baseline when you mark it read.' : `Since ${new Date(store.value.since).toLocaleString()}`}
    notice={<>{store.notice}{action.alert}</>}
    actions={<Button size="sm" disabled={!store.ready || action.busy || data.loading || baseline?.notes !== data.notes || !!error} onClick={() => void action.run(() => store.save({ since: now(), notes: hashes, plugins: installed }))}><CheckCheck />Mark briefing read</Button>}>
    <BriefingSection title="Notes" count={changed.length + removed.length} empty="No note changes.">
      {changed.map(note => { const kind = store.value.notes[note.id] ? 'Edited' : 'Added'; return <li key={note.id}><button className={link} aria-label={`${kind}: ${note.title}`} onClick={() => onOpenNote(note.id)}><span className="mr-2 rounded bg-muted px-1.5 py-0.5 text-xxs text-muted-foreground">{kind}</span>{note.title}</button></li>; })}
      {removed.map(id => <li key={id} className="text-sm text-muted-foreground">Removed or trashed: note #{id}</li>)}
    </BriefingSection>
    {plugins.isEnabled(DECISION_JOURNAL_PLUGIN_ID) && <DecisionReviews />}
    <BriefingSection title="Overdue checklist items" count={overdue.length} empty="Nothing overdue." hint="Recognizes unchecked note tasks with due:: YYYY-MM-DD or 📅 YYYY-MM-DD.">
      {overdue.map((item, index) => <li key={`${item.note.id}:${index}`}><button className={link} onClick={() => onOpenNote(item.note.id)}><span className="font-medium">{item.note.title}</span> <span className="text-muted-foreground">{item.line.replace(/^\s*[-*] \[ \]\s*/, '')}</span></button></li>)}
    </BriefingSection>
    <BriefingSection title="Failed workflows" count={failures.length} empty={error ? '' : 'No failed workflows.'}>
      {error && <li role="alert" className="text-sm text-destructive">{error}</li>}
      {failures.map(run => <li key={run.id}><Link className={link} to={`/app/executions?run=${run.id}`}>{run.blueprint_name ?? run.id} · <span className="text-destructive">{run.error_class ?? 'Failed'}</span></Link></li>)}
    </BriefingSection>
    <BriefingSection title="Plugins" count={first ? 0 : pluginChanges.length} empty={first ? `${installed.length} installed plugins become the baseline.` : 'No plugin changes.'}>
      {!first && pluginChanges.map(change => <li key={change} className="text-sm">{change}</li>)}
    </BriefingSection>
  </ToolPage>;
}

function BriefingSection({ title, count, empty, hint, children }: { title: string; count: number; empty: string; hint?: string; children?: ReactNode }) {
  return <section className="rounded-lg border border-border bg-card">
    <h2 className="flex items-center justify-between border-b border-border px-4 py-2 text-sm font-semibold">{title}<span className={count ? 'rounded-full bg-primary/15 px-2 text-xs tabular-nums text-primary' : 'text-xs tabular-nums text-muted-foreground'}>{count}</span></h2>
    <ul className="space-y-1.5 px-4 py-3">{children}{count === 0 && empty && <li className="text-sm text-muted-foreground">{empty}</li>}</ul>
    {hint && <p className="border-t border-border px-4 py-2 text-xxs text-muted-foreground">{hint}</p>}
  </section>;
}

function DecisionReviews() {
  const decisions = useToolStore(DECISION_JOURNAL_PLUGIN_ID, emptyDecisions, validateDecisions);
  const due = decisions.value.records.filter(record => decisionIsDue(record));
  return <>{decisions.notice}<BriefingSection title="Decision reviews" count={due.length} empty="No decisions due for review.">{due.map(record => <li key={record.id}><Link className="text-sm hover:text-primary hover:underline" to="/app/decision-journal">{record.title} · {record.date}</Link></li>)}</BriefingSection></>;
}
