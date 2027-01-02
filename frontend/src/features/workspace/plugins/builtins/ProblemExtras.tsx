// Problem-Solving additions around the Noesis trail, stored in Modulo per session: problem type and time
// box, the stuck detector and its moves, ranked hypotheses, evidence on steps, the "ask for help" draft,
// a literature lookup, the root cause on resolve, and the way back to what the problem interrupted.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import { BookOpenCheck, Clipboard, Compass, FileText, Hourglass, LifeBuoy, Loader2, Paperclip, Pause, Plus, RotateCcw, Sparkles, Trash2, Undo2 } from 'lucide-react';
import { createCoreAPI, type CoreNote } from '@modulo/core';
import { scholarServer, type ScholarWork } from '@/platform';
import { Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Textarea, cn } from '@/ui';
import { useLifeCollection } from '../../useLifeCollection';
import { newLifeId, type LifeRecord } from '../../lifeStore';
import { useHandoffs } from '../../useHandoffs';
import { exploreRoute } from '../../explore';
import { findByDoi, sourceFromWork } from '../../scholarly';
import { attachmentUrl, putAttachment } from '../../attachmentBlobs';
import type { Hypothesis, ProblemStepLike } from '../../batchThreeInsights';
import type { Raid, Scope, SwePackage } from '../../swe/sweApi';
import {
  attachReceiptAndAdvancePackage,
  clearPendingUphillLink,
  getPendingUphillLink,
  isAdvancingSessionMode,
  type UphillAdvancementResult,
  type UphillWorkspaceLink,
} from '../../uphillDiscovery';
import {
  DEFAULT_RATING, PROBLEM_TYPES, RECURRING, ROOT_CAUSES, URGENCY, blankMeta, fixNote, formatMinutes, helpRequest, isOpen, metaFromRecord, metaId, metaToRecord,
  nextHypothesis, problemType, stuckState, type Evidence, type ProblemMeta, type ProblemOrigin, type StartChoices,
} from '../../problemSupport';

