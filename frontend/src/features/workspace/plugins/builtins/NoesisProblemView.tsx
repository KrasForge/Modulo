import { useEffect, useId, useState } from 'react';
import { Combobox } from '@/ui';
import { usePluginState } from '../usePluginState';
import { intakeCall } from './noesisIntakeApi';
import { Link } from 'react-router-dom';
import { hypothesisLog, playbookFromLog, similarWork, type HypothesisResult, type ProblemStepLike, type SimilarItem } from '../../batchThreeInsights';
import { useServerWorkspaceStore } from '../../useWorkspaceStore';
import { SOPS_STORE_KEY, emptySops, parseSops } from '../../sops';
import { useToolStore } from '../../workspaceTools/shared';
import { emptyDecisions, validateDecisions } from '../../workspaceTools/decisions';
import { useFlowSend } from '../../useFlowSend';
import { useOptionalPlugins } from '../pluginsContext';
import { ProblemSessionExtras, ProblemTypeFields } from './ProblemExtras';
import { blankChoices, environmentWithExtras, problemType, type ProblemOrigin, type StartChoices } from '../../problemSupport';

const RESULT_LABEL: Record<HypothesisResult, string> = { worked: 'Worked', failed: 'Ruled out', tried: 'Tried, not verified', untested: 'Not tested yet' };
const RESULT_CLASS: Record<HypothesisResult, string> = { worked: 'text-success', failed: 'text-destructive', tried: 'text-warning', untested: 'text-muted-foreground' };

/** Past problems, procedures and problem decisions resembling a symptom, so a known fix is found first. */
/** Hands what worked (as steps) and what was ruled out to Externalization as a playbook draft. */
function CapturePlaybook({ symptom, sessionId, log }: { symptom: string; sessionId: string; log: ReturnType<typeof hypothesisLog> }) {
  const { send } = useFlowSend();
  const [sent, setSent] = useState(false);
  return <button className={buttonClass} disabled={!log.some((item) => item.result === 'worked') || sent}
    title="Hands what worked (as steps) and what was ruled out to Externalization"
    onClick={() => { void send('Problem-Solving', 'Externalization', { title: `Fix: ${symptom || 'problem'}`.slice(0, 500), note: playbookFromLog(symptom, log), kind: 'procedure', ref: `noesis-problem:${sessionId}` }, 'hypothesis log'); setSent(true); }}>
    {sent ? 'Sent to Externalization' : 'Capture as playbook'}</button>;
}

function SeenBefore(props: { symptom: string; namespace: string; available: boolean }) {
  return useOptionalPlugins() ? <SeenBeforeList {...props} /> : null;
}
function SeenBeforeList({ symptom, namespace, available }: { symptom: string; namespace: string; available: boolean }) {
  const [sops] = useServerWorkspaceStore('personal-sops', 'data', 'modulo.workspace.personal-sops', emptySops(), parseSops, SOPS_STORE_KEY, 'Personal SOPs');
  const decisions = useToolStore('decision-journal', emptyDecisions, validateDecisions);
  const [past, setPast] = useState<ProblemSession[]>([]);
  useEffect(() => {
    if (!available) return;
    let active = true;
    void intakeCall<{ sessions: ProblemSession[] }>('list_intake_modes', { namespace, mode: 'Problem-Solving', limit: 100 })
      .then((result) => { if (active) setPast(Array.isArray(result.sessions) ? result.sessions : []); }).catch(() => undefined);
    return () => { active = false; };
  }, [available, namespace]);
  const matches: SimilarItem[] = symptom.trim().length < 12 ? [] : similarWork(symptom, [
    ...past.map((item) => ({ kind: 'problem' as const, id: item.session_id, title: item.inputs.symptom ?? 'Problem', route: 'noesis-problem',
      detail: `${item.status === 'completed' ? 'Resolved' : item.status}${item.data.problem_trail?.some((step) => step.kind === 'verification' && step.passed) ? ' · has a verified fix' : ''}`,
      text: [item.inputs.symptom, item.inputs.environment, ...(item.data.problem_trail ?? []).map((step) => step.summary)].join(' ') })),
    ...sops.procedures.filter((item) => !item.archived).map((item) => ({ kind: 'procedure' as const, id: item.id, title: item.title, route: 'personal-sops', detail: `${item.steps.length} steps`, text: [item.title, item.description, ...item.steps].join(' ') })),
    ...decisions.value.records.filter((item) => item.category === 'Problem').map((item) => ({ kind: 'decision' as const, id: item.id, title: item.title, route: `decision-journal?decision=${item.id}`, detail: item.values.choice ?? '', text: [item.title, item.values.choice, item.values.alternatives, item.values.evidence].join(' ') })),
  ]);
  if (!matches.length) return null;
  return <div role="status" className="space-y-1 rounded-md border border-primary/40 bg-primary/5 p-2 text-xs sm:col-span-2">
    <p className="font-medium">Seen this before?</p>
    <ul className="space-y-0.5">{matches.map((item) => <li key={`${item.kind}-${item.id}`}>
      <Link className="hover:underline" to={`/app/${item.route}`}>{item.title.slice(0, 120)}</Link>
      <span className="text-muted-foreground"> · {item.kind}{item.detail ? ` · ${item.detail.slice(0, 80)}` : ''} · shares {item.shared.slice(0, 4).join(', ')}</span></li>)}</ul>
  </div>;
}

