import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { WorkspaceViewProps } from '../plugins/types';
import { bodyOf, download, field, now, request, uid, useAction, useToolStore } from './shared';
import { ToolEmpty, ToolPage } from './ToolPage';
import { HandOffMenu } from '../FlowControls';
import { Check, CircleDot, Circle, Download, ListChecks, Play, Trash2, XCircle } from 'lucide-react';
import { Button, Label, Textarea, cn } from '@/ui';
import { emptyRunbooks, parseSteps, validateRunbooks, type RunStep } from './runbooks';

export default function RunbooksView({ data, onOpenNote }: WorkspaceViewProps) {
  const store = useToolStore('executable-runbooks', emptyRunbooks, validateRunbooks);
  const [params] = useSearchParams();
  const action = useAction(); const [noteId, setNoteId] = useState(''); const [selected, setSelected] = useState('');
  const [evidence, setEvidence] = useState(''); const [consent, setConsent] = useState(false);
  useEffect(() => { setSelected(params.get('run') ?? ''); setNoteId(params.get('note') ?? ''); setConsent(false); setEvidence(''); }, [params]);
  const run = store.value.runs.find(item => item.id === selected);
  const index = run?.steps.findIndex(step => step.state !== 'SUCCEEDED') ?? -1;
  const step = run && index >= 0 ? run.steps[index] : undefined;
  const updateStep = async (patch: Partial<RunStep>) => {
    await store.save(previous => ({ runs: previous.runs.map(item => item.id !== run?.id ? item : {
      ...item, steps: item.steps.map((old, i) => i === index ? { ...old, ...patch } : old),
    }) }));
  };
  const refresh = async (id: string) => {
    const receipt = await request<{ run: { state: string } }>(`/api/workflow-runs/${id}`);
    await updateStep({ state: receipt.run.state, ...(receipt.run.state === 'SUCCEEDED' ? { completedAt: now() } : {}) });
  };
  const stateIcon = (state: string, current: boolean) => state === 'SUCCEEDED' ? <Check className="size-3.5 text-success" />
    : ['FAILED', 'CANCELLED', 'DEAD_LETTER'].includes(state) ? <XCircle className="size-3.5 text-destructive" />
      : current ? <CircleDot className="size-3.5 text-primary" /> : <Circle className="size-3.5 text-muted-foreground" />;
  return <ToolPage title="Executable Runbooks" icon={ListChecks} wide notice={<>{store.notice}{action.alert}</>}
    description="Markdown checklists, run step by step">
    <div className="grid gap-6 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)]">
      <div className="space-y-4">
        <fieldset disabled={!store.ready || action.busy} className="space-y-2 rounded-lg border border-border bg-card p-4">
          <Label htmlFor="runbook-procedure">Procedure</Label>
          <div className="flex gap-2">
            <select id="runbook-procedure" aria-label="Procedure" className={cn(field, 'min-w-0 flex-1')} value={noteId} onChange={e => setNoteId(e.target.value)}><option value="">Choose note</option>{data.notes.map(note => <option key={note.id} value={note.id}>{note.title}</option>)}</select>
            <Button size="sm" disabled={!noteId} onClick={() => void action.run(async () => {
              const note = data.notes.find(item => item.id === Number(noteId)); if (!note) throw new Error('Note unavailable.');
              const next = { id: uid(), noteId: note.id, title: note.title, source: bodyOf(note), startedAt: now(), steps: parseSteps(bodyOf(note)) };
              await store.save(previous => ({ runs: [next, ...previous.runs] })); setSelected(next.id); setConsent(false); setEvidence('');
            })}><Play />Start run</Button>
          </div>
          <p className="text-xs text-muted-foreground">A step ending in <code className="break-all font-mono">[blueprint:name#trigger-id]</code> runs that Blueprint.</p>
        </fieldset>
        <section aria-label="Runs" className="space-y-2">
          <h2 className="text-sm font-semibold">Runs</h2>
          {store.value.runs.length === 0 ? <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">No runs yet.</p> : (
            <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">{store.value.runs.map(item => {
              const done = item.steps.filter(s => s.state === 'SUCCEEDED').length;
              return <li key={item.id}><button className={cn('w-full px-3 py-2 text-left', item.id === selected ? 'bg-muted' : 'hover:bg-muted/40')} disabled={action.busy} onClick={() => { setSelected(item.id); setConsent(false); setEvidence(''); }}
                aria-label={`${item.title} · ${done}/${item.steps.length} · ${new Date(item.startedAt).toLocaleString()}`}>
                <span className="flex items-center justify-between gap-2 text-sm"><span className="truncate font-medium">{item.title}</span><span className="shrink-0 text-xs tabular-nums text-muted-foreground">{done}/{item.steps.length}</span></span>
                <span className="mt-1 block h-1 overflow-hidden rounded-full bg-muted"><span className="block h-full bg-primary" style={{ width: `${item.steps.length ? (done / item.steps.length) * 100 : 0}%` }} /></span>
                <span className="mt-1 block text-xxs text-muted-foreground">{new Date(item.startedAt).toLocaleString()}</span>
              </button></li>;
            })}</ul>
          )}
        </section>
      </div>
      {run ? <section className="min-w-0 space-y-4 rounded-lg border border-border bg-card p-4">
        <div className="flex flex-wrap items-start gap-2"><h2 className="min-w-0 flex-1 text-base font-semibold">{run.title}</h2>
          <HandOffMenu from="Externalization" origin="runbook run" variant="outline" item={{ title: run.title, note: run.steps.map(item => `${item.label}: ${item.state}${item.evidence ? ` (${item.evidence})` : ''}`).join('\n').slice(0, 4000), ref: `executable-runbooks:${run.id}`, kind: 'procedure' }} />
          <Button size="sm" variant="outline" onClick={() => onOpenNote(run.noteId)}>Open source note</Button></div>
        <ol className="space-y-1">{run.steps.map((item, i) => <li key={item.requestId} aria-current={i === index ? 'step' : undefined} className={cn('flex gap-2 rounded-md px-2 py-1.5 text-sm', i === index && 'bg-muted')}>
          <span className="mt-0.5">{stateIcon(item.state, i === index)}</span>
          <div className="min-w-0 flex-1"><span>{item.label}</span> <span className="text-xxs text-muted-foreground">{item.state}</span>{item.runId && !run.imported && <> · <Link className="text-xs text-primary hover:underline" to={`/app/executions?run=${item.runId}`}>Execution and approvals</Link></>}{item.evidence && <p className="whitespace-pre-wrap text-xs text-muted-foreground">{item.evidence}</p>}</div>
        </li>)}</ol>
        {step && !run.imported && ['FAILED', 'CANCELLED', 'DEAD_LETTER'].includes(step.state) && <p role="status" className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm">This step did not succeed. Review its execution and approvals before starting a new run. Later steps remain blocked.</p>}
        {step && !run.imported && <fieldset disabled={action.busy || !store.ready} className="space-y-3 border-t border-border pt-4">
          <div className="grid gap-1.5"><Label htmlFor="runbook-evidence">Step evidence</Label><Textarea id="runbook-evidence" value={evidence} onChange={e => setEvidence(e.target.value)} /></div>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" className="size-4 accent-primary" checked={consent} onChange={e => setConsent(e.target.checked)} />{step.blueprint ? `Run ${step.blueprint} with this source note and its granted capabilities.` : 'I completed this manual step.'}</label>
          <div className="flex flex-wrap gap-2">
            {step.blueprint ? <><Button size="sm" disabled={!consent || !!step.runId} onClick={() => void action.run(async () => {
              await updateStep({ state: 'REQUESTED', evidence });
              const result = await request<{ runId: string }>(`/api/blueprints/${encodeURIComponent(step.blueprint!)}/run`, { requestId: step.requestId, noteId: run.noteId, triggerId: step.trigger, confirmed: true });
              await updateStep({ runId: result.runId, state: 'RUNNING' }); setConsent(false); setEvidence('');
            })}>Execute step</Button>{step.runId && <Button size="sm" variant="outline" onClick={() => void action.run(() => refresh(step.runId!))}>Refresh execution</Button>}</>
              : <Button size="sm" disabled={!consent} onClick={() => void action.run(async () => { await updateStep({ state: 'SUCCEEDED', evidence, completedAt: now() }); setConsent(false); setEvidence(''); })}>Complete step</Button>}
          </div>
        </fieldset>}
        {run.imported && <p role="status" className="text-sm text-muted-foreground">Imported historical receipt. It cannot execute or resume actions; start a new run from the procedure note.</p>}
        {!step && <p role="status" className="flex items-center gap-1.5 text-sm text-success"><Check className="size-4" />Run complete.</p>}
        <details className="text-sm"><summary className="cursor-pointer text-muted-foreground">Procedure snapshot</summary><pre className="mt-2 whitespace-pre-wrap rounded-md bg-muted/40 p-3 font-sans text-xs">{run.source}</pre></details>
        <div className="flex flex-wrap gap-2 border-t border-border pt-3">
          <Button size="sm" variant="ghost" onClick={() => download(`runbook-${run.id}.json`, run)}><Download />Export receipt</Button>
          <Button size="sm" variant="ghost" className="text-destructive" disabled={action.busy || !store.ready || (!run.imported && run.steps.some(s => ['REQUESTED', 'RUNNING', 'QUEUED', 'WAITING', 'RETRY_WAIT'].includes(s.state)))} onClick={() => { if (window.confirm('Remove this runbook receipt? Workflow execution records remain available.')) void action.run(async () => { await store.save(previous => ({ runs: previous.runs.filter(item => item.id !== run.id) })); setSelected(''); }); }}><Trash2 />Remove receipt</Button>
        </div>
      </section> : <ToolEmpty icon={ListChecks} title="Start or pick a run">Choose a note whose Markdown checklist is the procedure. Each step needs evidence or a confirmation before the next one unlocks.</ToolEmpty>}
    </div>
  </ToolPage>;
}