// ── Starting a problem ─────────────────────────────────────────────────────
/** Problem type, urgency (which sets the time box) and the type's own fields and prompts. */
export function ProblemTypeFields({ value, onChange }: { value: StartChoices; onChange: (next: StartChoices) => void }) {
  const type = problemType(value.type);
  return <div className="grid gap-2 sm:col-span-2 sm:grid-cols-2">
    <div className="grid gap-1"><Label className="text-sm font-normal">Kind of problem</Label>
      <Select value={value.type} onValueChange={(next) => onChange({ ...value, type: next })}><SelectTrigger aria-label="Kind of problem"><SelectValue /></SelectTrigger>
        <SelectContent>{PROBLEM_TYPES.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}</SelectContent></Select></div>
    <div className="grid gap-1"><Label className="text-sm font-normal">Urgency</Label>
      <Select value={value.urgency} onValueChange={(urgency) => onChange({ ...value, urgency })}><SelectTrigger aria-label="Urgency"><SelectValue /></SelectTrigger>
        <SelectContent>{URGENCY.map((item) => <SelectItem key={item.label} value={item.label}>{item.label}{item.minutes ? ` · time box ${formatMinutes(item.minutes)}` : ''}</SelectItem>)}</SelectContent></Select></div>
    {type.extra.map((field) => <div key={field.key} className="grid gap-1"><Label className="text-sm font-normal">{field.label}</Label>
      <Input aria-label={field.label} value={value.extra[field.key] ?? ''} placeholder={field.placeholder} onChange={(event) => onChange({ ...value, extra: { ...value.extra, [field.key]: event.target.value } })} /></div>)}
    {type.prompts.length > 0 && <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground sm:col-span-2">{type.prompts.map((prompt) => <li key={prompt}>{prompt}</li>)}</ul>}
  </div>;
}
// ── Meta store ─────────────────────────────────────────────────────────────
function useProblemMeta(sessionId: string) {
  const [data, persist] = useLifeCollection('problem-meta');
  const record = data.records.find((item) => item.id === metaId(sessionId));
  const meta = record ? metaFromRecord(record) : undefined;
  const update = (patch: Partial<ProblemMeta> | ((current: ProblemMeta) => Partial<ProblemMeta>), base?: ProblemMeta) => persist((current) => {
    const existing = current.records.find((item) => item.id === metaId(sessionId));
    const now = existing ? metaFromRecord(existing) : base ?? blankMeta(sessionId);
    const next = { ...now, ...(typeof patch === 'function' ? patch(now) : patch), sessionId };
    return { ...current, records: [metaToRecord(next, existing), ...current.records.filter((item) => item.id !== metaId(sessionId))] };
  });
  return { meta, update, ready: true };
}

// ── The session workspace ──────────────────────────────────────────────────
export interface SessionLike {
  session_id: string; status: string; mode?: string; revision?: number; created_at_ms?: number;
  receipt_digest?: string; receipt_sha256?: string; workspace_links?: UphillWorkspaceLink[];
  inputs: { symptom?: string; environment?: string; urgency?: string; success_check?: string };
}
interface Props {
  session: SessionLike; log: Hypothesis[]; busy: boolean; canComplete: boolean;
  /** Set right after this Modulo started the session: type, time box and where it came from. */
  initial?: { choices: StartChoices; origin?: ProblemOrigin };
  sweScope?: Scope;
  swePackage?: SwePackage;
  existingRaid?: Raid;
  existingRtmKey?: string;
  onReceiptAttached?: (result: UphillAdvancementResult) => void;
  onComplete: () => Promise<boolean>; onPause: () => Promise<void>; renderStep: (step: ProblemStepLike, extra: ReactNode) => ReactNode;
}

export function ProblemSessionExtras({
  session, log, busy, canComplete, initial, sweScope, swePackage, existingRaid, existingRtmKey, onReceiptAttached, onComplete, onPause, renderStep,
}: Props) {
  const { meta: stored, update } = useProblemMeta(session.session_id);
  const startedAt = stored?.startedAt || (session.created_at_ms ? new Date(session.created_at_ms).toISOString() : '');
  const meta: ProblemMeta = stored ?? { ...blankMeta(session.session_id, session.inputs.symptom ?? '', session.inputs.environment ?? ''), startedAt,
    budgetMinutes: URGENCY.find((item) => item.label === session.inputs.urgency)?.minutes ?? 0 };
  // Create the record once: from the start choices when this Modulo started the session, else from the session.
  const created = useRef(false);
  useEffect(() => {
    if (stored || created.current) return;
    created.current = true;
    const choices = initial?.choices;
    update({}, { ...meta, type: choices?.type ?? meta.type, extra: choices?.extra ?? {}, origin: initial?.origin,
      budgetMinutes: URGENCY.find((item) => item.label === (choices?.urgency ?? session.inputs.urgency))?.minutes ?? 0, startedAt: startedAt || new Date().toISOString() });
    // Once per session.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session.session_id, Boolean(stored)]);
  const [tool, setTool] = useState<'help' | 'literature' | 'restate' | 'park' | undefined>();
  const [resolving, setResolving] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 60_000); return () => window.clearInterval(timer); }, []);
  const stuck = stuckState(log, meta, now);
  const next = nextHypothesis(log, meta.ratings);
  const resolved = session.status === 'completed';
  const type = problemType(meta.type);
  const [receiptResult, setReceiptResult] = useState<UphillAdvancementResult | null>(null);
  const [receiptError, setReceiptError] = useState<string | null>(null);
  const attachedSessionRef = useRef<string | null>(null);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  useEffect(() => {
    if (!resolved) return;
    if (attachedSessionRef.current === session.session_id) return;
    const sessionMode = session.mode ?? 'problem_solving';
    if (!isAdvancingSessionMode(sessionMode)) return;
    const wbsLink = session.workspace_links?.find((link) => link.kind === 'wbs_package');
    if (!wbsLink) return;
    const pending = getPendingUphillLink(wbsLink.id);
    const scope = sweScope ?? pending?.scope;
    const pkg = swePackage ?? pending?.pkg;
    if (!scope || !pkg) return;

    attachedSessionRef.current = session.session_id;
    void attachReceiptAndAdvancePackage({
      scope,
      pkg,
      session: {
        session_id: session.session_id,
        mode: sessionMode,
        status: session.status,
        revision: session.revision,
        receipt_digest: session.receipt_digest,
        receipt_sha256: session.receipt_sha256,
        workspace_links: session.workspace_links,
      },
      existingRaid: existingRaid ?? pending?.existingRaid,
      existingRtmKey: existingRtmKey ?? pending?.existingRtmKey,
    }).then((result) => {
      if (!mountedRef.current) return;
      setReceiptResult(result);
      if (result.advanced) {
        clearPendingUphillLink(wbsLink.id);
      }
      onReceiptAttached?.(result);
    }).catch((error: unknown) => {
      if (!mountedRef.current) return;
      attachedSessionRef.current = null;
      setReceiptError(error instanceof Error ? error.message : 'Unable to attach receipt digest to RAID/RTM.');
    });
  }, [resolved, session, sweScope, swePackage, existingRaid, existingRtmKey, onReceiptAttached]);

  return <div className="space-y-3">
    {meta.restated && <p className="text-sm"><strong>Restated:</strong> {meta.restated}</p>}
    {!resolved && <div className="flex flex-wrap items-center gap-2 text-xs">
      <span className={cn('inline-flex items-center gap-1', stuck.overBudget ? 'text-warning' : 'text-muted-foreground')}><Hourglass className="size-3.5" aria-hidden="true" />
        {formatMinutes(stuck.elapsedMinutes)}{meta.budgetMinutes ? ` of ${formatMinutes(meta.budgetMinutes)}` : ''}</span>
      <Select value={String(meta.budgetMinutes)} onValueChange={(value) => update({ budgetMinutes: Number(value) })}><SelectTrigger aria-label="Time box" className="h-7 w-36 text-xs"><SelectValue /></SelectTrigger>
        <SelectContent>{[[0, 'No time box'], [15, '15 min'], [30, '30 min'], [60, '1 h'], [120, '2 h'], [240, 'Half a day'], [480, 'A day'], [1440, '3 days']].map(([minutes, label]) => <SelectItem key={minutes} value={String(minutes)}>{label}</SelectItem>)}</SelectContent></Select>
      <span className="text-muted-foreground">{type.label}</span>
      {meta.parked && <span className="text-muted-foreground">· Parked: {meta.parked.slice(0, 80)}</span>}
    </div>}
    {!resolved && stuck.stuck && <section role="status" aria-label="Stuck" className="space-y-1.5 rounded-md border border-warning/40 bg-warning/5 p-2 text-xs">
      <p className="font-medium">Looks stuck. {stuck.reason}</p>
      <p className="text-muted-foreground">Try a different move instead of another variation of the same fix:</p>
      <div className="flex flex-wrap gap-1.5">
        <Button size="sm" variant="outline" className="h-7" onClick={() => setTool('restate')}><RotateCcw />Restate the problem</Button>
        <Button size="sm" variant="outline" className="h-7" onClick={() => setTool('help')}><LifeBuoy />Write it up for someone</Button>
        <ExploreButton symptom={session.inputs.symptom ?? ''} />
        <Button size="sm" variant="outline" className="h-7" onClick={() => setTool('literature')}><BookOpenCheck />Look in the literature</Button>
        <Button size="sm" variant="outline" className="h-7" onClick={() => setTool('park')}><Pause />Park it</Button>
      </div>
    </section>}
    {!resolved && next && <p role="status" className="rounded-md border border-primary/40 bg-primary/5 p-2 text-xs"><Sparkles className="mr-1 inline size-3.5" aria-hidden="true" />
      Test next: <span className="font-medium">{next.summary}</span> <span className="text-muted-foreground">(likely {(meta.ratings[next.summary] ?? DEFAULT_RATING).likelihood}/5, cost {(meta.ratings[next.summary] ?? DEFAULT_RATING).cost}/5)</span></p>}
    <div className="flex flex-wrap gap-1.5">
      <Button size="sm" variant={tool === 'help' ? 'secondary' : 'ghost'} className="h-7" onClick={() => setTool(tool === 'help' ? undefined : 'help')}><LifeBuoy />Ask for help</Button>
      {(type.literature || tool === 'literature') && <Button size="sm" variant={tool === 'literature' ? 'secondary' : 'ghost'} className="h-7" onClick={() => setTool(tool === 'literature' ? undefined : 'literature')}><BookOpenCheck />Look in the literature</Button>}
      {!resolved && <Button size="sm" variant={tool === 'restate' ? 'secondary' : 'ghost'} className="h-7" onClick={() => setTool(tool === 'restate' ? undefined : 'restate')}><RotateCcw />Restate</Button>}
    </div>
    {tool === 'help' && <AskForHelp session={session} meta={meta} log={log} />}
    {tool === 'literature' && <LiteratureLookup initial={[meta.extra.paper, session.inputs.symptom?.split('\n')[0]].filter(Boolean).join(' ').slice(0, 200)} />}
    {tool === 'restate' && <TextStep label="Restate the problem in one or two sentences, as if to someone who knows nothing about it" initial={meta.restated ?? ''} action="Save"
      onSubmit={(text) => { update({ restated: text }); setTool(undefined); }} onCancel={() => setTool(undefined)} />}
    {tool === 'park' && <TextStep label="Where you stopped and what you would try next, so you can pick it up later" initial={meta.parked ?? ''} action="Park and pause"
      onSubmit={(text) => { update({ parked: text }); setTool(undefined); void onPause(); }} onCancel={() => setTool(undefined)} />}

    {log.length > 0 && <div className="space-y-2">
      <h3 className="text-sm font-semibold">Hypotheses</h3>
      <ol className="space-y-2">{log.map((item, index) => <li key={index} className={cn('rounded-md border border-border p-2', next === item && 'border-primary/50')}>
        <div className="flex flex-wrap items-start justify-between gap-2"><p className="min-w-0 flex-1 font-medium">{item.summary}</p>
          <span className={cn('shrink-0 text-xs font-medium', item.result === 'worked' ? 'text-success' : item.result === 'failed' ? 'text-destructive' : item.result === 'tried' ? 'text-warning' : 'text-muted-foreground')}>
            {item.result === 'worked' ? 'Worked' : item.result === 'failed' ? 'Ruled out' : item.result === 'tried' ? 'Tried, not verified' : 'Not tested yet'}</span></div>
        {isOpen(item) && item.summary !== 'Unstated hypothesis' && !resolved && <Rating summary={item.summary} meta={meta} onChange={(rating) => update((current) => ({ ratings: { ...current.ratings, [item.summary]: rating } }))} />}
        {item.steps.length > 0 && <ul className="mt-1 space-y-1 border-l border-border pl-3">{item.steps.map((step) => <li key={step.at_ms} className="text-xs">
          {renderStep(step, <StepEvidence evidence={meta.evidence[String(step.at_ms)] ?? []} disabled={busy}
            onChange={(items) => update((current) => ({ evidence: { ...current.evidence, [String(step.at_ms)]: items } }))} />)}
        </li>)}</ul>}
      </li>)}</ol>
    </div>}

    {!resolved && (resolving ? <ResolveForm meta={meta} busy={busy} onCancel={() => setResolving(false)}
      onResolve={async (patch) => { update({ ...patch, resolvedAt: new Date().toISOString() }); if (!(await onComplete())) update({ resolvedAt: undefined }); else setResolving(false); }} />
      : <Button size="sm" disabled={busy || !canComplete} onClick={() => setResolving(true)}>Resolve verified problem</Button>)}
    {resolved && <ResolvedPanel meta={meta} log={log} symptom={session.inputs.symptom ?? ''} receiptResult={receiptResult} receiptError={receiptError} />}
  </div>;
}