type StepKind = 'hypothesis' | 'proposal' | 'reported_attempt' | 'verification';
type ProblemStep = { kind: StepKind; summary: string; observation: string | null;
  next_action: string | null; passed: boolean | null; at_ms: number };
type ProblemSession = { session_id: string; mode: string; status: string; revision: number; created_at_ms?: number;
  inputs: { symptom?: string; environment?: string; urgency?: string; success_check?: string };
  data: { problem_trail?: ProblemStep[]; redacted?: boolean };
  unmet_completion_checks?: string[]; access_degraded?: boolean };
type PendingStep = { key: string; expectedRevision: number; kind: StepKind; summary: string;
  observation: string | null; nextAction: string | null; passed: boolean | null };
type Pointer = { namespace: string; sessionId?: string; pendingStartKey?: string;
  pendingStep?: PendingStep };
type Origin = { session_id: string; mode: string; status: string; access_degraded?: boolean };
type Draft = { symptom: string; environment: string; urgency: string; successCheck: string };

const blankDraft = (): Draft => ({ symptom: '', environment: '', urgency: '', successCheck: '' });
const fieldClass = 'w-full rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring';
const buttonClass = 'min-h-8 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm transition-colors hover:bg-muted/40 disabled:pointer-events-none disabled:opacity-50';

