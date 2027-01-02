// One Noesis session form per Knowledge stage (Decision Support, Problem-Solving, Creation, …), so each
// stage's sidebar section holds its own tool instead of all forms living inside Information Intake.
// The forms share Information Intake's namespace and its last session, which they link back to.
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { CheckCircle2 } from 'lucide-react';
import { Button } from '@/ui';
import { IntakeCompletionDrawer } from '../../../knowledge/IntakeCompletionDrawer';
import { usePluginState } from '../usePluginState';
import { ToolPage } from '../../workspaceTools/ToolPage';
import { intakeCall, intakePreflight } from './noesisIntakeApi';
import { NoesisDecisionView } from './NoesisDecisionView';
import { NoesisProblemView } from './NoesisProblemView';
import { NoesisPlaybookView } from './NoesisPlaybookView';
import { NoesisPracticeView } from './NoesisPracticeView';
import { NoesisCreationView } from './NoesisCreationView';
import { NoesisMaintenanceView } from './NoesisMaintenanceView';
import { NoesisIterationView } from './NoesisIterationView';
import { NOESIS_STAGE_VIEWS, type NoesisStage } from './noesisStages';
import { HandOffMenu } from '../../FlowControls';
import { handoffText, useIncomingHandoff } from '../../useIncomingHandoff';
import { COLLECTION_STAGE, STAGE_ENTRY, type Handoff, type Stage } from '../../knowledgeFlow';
import { useNavigate, useSearchParams } from 'react-router-dom';

const FLOW_STAGE: Record<NoesisStage, Stage> = { decision: 'Decision Support', problem: 'Problem-Solving', playbooks: 'Externalization', practice: 'Internalization', creation: 'Creation', maintenance: 'Maintenance', iteration: 'Iteration' };

type Preferences = { namespace: string; lastSessionId?: string };
type Reference = { kind: string; id: string; namespace: string; version: number;
  locator?: { url?: string; page?: number; start?: number; end?: number; section?: string } };
type Session = { session_id: string; mode: string; status: string; revision: number;
  inputs: Record<string, unknown>; references?: Reference[]; access_degraded?: boolean };


/** Where a handed-over problem came from, to return there once it is fixed. */
function originOf(handoff: Handoff) {
  const [collection, id] = handoff.ref?.split(/:(.*)/s) ?? [];
  const views: Record<string, string> = { 'research-projects': 'deep-research-projects', 'personal-sops': 'personal-sops', 'executable-runbooks': 'executable-runbooks' };
  const route = collection === 'decision-journal' && id ? `decision-journal?decision=${encodeURIComponent(id)}`
    : collection && id && (views[collection] || COLLECTION_STAGE[collection]) ? views[collection] ?? collection : STAGE_ENTRY[handoff.from];
  return { label: `${handoff.from}: ${handoff.title}`.slice(0, 200), route, ref: handoff.ref, handoffId: handoff.id };
}