function ExploreButton({ symptom }: { symptom: string }) {
  const navigate = useNavigate();
  return <Button size="sm" variant="outline" className="h-7" onClick={() => navigate(`/app/${exploreRoute(symptom.split('\n')[0].slice(0, 200))}`)}><Compass />Look it up in Explore</Button>;
}

function TextStep({ label, initial, action, onSubmit, onCancel }: { label: string; initial: string; action: string; onSubmit: (text: string) => void; onCancel: () => void }) {
  const [text, setText] = useState(initial);
  return <div className="space-y-1.5 rounded-md border border-border p-2">
    <Label className="text-xs">{label}</Label>
    <Textarea rows={3} aria-label={label} value={text} onChange={(event) => setText(event.target.value)} />
    <div className="flex gap-1.5"><Button size="sm" className="h-7" disabled={!text.trim()} onClick={() => onSubmit(text.trim())}>{action}</Button><Button size="sm" variant="ghost" className="h-7" onClick={onCancel}>Cancel</Button></div>
  </div>;
}

function Rating({ summary, meta, onChange }: { summary: string; meta: ProblemMeta; onChange: (rating: { likelihood: number; cost: number }) => void }) {
  const rating = meta.ratings[summary] ?? DEFAULT_RATING;
  const scale = (key: 'likelihood' | 'cost', label: string, words: [string, string]) => <span className="inline-flex items-center gap-1" role="radiogroup" aria-label={`${label} of “${summary.slice(0, 40)}”`}>
    <span className="text-muted-foreground">{label}</span>{[1, 2, 3, 4, 5].map((value) => <button key={value} type="button" role="radio" aria-checked={rating[key] === value} title={value === 1 ? words[0] : value === 5 ? words[1] : undefined}
      onClick={() => onChange({ ...rating, [key]: value })} className={cn('size-5 rounded text-xxs tabular-nums', rating[key] === value ? 'bg-primary text-primary-foreground' : 'bg-muted/40 text-muted-foreground hover:bg-muted')}>{value}</button>)}</span>;
  return <div className="mt-1 flex flex-wrap gap-3 text-xxs">{scale('likelihood', 'Likely', ['unlikely', 'very likely'])}{scale('cost', 'Cost to test', ['minutes', 'days'])}</div>;
}