/** A Modulo return pointer with Noesis as the authoritative troubleshooting trail. */
export function NoesisProblemView({ namespace, available, originSession, onWorkflowLinked, initialSymptom, openSessionId, incomingOrigin, startNew }: {
  namespace: string; available: boolean; originSession?: Origin;
  /** A problem picked on the Problem board. */
  openSessionId?: string;
  /** The work this problem interrupted, when it was handed over from another stage. */
  incomingOrigin?: ProblemOrigin;
  /** "New problem" on the board: drop the link to the current one. */
  startNew?: boolean;
  /** Symptom handed over from Awareness ("This is a problem"). */
  initialSymptom?: string;
  onWorkflowLinked?: (session: ProblemSession) => Promise<void>;
}) {
  const stepTypeId = useId();
  const pointer = usePluginState<Pointer>('information-intake', 'problem.last',
    { namespace }, 'modulo.intake.problem-link');
  const currentId = pointer.value.namespace === namespace ? pointer.value.sessionId : undefined;
  const [draft, setDraft] = useState<Draft>(() => ({ ...blankDraft(), symptom: initialSymptom ?? '' }));
  const [session, setSession] = useState<ProblemSession>();
  const [kind, setKind] = useState<StepKind>('hypothesis');
  const [summary, setSummary] = useState('');
  const [observation, setObservation] = useState('');
  const [nextAction, setNextAction] = useState('');
  const [passed, setPassed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [refresh, setRefresh] = useState(0);
  const log = hypothesisLog(session?.data.problem_trail ?? []);
  const hasPlugins = !!useOptionalPlugins();
  const [choices, setChoices] = useState<StartChoices>(blankChoices);
  const [startedHere, setStartedHere] = useState<{ sessionId: string; choices: StartChoices; origin?: ProblemOrigin }>();
  const type = problemType(choices.type);

  // Opening a problem from the board points this view at it.
  useEffect(() => {
    if (startNew && pointer.ready && currentId) { void pointer.set({ namespace }); return; }
    if (!openSessionId || !pointer.ready || openSessionId === currentId) return;
    void pointer.set({ namespace, sessionId: openSessionId });
    // Only when the requested session changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openSessionId, startNew, pointer.ready]);

  useEffect(() => {
    setSession(undefined); setError(undefined);
    if (!available || !currentId) return;
    let active = true;
    void intakeCall<ProblemSession>('inspect_intake_mode', { namespace, session_id: currentId })
      .then(value => { if (active && value.mode === 'Problem-Solving') setSession(value); })
      .catch(cause => { if (active) setError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, [available, currentId, namespace, refresh]);

  const start = async () => {
    setBusy(true); setError(undefined);
    try {
      if (!available) throw new Error('Noesis is unavailable. Retry when the connection returns.');
      const urgency = hasPlugins ? choices.urgency : draft.urgency;
      if (![draft.symptom, draft.environment, urgency, draft.successCheck].every(value => value.trim()))
        throw new Error('Describe the symptom, environment, urgency, and observable success check.');
      if (originSession?.access_degraded)
        throw new Error('The source session has inaccessible references. Restore access before linking it.');
      const key = pointer.value.namespace === namespace && pointer.value.pendingStartKey
        ? pointer.value.pendingStartKey : `modulo-problem-${crypto.randomUUID()}`;
      await pointer.set({ namespace, pendingStartKey: key });
      await pointer.retry();
      const value = await intakeCall<ProblemSession>('start_problem_session', {
        namespace, request_key: key, symptom: draft.symptom.trim(),
        environment: hasPlugins ? environmentWithExtras(draft.environment, choices) : draft.environment.trim(), urgency: urgency.trim(),
        success_check: draft.successCheck.trim(),
        ...(originSession && originSession.mode !== 'Problem-Solving'
          ? { origin: { session_id: originSession.session_id,
            reason: 'Troubleshooting interrupted the linked intake workflow' } } : {}),
      });
      await pointer.set({ namespace, sessionId: value.session_id });
      setStartedHere({ sessionId: value.session_id, choices, origin: incomingOrigin
        ?? (originSession && originSession.mode !== 'Problem-Solving' ? { label: `${originSession.mode} session`, route: 'information-intake' } : undefined) });
      setSession(value);
      await onWorkflowLinked?.(value);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const record = async () => {
    if (!session) return;
    setBusy(true); setError(undefined);
    try {
      if (!available) throw new Error('Noesis is unavailable. Retry when the connection returns.');
      const pending = pointer.value.namespace === namespace ? pointer.value.pendingStep : undefined;
      if (!pending && (!summary.trim() ||
        ((kind === 'reported_attempt' || kind === 'verification') && !observation.trim())))
        throw new Error('Add a step summary and an observed result for attempts or checks.');
      const step: PendingStep = pending ?? {
        key: `modulo-problem-step-${crypto.randomUUID()}`, expectedRevision: session.revision,
        kind, summary: summary.trim(), observation: observation.trim() || null,
        nextAction: nextAction.trim() || null, passed: kind === 'verification' ? passed : null,
      };
      if (!pending) { await pointer.set({ namespace, sessionId: session.session_id, pendingStep: step });
        await pointer.retry(); }
      const value = await intakeCall<ProblemSession>('record_problem_step', {
        namespace, session_id: session.session_id, command_key: step.key,
        expected_revision: step.expectedRevision, kind: step.kind, summary: step.summary,
        ...(step.observation ? { observation: step.observation } : {}),
        ...(step.nextAction ? { next_action: step.nextAction } : {}),
        ...(step.passed !== null ? { passed: step.passed } : {}),
      });
      await pointer.set({ namespace, sessionId: session.session_id });
      setSession(value); setSummary(''); setObservation(''); setNextAction(''); setPassed(false);
      await onWorkflowLinked?.(value);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const command = async (action: 'pause' | 'resume' | 'complete'): Promise<boolean> => {
    if (!session) return false;
    setBusy(true); setError(undefined);
    try {
      if (!available) throw new Error('Noesis is unavailable. Retry when the connection returns.');
      const value = await intakeCall<ProblemSession>('command_intake_mode', {
        namespace, session_id: session.session_id, command_key: crypto.randomUUID(),
        expected_revision: session.revision, action,
      });
      setSession(value);
      await onWorkflowLinked?.(value);
      return true;
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); return false; }
    finally { setBusy(false); }
  };

  const newProblem = async () => {
    setBusy(true); setError(undefined);
    try { await pointer.set({ namespace }); setSession(undefined); setDraft(blankDraft()); setChoices(blankChoices()); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  return <section className="space-y-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div><h2 className="text-sm font-semibold">Problem-Solving</h2>
        <p className="text-muted-foreground">Record a fix trail and the check that shows whether it worked.</p></div>
      <div className="flex gap-2">
        {currentId && <button className={buttonClass} disabled={busy || !available}
          onClick={() => setRefresh(value => value + 1)}>Reload</button>}
        {currentId && <button className={buttonClass} disabled={busy}
          onClick={() => void newProblem()}>New problem</button>}
      </div>
    </div>
    {pointer.error && <p role="alert" className="text-destructive">Plugin state: {pointer.error}</p>}
    {pointer.conflict && <p role="alert" className="text-destructive">Resolve the problem link sync conflict before editing.</p>}
    {error && <p role="alert" className="text-destructive">{error}</p>}
    {pointer.pending && <p role="status">Problem link is waiting to sync across devices.</p>}
    {pointer.value.pendingStep && <p role="status">A step may have been saved. Retry the pending step to confirm it without duplicating it.</p>}
    {!session && <div className="grid gap-2 sm:grid-cols-2">
      <label className="grid gap-1 sm:col-span-2">Symptom
        <textarea className={fieldClass} rows={2} value={draft.symptom} placeholder={hasPlugins ? type.symptom : undefined}
          onChange={event => setDraft(value => ({ ...value, symptom: event.target.value }))} /></label>
      <SeenBefore symptom={draft.symptom} namespace={namespace} available={available} />
      <label className="grid gap-1">Environment and version
        <input className={fieldClass} value={draft.environment} placeholder={hasPlugins ? type.environment : undefined}
          onChange={event => setDraft(value => ({ ...value, environment: event.target.value }))} /></label>
      {hasPlugins ? <ProblemTypeFields value={choices} onChange={setChoices} /> : <label className="grid gap-1">Urgency
        <input className={fieldClass} value={draft.urgency}
          onChange={event => setDraft(value => ({ ...value, urgency: event.target.value }))} /></label>}
      <label className="grid gap-1 sm:col-span-2">Observable success check
        <input className={fieldClass} value={draft.successCheck} placeholder={hasPlugins ? type.successCheck : undefined}
          onChange={event => setDraft(value => ({ ...value, successCheck: event.target.value }))} /></label>
      <button className={buttonClass} disabled={busy || !pointer.ready || !!pointer.conflict}
        onClick={() => void start()}>Start troubleshooting</button>
    </div>}
    {session && <div className="space-y-3">
      <p className="text-xs text-muted-foreground">Noesis {session.session_id} · v{session.revision} · {session.status}</p>
      <p><strong>Symptom:</strong> {session.inputs.symptom}</p>
      <p><strong>Success check:</strong> {session.inputs.success_check}</p>
      {session.access_degraded && <p role="alert">A linked source is inaccessible. Restore access before relying on this trail.</p>}
      <div className="flex gap-2">
        {session.status === 'active' && <button className={buttonClass} disabled={busy}
          onClick={() => void command('pause')}>Pause</button>}
        {session.status === 'paused' && <button className={buttonClass} disabled={busy}
          onClick={() => void command('resume')}>Resume</button>}
        {session.status === 'active' && !hasPlugins && <button className={buttonClass}
          disabled={busy || !!session.unmet_completion_checks?.length}
          onClick={() => void command('complete')}>Resolve verified problem</button>}
      </div>
      {session.status === 'active' && !session.access_degraded && <div className="grid gap-2 sm:grid-cols-2">
        <div className="grid gap-1"><label htmlFor={stepTypeId}>Step type</label>
          <Combobox id={stepTypeId} className="w-full" value={kind} onValueChange={next => setKind(next as StepKind)}
            options={[
              { value: 'hypothesis', label: 'Hypothesis' },
              { value: 'proposal', label: 'Proposed fix' },
              { value: 'reported_attempt', label: 'Reported attempt' },
              { value: 'verification', label: 'Verification' },
            ]} /></div>
        <label className="grid gap-1">Next action
          <input className={fieldClass} value={nextAction} onChange={event => setNextAction(event.target.value)} /></label>
        <label className="grid gap-1 sm:col-span-2">Step summary
          <textarea className={fieldClass} rows={2} value={summary} onChange={event => setSummary(event.target.value)} /></label>
        {(kind === 'reported_attempt' || kind === 'verification') && <label className="grid gap-1 sm:col-span-2">Observed result
          <textarea className={fieldClass} rows={2} value={observation}
            onChange={event => setObservation(event.target.value)} /></label>}
        {kind === 'verification' && <label className="flex items-center gap-2">
          <input type="checkbox" checked={passed} onChange={event => setPassed(event.target.checked)} />Success check passed</label>}
        <button className={buttonClass} disabled={busy || !!pointer.conflict}
          onClick={() => void record()}>{pointer.value.pendingStep ? 'Retry pending step' : 'Add step'}</button>
      </div>}
      {hasPlugins ? <>
        <div className="flex justify-end"><CapturePlaybook symptom={session.inputs.symptom ?? ''} sessionId={session.session_id} log={log} /></div>
        <ProblemSessionExtras session={session} log={log} busy={busy} canComplete={session.status === 'active' && !session.unmet_completion_checks?.length}
          initial={startedHere?.sessionId === session.session_id ? startedHere : undefined}
          onComplete={() => command('complete')} onPause={async () => { await command('pause'); }}
          renderStep={(step, extra) => <><StepBody step={step} />{extra}</>} />
      </> : !!session.data.problem_trail?.length && <div className="space-y-2">
        <h3 className="text-sm font-semibold">Hypothesis log</h3>
        <ol className="space-y-2">{log.map((item, index) => <li key={index} className="rounded-md border border-border p-2">
          <div className="flex justify-between gap-2"><p className="font-medium">{item.summary}</p><span className={`shrink-0 text-xs font-medium ${RESULT_CLASS[item.result]}`}>{RESULT_LABEL[item.result]}</span></div>
          {item.steps.length > 0 && <ul className="mt-1 space-y-1 border-l border-border pl-3">{item.steps.map((step, stepIndex) => <li key={`${step.at_ms}-${stepIndex}`} className="text-xs">
            <StepBody step={step} />
          </li>)}</ul>}
        </li>)}</ol>
      </div>}
    </div>}
  </section>;
}

function StepBody({ step }: { step: ProblemStepLike }) {
  return <>
    <span className="text-muted-foreground">{step.kind.replace('_', ' ')} · {new Date(step.at_ms).toLocaleString()}</span>
    <p>{step.summary}</p>
    {step.observation && <p className="text-muted-foreground">Observed: {step.observation}</p>}
    {step.kind === 'verification' && <p className={step.passed ? 'text-success' : 'text-destructive'}>{step.passed ? 'Check passed' : 'Check failed'}</p>}
    {step.next_action && <p className="text-muted-foreground">Next: {step.next_action}</p>}
  </>;
}
