// One Noesis session form per Knowledge stage (Decision Support, Problem-Solving, Creation, …), so each
// stage's sidebar section holds its own tool instead of all forms living inside Information Intake.
// The forms share Information Intake's namespace and its last session, which they link back to.
import { useEffect, useState, type ReactNode } from 'react';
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

type Preferences = { namespace: string; lastSessionId?: string };
type Reference = { kind: string; id: string; namespace: string; version: number;
  locator?: { url?: string; page?: number; start?: number; end?: number; section?: string } };
type Session = { session_id: string; mode: string; status: string; revision: number;
  inputs: Record<string, unknown>; references?: Reference[]; access_degraded?: boolean };


export function NoesisStageView({ stage }: { stage: NoesisStage }) {
  const definition = NOESIS_STAGE_VIEWS.find((item) => item.stage === stage)!;
  const preferences = usePluginState<Preferences>('information-intake', 'preferences', { namespace: 'research' }, 'modulo.intake.preferences');
  const namespace = preferences.value.namespace;
  const [available, setAvailable] = useState<boolean>();
  const [reason, setReason] = useState<string>();
  const [session, setSession] = useState<Session>();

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
  const forms: Record<NoesisStage, ReactNode> = {
    decision: <NoesisDecisionView namespace={namespace} available={ok} originSession={session} onWorkflowLinked={remember} />,
    problem: <NoesisProblemView namespace={namespace} available={ok} originSession={session} onWorkflowLinked={remember} />,
    playbooks: <NoesisPlaybookView namespace={namespace} available={ok} problemSession={session as Parameters<typeof NoesisPlaybookView>[0]['problemSession']} />,
    practice: <NoesisPracticeView namespace={namespace} available={ok} references={session?.references ?? []} />,
    creation: <NoesisCreationView namespace={namespace} available={ok} origin={session as Parameters<typeof NoesisCreationView>[0]['origin']} />,
    maintenance: <NoesisMaintenanceView namespace={namespace} available={ok} onSessionChanged={remember} />,
    iteration: <NoesisIterationView namespace={namespace} available={ok} onSessionChanged={remember} />,
  };

  return <ToolPage title={definition.label} icon={definition.icon} description={`${definition.description} · namespace ${namespace}`}
    notice={available === false ? <p role="status" className="rounded-md border border-warning/40 bg-warning/10 px-3 py-2 text-sm">Noesis is unavailable{reason ? `: ${reason}` : ''}. The form stays read-only until it is back.</p> : undefined}>
    <div className="rounded-lg border border-border bg-card p-4 text-sm">{forms[stage]}</div>
  </ToolPage>;
}