// ── Evidence on a step ─────────────────────────────────────────────────────
const KIND_LABEL: Record<Evidence['kind'], string> = { excerpt: 'Log or output', link: 'Link', note: 'Note', source: 'Source', file: 'Screenshot or file' };
function StepEvidence({ evidence, disabled, onChange }: { evidence: Evidence[]; disabled: boolean; onChange: (items: Evidence[]) => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Evidence['kind']>('excerpt');
  const [value, setValue] = useState('');
  const [notes, setNotes] = useState<CoreNote[]>([]);
  const [sources] = useLifeCollection('evidence-library');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const add = (item: Omit<Evidence, 'id' | 'at'>) => { onChange([...evidence, { ...item, id: newLifeId('check'), at: new Date().toISOString() }]); setValue(''); setNotes([]); setOpen(false); };
  const openFile = (id: string) => void attachmentUrl(id).then((url) => { if (url) window.open(url, '_blank', 'noopener'); }).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause)));
  return <div className="mt-1 space-y-1">
    {evidence.map((item) => <div key={item.id} className="flex items-start gap-1.5 rounded bg-muted/40 px-1.5 py-1">
      <span className="shrink-0 text-muted-foreground">{KIND_LABEL[item.kind]}:</span>
      <span className="min-w-0 flex-1">{item.kind === 'excerpt' ? <pre className="max-h-32 overflow-auto whitespace-pre-wrap font-mono text-xxs">{item.value}</pre>
        : item.kind === 'link' ? <a href={item.value} target="_blank" rel="noreferrer" className="break-all hover:underline">{item.value}</a>
          : item.kind === 'note' ? <a href={`/app/notes?note=${item.value}`} className="hover:underline">{item.label ?? `Note ${item.value}`}</a>
            : item.kind === 'file' ? <button type="button" className="hover:underline" onClick={() => openFile(item.value)}>{item.label ?? 'file'}</button>
              : <a href="/app/evidence-library" className="hover:underline">{item.label}</a>}</span>
      <button type="button" aria-label="Remove evidence" disabled={disabled} className="text-muted-foreground hover:text-destructive" onClick={() => onChange(evidence.filter((entry) => entry.id !== item.id))}><Trash2 className="size-3" /></button>
    </div>)}
    {!open ? <button type="button" className="inline-flex items-center gap-1 text-muted-foreground hover:text-foreground" disabled={disabled} onClick={() => setOpen(true)}><Paperclip className="size-3" />Attach evidence</button>
      : <div className="space-y-1 rounded border border-border p-1.5">
        <div className="flex flex-wrap gap-1">{(Object.keys(KIND_LABEL) as Evidence['kind'][]).map((item) => <Button key={item} size="sm" variant={kind === item ? 'secondary' : 'ghost'} className="h-6 text-xxs" onClick={() => { setKind(item); setValue(''); }}>{KIND_LABEL[item]}</Button>)}</div>
        {kind === 'excerpt' && <><Textarea rows={3} aria-label="Excerpt" className="font-mono text-xxs" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Paste the relevant lines (no secrets)" />
          <Button size="sm" className="h-6 text-xxs" disabled={!value.trim()} onClick={() => add({ kind, value: value.trim().slice(0, 8000) })}>Attach</Button></>}
        {kind === 'link' && <div className="flex gap-1"><Input aria-label="Link" className="h-7 text-xs" value={value} onChange={(event) => setValue(event.target.value)} placeholder="https://…" />
          <Button size="sm" className="h-7 text-xxs" disabled={!/^https?:\/\//i.test(value.trim())} onClick={() => add({ kind, value: value.trim() })}>Attach</Button></div>}
        {kind === 'note' && <><div className="flex gap-1"><Input aria-label="Find a note" className="h-7 text-xs" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Note title" />
          <Button size="sm" className="h-7 text-xxs" disabled={value.trim().length < 2} onClick={() => void createCoreAPI().searchNotes(value.trim()).then((found) => setNotes(found.slice(0, 6))).catch((cause) => setError(String(cause)))}>Find</Button></div>
          {notes.map((note) => <button key={note.id} type="button" className="block text-left hover:underline" onClick={() => add({ kind, value: String(note.id), label: note.title })}><Plus className="mr-1 inline size-3" />{note.title}</button>)}</>}
        {kind === 'source' && <><Input aria-label="Find a source" className="h-7 text-xs" value={value} onChange={(event) => setValue(event.target.value)} placeholder="Source title" />
          {value.trim().length >= 2 && sources.records.filter((source) => source.title.toLowerCase().includes(value.trim().toLowerCase())).slice(0, 6).map((source: LifeRecord) =>
            <button key={source.id} type="button" className="block text-left hover:underline" onClick={() => add({ kind, value: source.id, label: source.title.slice(0, 200) })}><Plus className="mr-1 inline size-3" />{source.title.slice(0, 100)}</button>)}</>}
        {kind === 'file' && <input type="file" aria-label="Screenshot or file" accept="image/*,text/plain,application/pdf" className="text-xxs" disabled={busy} onChange={(event) => {
          const file = event.target.files?.[0]; if (!file) return;
          setBusy(true); setError('');
          void putAttachment(`problem-${newLifeId('check')}`, file).then((stored) => add({ kind, value: stored.id, label: stored.name })).catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false));
        }} />}
        {busy && <Loader2 className="size-3 animate-spin" aria-label="Uploading" />}
        <Button size="sm" variant="ghost" className="h-6 text-xxs" onClick={() => setOpen(false)}>Cancel</Button>
      </div>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
  </div>;
}