export function NoesisStageView({ stage }: { stage: NoesisStage }) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const definition = NOESIS_STAGE_VIEWS.find((item) => item.stage === stage)!;
  const preferences = usePluginState<Preferences>('information-intake', 'preferences', { namespace: 'research' }, 'modulo.intake.preferences');
  const namespace = preferences.value.namespace;
  const [available, setAvailable] = useState<boolean>();
  const [reason, setReason] = useState<string>();
  const [session, setSession] = useState<Session>();
  const [completionOpen, setCompletionOpen] = useState(false);
  const sessionRef = useRef<Session | undefined>(session);
  sessionRef.current = session;

  useEffect(() => {
    let active = true; setAvailable(undefined);
    void intakePreflight(namespace).then((result) => { if (active) { setAvailable(result.available); setReason(result.reason); } })
      .catch((cause) => { if (active) { setAvailable(false); setReason(cause instanceof Error ? cause.message : String(cause)); } });
    return () => { active = false; };
  }, [namespace]);
  // The last Information Intake session is the origin a new decision, problem or draft links back to.
  useEffect(() => {
    const id = preferences.value.lastSessionId;
    if (!preferences.ready || !id) return;
    let active = true;
    void intakeCall<Session>('inspect_intake_mode', { namespace, session_id: id }).then((value) => { if (active) setSession(value); }).catch(() => { if (active) setSession(undefined); });
    return () => { active = false; };
  }, [namespace, preferences.ready, preferences.value.lastSessionId]);

  const remember = async (next: { session_id: string }) => {
    await preferences.set({ ...preferences.value, namespace, lastSessionId: next.session_id });
    setSession(await intakeCall<Session>('inspect_intake_mode', { namespace, session_id: next.session_id }));
  };
  const ok = available === true;
  // Work handed to this stage: shown above the form; Problem-Solving starts with it as the symptom.
  const incoming = useIncomingHandoff();
  const [handoff, setHandoff] = useState(incoming.handoff);
  useEffect(() => { if (incoming.handoff && !handoff) setHandoff(incoming.handoff); }, [incoming.handoff, handoff]);
  const intent = typeof session?.inputs.intent === 'string' ? session.inputs.intent : typeof session?.inputs.symptom === 'string' ? session.inputs.symptom : '';
  const forms: Record<NoesisStage, ReactNode> = {
    decision: <NoesisDecisionView namespace={namespace} available={ok} originSession={session} onWorkflowLinked={remember} />,
    problem: <NoesisProblemView key={handoff?.id ?? 'blank'} namespace={namespace} available={ok} originSession={session} onWorkflowLinked={remember} initialSymptom={handoff ? `${handoff.title}\n\n${handoffText(handoff)}`.trim() : undefined}
      openSessionId={params.get('session') ?? undefined} startNew={params.get('new') === '1'} incomingOrigin={handoff ? originOf(handoff) : undefined} />,
    playbooks: <NoesisPlaybookView namespace={namespace} available={ok} problemSession={session as Parameters<typeof NoesisPlaybookView>[0]['problemSession']} />,
    practice: <NoesisPracticeView namespace={namespace} available={ok} references={session?.references ?? []} />,
    creation: <NoesisCreationView namespace={namespace} available={ok} origin={session as Parameters<typeof NoesisCreationView>[0]['origin']} />,
    maintenance: <NoesisMaintenanceView namespace={namespace} available={ok} onSessionChanged={remember} />,
    iteration: <NoesisIterationView namespace={namespace} available={ok} onSessionChanged={remember} />,
  };

  return <ToolPage title={definition.label} icon={definition.icon} description={`${definition.description} · namespace ${namespace}`}
    actions={<div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        size="sm"
        variant="outline"
        disabled={!ok || !session || session.status === 'completed'}
        data-testid={`noesis-stage-complete-${stage}`}
        onClick={() => setCompletionOpen(true)}
      >
        <CheckCircle2 className="size-3.5" aria-hidden="true" />
        Complete
      </Button>
      <HandOffMenu from={FLOW_STAGE[stage]} origin={definition.label} variant="outline" item={{ title: intent || definition.label, note: intent, kind: stage === 'problem' ? 'problem' : 'topic' }} />
    </div>}
    notice={available === false ? <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">Noesis is unavailable{reason ? `: ${reason}` : ''}. The form stays read-only until it is back.</p> : undefined}>
    {incoming.handoff && <section aria-label="Incoming" className="space-y-1 rounded-lg border border-primary/40 bg-card p-3 text-sm">
      <p><span className="text-xs font-semibold uppercase tracking-wide text-primary">From {incoming.handoff.from}</span> · {incoming.handoff.url ? <a href={incoming.handoff.url} target="_blank" rel="noreferrer" className="font-medium hover:underline">{incoming.handoff.title}</a> : <span className="font-medium">{incoming.handoff.title}</span>}</p>
      {handoffText(incoming.handoff) && <p className="line-clamp-4 whitespace-pre-wrap text-xs text-muted-foreground">{handoffText(incoming.handoff)}</p>}
      <div className="flex gap-2 pt-1">
        <button type="button" className="text-xs text-primary hover:underline" onClick={() => { incoming.complete(incoming.handoff!.id, `Worked on in ${definition.label}`); incoming.consume(); }}>Mark as taken care of</button>
        <button type="button" className="text-xs text-muted-foreground hover:underline" onClick={incoming.consume}>Hide</button>
      </div>
    </section>}
    <div className="rounded-lg border border-border bg-card p-4 text-sm">{forms[stage]}</div>
    <IntakeCompletionDrawer
      open={completionOpen}
      onOpenChange={setCompletionOpen}
      sessionId={session?.session_id ?? null}
      enclave={namespace}
      mode={session?.mode}
      expectedRevision={session?.revision}
      title={definition.label}
      onExecuteComplete={async ({ sessionId, enclave, expectedRevision, requestKey }) => (
        intakeCall<Record<string, unknown>>('command_intake_mode', {
          namespace: enclave,
          session_id: sessionId,
          command_key: requestKey,
          request_key: requestKey,
          expected_revision: sessionRef.current?.revision ?? expectedRevision ?? 1,
          action: 'complete',
          payload: null,
        })
      )}
      onInlineRemediate={async (_check, action) => {
        if (!action.tool || !session) return;
        await intakeCall<Record<string, unknown>>(action.tool, {
          namespace,
          session_id: session.session_id,
          expected_revision: session.revision,
          ...(action.args ?? {}),
        });
        const refreshed = await intakeCall<Session>('inspect_intake_mode', {
          namespace,
          session_id: session.session_id,
        }).catch(() => undefined);
        if (refreshed) {
          sessionRef.current = refreshed;
          setSession(refreshed);
        }
      }}
      onJump={(href) => navigate(href)}
      onCompleted={(evaluation) => {
        setSession((prev) => (prev && prev.session_id === evaluation.sessionId
          ? { ...prev, status: 'completed', revision: evaluation.revision ?? prev.revision + 1 }
          : prev));
      }}
      onBlocked={(evaluation) => {
        if (evaluation.revision !== undefined) {
          if (sessionRef.current && sessionRef.current.session_id === evaluation.sessionId) {
            sessionRef.current = {
              ...sessionRef.current,
              status: sessionRef.current.status === 'completed' ? 'active' : sessionRef.current.status,
              revision: evaluation.revision,
            };
          }
          setSession((prev) => (prev && prev.session_id === evaluation.sessionId
            ? {
              ...prev,
              status: prev.status === 'completed' ? 'active' : prev.status,
              revision: evaluation.revision ?? prev.revision,
            }
            : prev));
        }
      }}
    />
  </ToolPage>;
}