// ── Ask for help ───────────────────────────────────────────────────────────
function AskForHelp({ session, meta, log }: { session: SessionLike; meta: ProblemMeta; log: Hypothesis[] }) {
  const [text, setText] = useState(() => helpRequest({ symptom: session.inputs.symptom ?? '', environment: session.inputs.environment ?? '', successCheck: session.inputs.success_check ?? '', meta, log }));
  const [state, setState] = useState('');
  const [note, setNote] = useState<{ id: number; title: string }>();
  const navigate = useNavigate();
  return <section aria-label="Ask for help" className="space-y-1.5 rounded-md border border-border p-2 text-xs">
    <p className="text-muted-foreground">A minimal reproducible question from the log. Edit it, then copy it into a forum, an issue or an email. Nothing is sent from here; remove anything private first.</p>
    <Textarea rows={10} aria-label="Help request" className="font-mono text-xxs" value={text} onChange={(event) => setText(event.target.value)} />
    <div className="flex flex-wrap items-center gap-1.5">
      <Button size="sm" className="h-7" onClick={() => void navigator.clipboard.writeText(text).then(() => setState('Copied.')).catch(() => setState('Copy failed; select the text instead.'))}><Clipboard />Copy</Button>
      {note ? <Button size="sm" variant="ghost" className="h-7" onClick={() => navigate(`/app/notes?note=${note.id}`)}><FileText />Open note</Button>
        : <Button size="sm" variant="outline" className="h-7" onClick={() => void createCoreAPI().createNote(`Help request: ${(session.inputs.symptom ?? 'problem').split('\n')[0]}`.slice(0, 200), text, ['problem', 'help-request'])
          .then((created) => setNote({ id: created.id, title: created.title })).catch((cause) => setState(cause instanceof Error ? cause.message : String(cause)))}><FileText />Save as note</Button>}
      {state && <span role="status" className="text-muted-foreground">{state}</span>}
    </div>
  </section>;
}

// ── Literature ─────────────────────────────────────────────────────────────
function LiteratureLookup({ initial }: { initial: string }) {
  const [query, setQuery] = useState(initial);
  const [works, setWorks] = useState<ScholarWork[]>();
  const [count, setCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [sources, persistSources] = useLifeCollection('evidence-library');
  const search = () => { setBusy(true); setError(''); void scholarServer.search(query.trim()).then((page) => { setWorks(page.works.slice(0, 6)); setCount(page.count); })
    .catch((cause) => setError(cause instanceof Error ? cause.message : String(cause))).finally(() => setBusy(false)); };
  return <section aria-label="Literature" className="space-y-1.5 rounded-md border border-border p-2 text-xs">
    <p className="text-muted-foreground">Search OpenAlex for papers on the problem: known pitfalls, errata, replications, methods notes. Only the query is sent.</p>
    <form className="flex gap-1.5" onSubmit={(event) => { event.preventDefault(); if (query.trim()) search(); }}>
      <Input aria-label="Literature query" className="h-7 text-xs" value={query} onChange={(event) => setQuery(event.target.value)} />
      <Button size="sm" className="h-7" disabled={busy || !query.trim()}>{busy ? <Loader2 className="animate-spin" /> : <BookOpenCheck />}Search</Button>
    </form>
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {works && (works.length ? <ul className="space-y-1">{works.map((work) => {
      const have = work.doi ? findByDoi(sources.records, work.doi) : undefined;
      return <li key={work.openalexId || work.doi || work.title} className="flex items-start gap-2">
        <span className="min-w-0 flex-1"><a href={work.doi ? `https://doi.org/${work.doi}` : work.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">{work.title}</a>
          <span className="text-muted-foreground"> · {work.authors.slice(0, 2).join(', ')}{work.authors.length > 2 ? ' et al.' : ''} · {work.year ?? 'n.d.'}{work.isRetracted ? ' · retracted' : ''}</span></span>
        {have ? <span className="text-muted-foreground">In Sources</span> : <Button size="sm" variant="ghost" className="h-6 text-xxs" onClick={() => persistSources((current) => ({ ...current, records: [sourceFromWork(work, current.records), ...current.records] }))}><Plus />Sources</Button>}
      </li>;
    })}<li className="text-muted-foreground">{count.toLocaleString()} results. <a href={`/app/literature-search`} className="text-primary hover:underline">Open Literature</a> to screen them properly.</li></ul>
      : <p className="text-muted-foreground">Nothing found; try fewer, more specific words.</p>)}
  </section>;
}

// ── Resolving ──────────────────────────────────────────────────────────────
function ResolveForm({ meta, busy, onResolve, onCancel }: { meta: ProblemMeta; busy: boolean; onResolve: (patch: Partial<ProblemMeta>) => Promise<void>; onCancel: () => void }) {
  const [cause, setCause] = useState(meta.rootCause ?? '');
  const [why, setWhy] = useState(meta.rootWhy ?? '');
  const [whys, setWhys] = useState<string[]>(meta.whys ?? []);
  const [recurring, setRecurring] = useState(meta.recurring ?? '');
  return <section aria-label="Root cause" className="space-y-2 rounded-md border border-border p-3 text-sm">
    <h3 className="font-semibold">Before closing: what was the root cause?</h3>
    <div className="grid gap-2 sm:grid-cols-2">
      <Select value={cause} onValueChange={setCause}><SelectTrigger aria-label="Root cause category"><SelectValue placeholder="Category" /></SelectTrigger>
        <SelectContent>{ROOT_CAUSES.map((item) => <SelectItem key={item} value={item}>{item}</SelectItem>)}</SelectContent></Select>
      <Select value={recurring} onValueChange={setRecurring}><SelectTrigger aria-label="Will it come back?"><SelectValue placeholder="Will it come back?" /></SelectTrigger>
        <SelectContent>{RECURRING.map(([value, label]) => <SelectItem key={value} value={value}>{label}</SelectItem>)}</SelectContent></Select>
    </div>
    <Textarea aria-label="Why it happened" rows={2} value={why} onChange={(event) => setWhy(event.target.value)} placeholder="Why it happened, in a sentence" />
    {whys.length ? <div className="space-y-1">{whys.map((item, index) => <Input key={index} aria-label={`Why ${index + 1}`} className="h-8 text-xs" value={item} placeholder={`Why ${index + 1}?`}
      onChange={(event) => setWhys(whys.map((entry, i) => (i === index ? event.target.value : entry)))} />)}
      {whys.length < 5 && <Button size="sm" variant="ghost" className="h-7" onClick={() => setWhys([...whys, ''])}><Plus />Another why</Button>}</div>
      : <Button size="sm" variant="ghost" className="h-7" onClick={() => setWhys(['', ''])}>Dig deeper with 5 whys</Button>}
    {recurring === 'yes' && <p className="text-xs text-muted-foreground">Likely to come back: capture the fix as a playbook after closing.</p>}
    <div className="flex gap-2"><Button size="sm" disabled={busy || !cause} onClick={() => void onResolve({ rootCause: cause, rootWhy: why.trim() || undefined, whys: whys.map((item) => item.trim()).filter(Boolean), recurring: recurring || undefined })}>Resolve</Button>
      <Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>
  </section>;
}

/** After resolving: the root cause, and the way back to the work the problem interrupted. */
function ResolvedPanel({ meta, log, symptom, receiptResult, receiptError }: {
  meta: ProblemMeta; log: Hypothesis[]; symptom: string; receiptResult?: UphillAdvancementResult | null; receiptError?: string | null;
}) {
  const navigate = useNavigate();
  const flow = useHandoffs();
  const collection = meta.origin?.ref?.match(/^([a-z0-9-]+):(.+)$/)?.[1] ?? '';
  const [target, persistTarget] = useLifeCollection(collection || 'problem-meta');
  const [done, setDone] = useState(false);
  const back = () => {
    const origin = meta.origin!;
    const recordId = origin.ref?.slice(collection.length + 1);
    if (collection && recordId && target.records.some((record) => record.id === recordId)) {
      persistTarget((current) => ({ ...current, records: current.records.map((record) => record.id === recordId
        ? { ...record, log: [{ id: newLifeId('log'), date: new Date().toISOString().slice(0, 10), title: fixNote(symptom, log, meta) }, ...record.log] } : record) }));
    }
    if (origin.handoffId) void flow.update(origin.handoffId, { status: 'done', outcome: fixNote(symptom, log, meta).slice(0, 500) }).catch(() => undefined);
    setDone(true);
    navigate(`/app/${origin.route}`);
  };
  return <section aria-label="Resolved" className="space-y-1.5 rounded-md border border-success/40 bg-success/5 p-3 text-sm">
    <p className="font-medium text-success">Resolved{meta.rootCause ? ` · root cause: ${meta.rootCause}` : ''}</p>
    {meta.rootWhy && <p className="text-xs">{meta.rootWhy}</p>}
    {meta.whys?.length ? <ol className="list-decimal pl-5 text-xs text-muted-foreground">{meta.whys.map((item, index) => <li key={index}>{item}</li>)}</ol> : null}
    {receiptResult?.advanced && (
      <p data-testid="uphill-receipt-status" className="text-xs font-medium text-foreground">
        Receipt attached to RAID/RTM: <code>{receiptResult.receiptDigest}</code> · Hill Crest {receiptResult.hillPositionPct}%
      </p>
    )}
    {receiptError && (
      <p role="alert" data-testid="uphill-receipt-error" className="text-xs text-destructive">
        {receiptError}
      </p>
    )}
    {meta.origin && <div className="flex flex-wrap items-center gap-2 pt-1">
      <Button size="sm" variant="outline" disabled={done} onClick={back}><Undo2 />Back to {meta.origin.label.slice(0, 60)}</Button>
      <span className="text-xs text-muted-foreground">{collection ? 'The fix is noted on that record.' : 'This problem interrupted it.'}</span></div>}
  </section>;
}
