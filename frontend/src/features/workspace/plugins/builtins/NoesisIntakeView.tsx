import { readLegacyValue } from '../../../../services/legacy/browserLegacyStorage';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Newspaper } from 'lucide-react';
import { cn } from '@/ui';
import { usePlugins } from '../PluginProvider';
import { usePluginState } from '../usePluginState';
import type { PluginStateClient } from '../../../../services/pluginStateClient';
import { intakeCall, intakePreflight, type IntakeReadiness } from './noesisIntakeApi';
import { NoesisDecisionView } from './NoesisDecisionView';
import { NoesisProblemView } from './NoesisProblemView';
import { NoesisPlaybookView } from './NoesisPlaybookView';
import { NoesisPracticeView } from './NoesisPracticeView';
import { NoesisCreationView } from './NoesisCreationView';
import { NoesisMaintenanceView } from './NoesisMaintenanceView';
import { NoesisIterationView } from './NoesisIterationView';
import { importLegacyIntake, LEGACY_INTAKE_KEY, planLegacyIntakeMigration, undoLegacyIntake,
  type LegacyIntakePlan } from './legacyIntakeMigration';

type TrailVisit = { source_id: string; url: string; title: string; version: number;
  note?: string; saved: boolean; discovered_via?: string };
type SourceReference = { kind: string; id: string; namespace: string; version: number;
  locator: { url: string } };
type RelatedSuggestion = { suggestion_id: string; method: string; cross_domain: boolean;
  shared_terms: string[]; anchor: { title: string; reference: SourceReference };
  candidate: { source_id: string; title: string; url: string; reference: SourceReference } };
type SourceAnnotation = { body: string; source_version: number };
type Session = {
  session_id: string;
  mode: string;
  status: string;
  revision: number;
  duration_minutes: number;
  remaining_minutes?: number;
  inputs: { feed_item_ids?: string[]; symptom?: string; environment?: string;
    urgency?: string; success_check?: string; research_project_id?: string;
    research_project_revision?: number; definition_of_done?: string[];
    research_budget?: { requests: number; tokens: number; usd_micros: number } };
  data: { decisions?: Record<string, string>; trail?: TrailVisit[] };
  references?: { kind: string; id: string; namespace: string; version: number;
    locator?: { url?: string; page?: number; start?: number; end?: number; section?: string } }[];
  workspace_links?: { system: 'modulo'; workspace_id: string; kind: string;
    id: string; version: number }[];
  access_degraded?: boolean;
  unmet_completion_checks?: string[];
};
type Preferences = { namespace: string; lastSessionId?: string; pendingStartKey?: string;
  pendingExploreKey?: string; pendingCaptureKey?: string };
type ResearchStartRequest = { namespace: string; request_key: string;
  questions: string[]; success_criteria: string[];
  scope: { domains: string[]; namespaces: string[] };
  budget: { requests: number; tokens: number; usd_micros: number };
  origin: { session_id: string; reason: string }; references: SourceReference[] };
type ResearchPending = { namespace: string; request?: ResearchStartRequest };
type ResearchStartResult = { project: { project_id: string; revision: number };
  session: Session };
type ResearchProject = { project_id: string; revision: number; status: string;
  questions: string[]; success_criteria: string[];
  budget: { requests: number; tokens: number; usd_micros: number };
  spent: { requests: number; tokens: number; usd_micros: number };
  links?: { kind: string; id: string; namespace?: string; revision?: number }[];
  reference_availability?: { kind: string; id: string; status: string;
    revision_verified?: boolean }[] };
type MigratedRecord = { key: string; collection: string; legacyId: string; title: string };

function migratedRecords(client: PluginStateClient): MigratedRecord[] {
  return client.list().flatMap(view => {
    if (view.schemaId !== 'modulo.intake.legacy-record' || view.deleted || view.pending || view.conflict ||
        !view.value || typeof view.value !== 'object' || Array.isArray(view.value)) return [];
    const { collection, legacyId, payload } = view.value;
    if (typeof collection !== 'string' || typeof legacyId !== 'string' ||
        !payload || typeof payload !== 'object' || Array.isArray(payload)) return [];
    return [{ key: view.key, collection, legacyId,
      title: typeof payload.title === 'string' && payload.title.trim() ? payload.title : legacyId }];
  }).sort((left, right) => left.collection.localeCompare(right.collection)
    || left.legacyId.localeCompare(right.legacyId));
}

type IntakeTab = 'start' | 'session' | 'setup';
const INTAKE_TABS: { id: IntakeTab; label: string }[] = [
  { id: 'start', label: 'Start a session' }, { id: 'session', label: 'Current session' }, { id: 'setup', label: 'Setup' },
];
type SessionModeId = 'exploration' | 'decision' | 'problem' | 'playbook' | 'practice' | 'creation' | 'maintenance' | 'iteration';
const SESSION_MODES: { id: SessionModeId; label: string; session: string; hint: string }[] = [
  { id: 'exploration', label: 'Exploration', session: 'Exploration', hint: 'Browse with curiosity inside a time box' },
  { id: 'decision', label: 'Decision Support', session: 'Decision Support', hint: 'Make a bounded choice with stakes and a stop rule' },
  { id: 'problem', label: 'Problem-Solving', session: 'Problem-Solving', hint: 'Work a problem step by step' },
  { id: 'playbook', label: 'Playbooks', session: 'Playbook', hint: 'Reuse a procedure that worked before' },
  { id: 'practice', label: 'Retrieval practice', session: 'Internalization', hint: 'Review what you want to keep' },
  { id: 'creation', label: 'Creation', session: 'Creation', hint: 'Turn sources into a draft' },
  { id: 'maintenance', label: 'Maintenance', session: 'Maintenance', hint: 'Keep notes and sources current' },
  { id: 'iteration', label: 'Iteration', session: 'Iteration', hint: 'Improve an earlier result' },
];
const buttonClass = 'min-h-8 rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm transition-colors hover:bg-muted/40 disabled:pointer-events-none disabled:opacity-50';
const noteKey = async (sessionId: string, visit: TrailVisit, body: string) => {
  const bytes = new TextEncoder().encode(JSON.stringify([sessionId, visit.source_id, visit.version, body]));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return `modulo-note-${[...new Uint8Array(digest)].slice(0, 20).map(byte => byte.toString(16).padStart(2, '0')).join('')}`;
};

export function NoesisIntakeView() {
  const plugins = usePlugins();
  const [tab, setTab] = useState<IntakeTab>('start');
  const [mode, setMode] = useState<SessionModeId>('exploration');
  const preferences = usePluginState<Preferences>(
    'information-intake', 'preferences', { namespace: 'research' }, 'modulo.intake.preferences');
  const namespace = preferences.value.namespace;
  const researchPending = usePluginState<ResearchPending>(
    'information-intake', 'research.pending', { namespace }, 'modulo.intake.research-start');
  const pendingResearchRequest = researchPending.value.namespace === namespace
    ? researchPending.value.request : undefined;
  const [namespaceDraft, setNamespaceDraft] = useState(namespace);
  const [preflight, setPreflight] = useState<{ available: boolean; reason?: string;
    readiness?: IntakeReadiness }>();
  const [session, setSession] = useState<Session>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [curiosity, setCuriosity] = useState('');
  const [explorationMinutes, setExplorationMinutes] = useState(90);
  const [captureUrl, setCaptureUrl] = useState('');
  const [captureTitle, setCaptureTitle] = useState('');
  // Daily Briefing hands a story over as ?explore=<url>&title=<title>: prefill an Exploration with it.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const url = params.get('explore'); if (!url) return;
    const title = params.get('title') ?? '';
    setTab('start'); setMode('exploration'); setCuriosity(title); setCaptureUrl(url); setCaptureTitle(title);
    params.delete('explore'); params.delete('title');
    window.history.replaceState(window.history.state, '', `${window.location.pathname}${params.size ? `?${params}` : ''}`);
  }, []);
  const [captureNote, setCaptureNote] = useState('');
  const [captureSaved, setCaptureSaved] = useState(false);
  const [fetchReadable, setFetchReadable] = useState(false);
  const [suggestions, setSuggestions] = useState<RelatedSuggestion[]>([]);
  const [suggestionRefresh, setSuggestionRefresh] = useState(0);
  const [selectedVisit, setSelectedVisit] = useState<TrailVisit>();
  const [sourceAnnotations, setSourceAnnotations] = useState<SourceAnnotation[]>([]);
  const [annotationBody, setAnnotationBody] = useState('');
  const [researchSource, setResearchSource] = useState<TrailVisit>();
  const [researchQuestion, setResearchQuestion] = useState('');
  const [researchDone, setResearchDone] = useState('');
  const [researchRequests, setResearchRequests] = useState('5');
  const [researchTokens, setResearchTokens] = useState('10000');
  const [researchUsd, setResearchUsd] = useState('0');
  const [researchProject, setResearchProject] = useState<ResearchProject>();
  const [researchProjectError, setResearchProjectError] = useState<string>();
  const [researchProjectRefresh, setResearchProjectRefresh] = useState(0);
  const [escalationReason, setEscalationReason] = useState('');
  const [migration, setMigration] = useState<LegacyIntakePlan>();
  const [migrationResult, setMigrationResult] = useState<{
    staged: number; confirmed: number; pending: number; conflicts: number;
    reportPending: boolean; reportConflict: boolean; reportKey: string;
  }>();
  const [undoResult, setUndoResult] = useState<{ pending: number; conflicts: number }>();
  const [migrationBusy, setMigrationBusy] = useState(false);
  const [migrationError, setMigrationError] = useState<string>();
  const loadSequence = useRef(0);
  const [savedRecords, setSavedRecords] = useState<MigratedRecord[]>();
  const [savedRecordsError, setSavedRecordsError] = useState<string>();
  const [savedRecordsBusy, setSavedRecordsBusy] = useState(false);

  const load = useCallback(async () => {
    const sequence = ++loadSequence.current;
    const readiness = await intakePreflight(namespace);
    if (sequence !== loadSequence.current) return;
    setPreflight(readiness);
    if (!readiness.available) { setSession(undefined); setSelectedVisit(undefined); setSourceAnnotations([]); }
  }, [namespace]);

  useEffect(() => {
    if (!preferences.ready) return;
    let active = true;
    const sequenceRef = loadSequence;
    void load().catch(cause => { if (active) { setSession(undefined); setSelectedVisit(undefined);
      setSourceAnnotations([]); setError(String(cause)); } });
    return () => { active = false; sequenceRef.current++; };
  }, [load, preferences.ready]);
  useEffect(() => setNamespaceDraft(namespace), [namespace]);
  useEffect(() => { setSelectedVisit(undefined); setSourceAnnotations([]); }, [session?.session_id, namespace]);
  useEffect(() => {
    const sessionId = preferences.value.lastSessionId;
    if (!preferences.ready || !sessionId) return;
    let active = true;
    void intakeCall<Session>('inspect_intake_mode', { namespace, session_id: sessionId })
      .then(current => { if (active) setSession(current); })
      .catch(cause => { if (active) { setSession(undefined); setSelectedVisit(undefined);
        setSourceAnnotations([]); setError(String(cause)); } });
    return () => { active = false; };
  }, [namespace, preferences.ready, preferences.value.lastSessionId]);
  useEffect(() => {
    if (session?.mode !== 'Exploration' || session.status !== 'active' || session.access_degraded) {
      setSuggestions([]); return;
    }
    let active = true;
    void intakeCall<{ suggestions: RelatedSuggestion[] }>('suggest_exploration_sources', {
      namespace, session_id: session.session_id,
    }).then(result => { if (active) setSuggestions(Array.isArray(result.suggestions) ? result.suggestions : []); })
      .catch(cause => { if (active) setError(String(cause)); });
    return () => { active = false; };
  }, [namespace, session?.access_degraded, session?.mode, session?.revision,
    session?.session_id, session?.status, suggestionRefresh]);

  useEffect(() => {
    const projectId = session?.mode === 'Deep Research' ? session.inputs.research_project_id : undefined;
    setResearchProject(undefined); setResearchProjectError(undefined);
    if (!projectId || preflight?.available !== true) return;
    let active = true;
    void intakeCall<ResearchProject>('inspect_research_project', {
      namespace, project_id: projectId,
    }).then(project => {
      if (!active) return;
      if (project.project_id !== projectId) throw new Error('Noesis returned a different research project.');
      setResearchProject(project);
    }).catch(cause => { if (active) setResearchProjectError(cause instanceof Error ? cause.message : String(cause)); });
    return () => { active = false; };
  }, [namespace, preflight?.available, session?.mode, session?.inputs.research_project_id,
    researchProjectRefresh]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true); setError(undefined);
    try { await action(); await load(); }
    catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      try {
        await load();
        if (session?.session_id) {
          setSession(await intakeCall<Session>('inspect_intake_mode', {
            namespace, session_id: session.session_id,
          }));
        }
      } catch {
        setSession(undefined); setSelectedVisit(undefined); setSourceAnnotations([]);
      }
    }
    finally { setBusy(false); }
  };

  const saveNamespace = async () => {
    const next = namespaceDraft.trim();
    if (!next || next.length > 128) {
      setError('Enter a namespace of at most 128 characters.'); return;
    }
    if (next !== namespace && researchPending.value.request &&
      next !== researchPending.value.namespace) {
      setError('Retry or abandon the pending research start before changing namespace.'); return;
    }
    setBusy(true); setError(undefined); loadSequence.current++;
    setSession(undefined); setSelectedVisit(undefined); setSourceAnnotations([]);
    try { await preferences.set({ namespace: next }); }
    catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const startExploration = () => run(async () => {
    const requestKey = preferences.value.pendingExploreKey ?? `modulo-exploration-${crypto.randomUUID()}`;
    if (!preferences.value.pendingExploreKey) {
      await preferences.set({ ...preferences.value, pendingExploreKey: requestKey });
    }
    const next = await intakeCall<Session>('start_intake_mode', {
      namespace, mode: 'Exploration', request_key: requestKey,
      intent: curiosity.trim() || 'Browse freely', duration_minutes: explorationMinutes,
    });
    await preferences.set({ namespace, lastSessionId: next.session_id });
    setSession(next); setTab('session');
  });

  const capturePage = () => run(async () => {
    if (!session || session.mode !== 'Exploration' || session.status !== 'active')
      throw new Error('Start or resume Exploration before capturing.');
    const requestKey = preferences.value.pendingCaptureKey ?? `modulo-capture-${crypto.randomUUID()}`;
    if (!preferences.value.pendingCaptureKey) {
      await preferences.set({ ...preferences.value, pendingCaptureKey: requestKey });
    }
    const next = await intakeCall<Session>('capture_exploration_page', {
      namespace, session_id: session.session_id, command_key: requestKey,
      expected_revision: session.revision, url: captureUrl.trim(),
      title: captureTitle.trim() || captureUrl.trim(), note: captureNote.trim(),
      saved: captureSaved, fetch_readable: fetchReadable,
    });
    const clean = { ...preferences.value }; delete clean.pendingCaptureKey;
    await preferences.set(clean);
    setSession(next);
    setCaptureUrl(''); setCaptureTitle(''); setCaptureNote('');
    setCaptureSaved(false); setFetchReadable(false);
  });

  const updateExploration = (action: 'pause' | 'resume' | 'complete') => run(async () => {
    if (!session || session.mode !== 'Exploration') return;
    const next = await intakeCall<Session>('command_intake_mode', {
      namespace, session_id: session.session_id,
      command_key: `modulo-${action}-${session.session_id}-${session.revision}`,
      expected_revision: session.revision, action,
    });
    setSession(next);
  });

  const recordEscalation = () => run(async () => {
    if (!session || session.mode !== 'Exploration' || !escalationReason.trim()) return;
    const next = await intakeCall<Session>('command_intake_mode', {
      namespace, session_id: session.session_id,
      command_key: `modulo-escalation-${session.session_id}-${session.revision}`,
      expected_revision: session.revision, action: 'record',
      payload: { data: { escalation_reason: escalationReason.trim() } },
    });
    setSession(next); setEscalationReason('');
  });

  const decideSuggestion = (suggestion: RelatedSuggestion, decision: 'dismiss' | 'follow') => run(async () => {
    if (!session || session.mode !== 'Exploration') return;
    const next = await intakeCall<Session>('decide_exploration_suggestion', {
      namespace, session_id: session.session_id, suggestion_id: suggestion.suggestion_id,
      command_key: `modulo-${decision}-${session.session_id}-${suggestion.suggestion_id}`,
      expected_revision: session.revision,
      expected_candidate_version: suggestion.candidate.reference.version,
      decision, saved: decision === 'follow',
    });
    setSession(next);
  });

  const inspectVisit = async (visit: TrailVisit) => {
    setSelectedVisit(visit); setSourceAnnotations([]); setAnnotationBody('');
    try {
      const source = visit.source_id.startsWith('feed:')
        ? await intakeCall<{ annotations: SourceAnnotation[] }>('inspect_intake_feed_item', {
            namespace, item_id: visit.source_id,
          })
        : await intakeCall<{ annotations: SourceAnnotation[] }>('inspect_exploration_source', {
            namespace, source_id: visit.source_id, version: visit.version,
          });
      setSourceAnnotations((source.annotations ?? []).filter(
        annotation => annotation.source_version === visit.version));
    } catch (cause) { setSelectedVisit(undefined); setSourceAnnotations([]);
      setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const annotateVisit = () => run(async () => {
    if (!session || !selectedVisit) return;
    const isFeed = selectedVisit.source_id.startsWith('feed:');
    const current = isFeed
      ? await intakeCall<{ source_version: number }>('inspect_intake_feed_item', {
          namespace, item_id: selectedVisit.source_id,
        })
      : await intakeCall<{ version: number }>('inspect_exploration_source', {
          namespace, source_id: selectedVisit.source_id,
        });
    const version = 'source_version' in current ? current.source_version : current.version;
    if (version !== selectedVisit.version)
      throw new Error('This source has a newer version. Open the current source before adding a note.');
    await intakeCall(isFeed ? 'annotate_intake_feed_item' : 'annotate_exploration_source', {
      namespace, ...(isFeed ? { item_id: selectedVisit.source_id } : { source_id: selectedVisit.source_id }),
      request_key: await noteKey(session.session_id, selectedVisit, annotationBody.trim()),
      body: annotationBody.trim(),
    });
    await inspectVisit(selectedVisit);
  });

  const startResearch = () => run(async () => {
    let request = pendingResearchRequest;
    if (!request) {
      if (researchPending.value.request)
        throw new Error(`Resolve the pending research start in ${researchPending.value.namespace} first.`);
      if (!session || session.mode !== 'Exploration' || !researchSource?.saved)
        throw new Error('Select a saved Exploration source before starting research.');
      const question = researchQuestion.trim();
      const criteria = researchDone.split('\n').map(line => line.trim()).filter(Boolean);
      if (!question || question.length > 2000 || !criteria.length || criteria.length > 20 ||
        criteria.some(line => line.length > 2000))
        throw new Error('Enter a question and one to twenty reviewable completion criteria.');
      const count = (value: string, label: string) => {
        if (!/^(0|[1-9]\d*)$/.test(value) || !Number.isSafeInteger(Number(value)))
          throw new Error(`${label} must be a nonnegative whole number.`);
        return Number(value);
      };
      const requests = count(researchRequests, 'Request budget');
      const tokens = count(researchTokens, 'Token budget');
      if (!requests || !tokens) throw new Error('Set positive request and token budgets.');
      if (!/^(0|[1-9]\d*)(\.\d{1,6})?$/.test(researchUsd.trim()))
        throw new Error('Max paid spend must be a nonnegative USD amount with at most six decimals.');
      const usd_micros = Math.round(Number(researchUsd.trim()) * 1_000_000);
      if (!Number.isSafeInteger(usd_micros)) throw new Error('Max paid spend is too large.');
      request = {
        namespace, request_key: `modulo-research-${crypto.randomUUID()}`,
        questions: [question], success_criteria: criteria,
        scope: { domains: [], namespaces: [namespace] },
        budget: { requests, tokens, usd_micros },
        origin: { session_id: session.session_id,
          reason: 'Saved Exploration source selected for research' },
        references: [{ kind: researchSource.source_id.startsWith('feed:')
          ? 'intake_feed_item' : 'exploration_source',
        id: researchSource.source_id, namespace, version: researchSource.version,
        locator: { url: researchSource.url } }],
      };
      await researchPending.set({ namespace, request });
      await researchPending.retry();
    }
    const result = await intakeCall<ResearchStartResult>('start_intake_research_topic', request);
    if (!result.project?.project_id || !result.session?.session_id ||
      result.session.inputs?.research_project_id !== result.project.project_id)
      throw new Error('Noesis returned a research topic without its linked project. Retry the saved start.');
    await preferences.set({ namespace, lastSessionId: result.session.session_id });
    setSession(result.session);
    setResearchSource(undefined);
    await researchPending.set({ namespace });
  });

  const previewMigration = async () => {
    setMigrationBusy(true); setMigrationError(undefined); setMigrationResult(undefined);
    setUndoResult(undefined);
    try {
      const client = await plugins.state('information-intake');
      await client.refreshAll();
      setMigration(await planLegacyIntakeMigration(
        readLegacyValue(LEGACY_INTAKE_KEY), client));
    } catch (cause) {
      setMigrationError(cause instanceof Error ? cause.message : String(cause));
    } finally { setMigrationBusy(false); }
  };

  const importMigration = async () => {
    if (!migration || migration.status !== 'ready') return;
    setMigrationBusy(true); setMigrationError(undefined);
    try {
      const client = await plugins.state('information-intake');
      const current = await planLegacyIntakeMigration(
        readLegacyValue(LEGACY_INTAKE_KEY), client);
      if (current.status !== 'ready' || current.sourceDigest !== migration.sourceDigest)
        throw new Error('The local or synced intake data changed. Preview the migration again.');
      const result = await importLegacyIntake(current, client);
      setMigrationResult(result);
      setMigration({ ...current, reportExists: true });
    } catch (cause) {
      setMigrationError(cause instanceof Error ? cause.message : String(cause));
    } finally { setMigrationBusy(false); }
  };

  const undoMigration = async () => {
    if (!migration?.reportExists) return;
    setMigrationBusy(true); setMigrationError(undefined);
    try {
      const client = await plugins.state('information-intake');
      await client.refreshAll();
      const current = await planLegacyIntakeMigration(
        readLegacyValue(LEGACY_INTAKE_KEY), client);
      if (current.status !== 'ready' || !current.reportExists
        || current.sourceDigest !== migration.sourceDigest)
        throw new Error('The local or synced intake data changed. Preview the migration again.');
      setUndoResult(await undoLegacyIntake(current, client));
      setMigrationResult(undefined);
      setMigration({ ...current, reportExists: false });
    } catch (cause) {
      setMigrationError(cause instanceof Error ? cause.message : String(cause));
    } finally { setMigrationBusy(false); }
  };

  const loadSavedRecords = async () => {
    setSavedRecordsBusy(true); setSavedRecordsError(undefined);
    try {
      const client = await plugins.state('information-intake');
      await client.refreshAll();
      setSavedRecords(migratedRecords(client));
    } catch (cause) {
      setSavedRecords(undefined);
      setSavedRecordsError(cause instanceof Error ? cause.message : String(cause));
    } finally { setSavedRecordsBusy(false); }
  };

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
      <header className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border px-4 py-2.5">
        <Newspaper className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-sm font-semibold">Information Intake</h1>
          <p className="truncate text-xs text-muted-foreground">Noesis sessions: explore, decide, solve, practice, create, maintain · namespace {namespace}</p>
        </div>
      </header>
      <nav aria-label="Information Intake sections" className="flex shrink-0 gap-1 overflow-x-auto border-b border-border px-4 py-1.5">
        {INTAKE_TABS.map(item => <button key={item.id} type="button" aria-pressed={tab === item.id} onClick={() => setTab(item.id)}
          className={cn('shrink-0 rounded-md px-2.5 py-1 text-xs transition-colors', tab === item.id ? 'bg-muted font-medium text-foreground' : 'text-muted-foreground hover:text-foreground')}>
          {item.label}{item.id === 'session' && session?.status === 'active' ? <span className="ml-1.5 inline-block size-1.5 rounded-full bg-primary align-middle" aria-label="Session running" /> : null}
        </button>)}
      </nav>
      <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto max-w-4xl space-y-6 p-4 text-sm sm:p-6">

      {preferences.error && <p role="alert" className="text-destructive">Plugin state: {preferences.error}</p>}
      {researchPending.value.request && <div role="status" className="flex flex-wrap items-center gap-3 border border-border p-3">
        <span>A Deep Research topic start is pending in {researchPending.value.namespace}.</span>
        <button className={buttonClass} disabled={busy || !pendingResearchRequest || !researchPending.ready}
          onClick={() => void startResearch()}>Retry pending research start</button>
        <button className={buttonClass} disabled={busy || !researchPending.ready || !!researchPending.conflict}
          onClick={() => void run(async () => { await researchPending.set({ namespace }); })}>
          Abandon pending research start</button>
      </div>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {preflight && !preflight.available &&
        <p role="status" className="border border-border p-3">Noesis is unavailable: {preflight.reason}</p>}
      {tab === 'setup' && <>
      {preflight?.available && preflight.readiness && <details className="rounded-md border border-border p-3 text-sm">
        <summary className="cursor-pointer font-medium">Noesis readiness for {namespace}</summary>
        <p className="mt-2 text-xs text-muted-foreground">{preflight.readiness.enabled_feed_subscription_count} enabled feeds · Source mode: {preflight.readiness.source_mode.replace(/_/g, ' ')}. Tool access does not confirm a complete live journey.</p>
        <ul className="mt-2 space-y-1">
          {preflight.readiness.modes.map(mode => <li key={mode.mode}>
            <span className="font-medium">{mode.mode}</span> · {mode.native_start_possible ? 'Native start possible' : 'Start blocked'}
            {!mode.complete_journey_ready && <span className="text-muted-foreground"> · Full journey pending</span>}
            {mode.blockers.length > 0 && <span className="block text-xs text-muted-foreground">{mode.blockers.join('; ')}</span>}
          </li>)}
        </ul>
      </details>}

      <section className="flex flex-wrap items-end gap-2">
        <label className="grid gap-1">Namespace
          <input className="w-44 rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" value={namespaceDraft}
            onChange={event => setNamespaceDraft(event.target.value)} />
        </label>
        <button className={buttonClass} disabled={busy || !preferences.ready} onClick={() => void saveNamespace()}>Use namespace</button>
      </section>
      </>}

      <div hidden={tab !== 'start'} className="space-y-4">
      <nav aria-label="Session modes" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
        {SESSION_MODES.map(item => <button key={item.id} type="button" aria-pressed={mode === item.id} onClick={() => setMode(item.id)}
          className={cn('rounded-lg border p-3 text-left transition-colors', mode === item.id ? 'border-primary bg-primary/10' : 'border-border bg-card hover:border-border-strong')}>
          <span className="flex items-center justify-between text-sm font-medium">{item.label}{session?.mode === item.session && <span className="size-1.5 rounded-full bg-primary" aria-label="Session running" />}</span>
          <span className="mt-0.5 block text-xs text-muted-foreground">{item.hint}</span>
        </button>)}
      </nav>
      <section hidden={mode !== 'exploration'} className="space-y-2 rounded-lg border border-border bg-card p-4">
        <h2 className="text-sm font-semibold">Start with curiosity</h2>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid min-w-64 flex-1 gap-1">What are you exploring?
            <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={curiosity} onChange={event => setCuriosity(event.target.value)}
              placeholder="Optional — no project or deliverable needed" />
          </label>
          <label className="grid gap-1">Time box
            <select className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={explorationMinutes} onChange={event => setExplorationMinutes(Number(event.target.value))}>
              <option value={60}>60 minutes</option>
              <option value={90}>90 minutes</option>
              <option value={120}>120 minutes</option>
            </select>
          </label>
          <button className={buttonClass} disabled={busy || preflight?.available === false}
            onClick={() => void startExploration()}>Start Exploration</button>
        </div>
      </section>

      <div hidden={mode !== 'decision'} className="rounded-lg border border-border bg-card p-4">
      <NoesisDecisionView namespace={namespace} available={preflight?.available === true}
        originSession={session} onWorkflowLinked={async next => {
          await preferences.set({ namespace, lastSessionId: next.session_id });
          setSession(await intakeCall<Session>('inspect_intake_mode', {
            namespace, session_id: next.session_id,
          }));
        }} />
      </div>

      <div hidden={mode !== 'problem'} className="rounded-lg border border-border bg-card p-4">
      <NoesisProblemView namespace={namespace} available={preflight?.available === true}
        originSession={session} onWorkflowLinked={async next => {
          await preferences.set({ namespace, lastSessionId: next.session_id });
          setSession(await intakeCall<Session>('inspect_intake_mode', {
            namespace, session_id: next.session_id,
          }));
        }} />
      </div>

      <div hidden={mode !== 'playbook'} className="rounded-lg border border-border bg-card p-4">
      <NoesisPlaybookView namespace={namespace} available={preflight?.available === true}
        problemSession={session} />
      </div>
      <div hidden={mode !== 'practice'} className="rounded-lg border border-border bg-card p-4">
      <NoesisPracticeView namespace={namespace} available={preflight?.available === true}
        references={session?.references ?? []} />
      </div>
      <div hidden={mode !== 'creation'} className="rounded-lg border border-border bg-card p-4">
      <NoesisCreationView namespace={namespace} available={preflight?.available === true}
        origin={session} />
      </div>
      <div hidden={mode !== 'maintenance'} className="rounded-lg border border-border bg-card p-4">
      <NoesisMaintenanceView namespace={namespace} available={preflight?.available === true}
        onSessionChanged={async next => {
          await preferences.set({ namespace, lastSessionId: next.session_id });
          setSession(next as Session);
        }} />
      </div>
      <div hidden={mode !== 'iteration'} className="rounded-lg border border-border bg-card p-4">
      <NoesisIterationView namespace={namespace} available={preflight?.available === true}
        onSessionChanged={async next => {
          await preferences.set({ namespace, lastSessionId: next.session_id });
          setSession(next as Session);
        }} />
      </div>
      </div>

      {tab === 'session' && <>
      {session?.mode === 'Deep Research' && session.inputs.research_project_id &&
        <section className="space-y-2 border-b border-border pb-5">
          <h2 className="text-sm font-semibold">Deep Research topic</h2>
          <p className="text-xs text-muted-foreground">Noesis project {session.inputs.research_project_id}
            {' '}· pinned v{session.inputs.research_project_revision ?? 1}</p>
          <button type="button" className="text-xs underline" onClick={() =>
            setResearchProjectRefresh(value => value + 1)}>Refresh project status</button>
          {researchProjectError && <p role="alert">Project unavailable: {researchProjectError}</p>}
          {researchProject && <>
            <p>{researchProject.questions.join('; ')} · {researchProject.status} · project v{researchProject.revision}</p>
            <p className="text-xs text-muted-foreground">Budget: {researchProject.budget.requests} requests,
              {' '}{researchProject.budget.tokens} tokens, ${
                (researchProject.budget.usd_micros / 1_000_000).toFixed(2)} maximum paid spend.
              {' '}Recorded spend: {researchProject.spent.requests} requests,
              {' '}{researchProject.spent.tokens} tokens,
              {' '}${(researchProject.spent.usd_micros / 1_000_000).toFixed(2)}.</p>
            <h3 className="font-medium">Definition of Done</h3>
            <ul className="list-inside list-disc text-sm">{researchProject.success_criteria.map(criterion =>
              <li key={criterion}>{criterion}</li>)}</ul>
            {!!researchProject.links?.some(link => link.kind === 'intake_source') && <>
              <h3 className="font-medium">Pinned intake sources</h3>
              <ul className="list-inside list-disc text-sm">{researchProject.links.map((link, index) =>
                link.kind === 'intake_source' && <li key={`${link.id}:${link.revision}`}>
                  {link.id} · revision {link.revision} · {
                    researchProject.reference_availability?.[index]?.id === link.id
                      ? researchProject.reference_availability[index].status : 'not checked'}
                </li>)}</ul>
            </>}
          </>}
          {!!session.unmet_completion_checks?.length && <p className="text-xs text-muted-foreground">
            Completion still requires: {session.unmet_completion_checks.join(', ')}.
          </p>}
        </section>}
      </>}



      {tab === 'session' && <>
      {session?.mode === 'Exploration' && <section className="space-y-5 border-t border-border pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Exploration trail</h2>
            <p className="text-muted-foreground">{session.status} · {Math.ceil(session.remaining_minutes ?? session.duration_minutes)} minutes remaining</p>
          </div>
          <div className="flex gap-2">
            {session.status === 'active' && <button className={buttonClass} disabled={busy}
              onClick={() => void updateExploration('pause')}>Pause</button>}
            {session.status === 'paused' && <button className={buttonClass} disabled={busy}
              onClick={() => void updateExploration('resume')}>Resume</button>}
            {session.status === 'active' && <button className={buttonClass}
              disabled={busy || !!session.unmet_completion_checks?.length}
              onClick={() => void updateExploration('complete')}>Finish Exploration</button>}
          </div>
        </div>
        {session.status === 'active' && <div className="space-y-3 border-b border-border pb-5">
          <h3 className="font-medium">Add a page</h3>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="grid gap-1">Page URL
              <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring" type="url"
                value={captureUrl} onChange={event => setCaptureUrl(event.target.value)} />
            </label>
            <label className="grid gap-1">Title
              <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={captureTitle} onChange={event => setCaptureTitle(event.target.value)} />
            </label>
          </div>
          <label className="grid gap-1">Your note
            <textarea className="min-h-20 rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={captureNote} onChange={event => setCaptureNote(event.target.value)} />
          </label>
          <div className="flex flex-wrap items-center gap-4">
            <label className="flex items-center gap-2"><input type="checkbox" checked={captureSaved}
              onChange={event => setCaptureSaved(event.target.checked)} />Save</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={fetchReadable}
              onChange={event => setFetchReadable(event.target.checked)} />Fetch readable text</label>
            <button className={buttonClass} disabled={busy || !captureUrl.trim()}
              onClick={() => void capturePage()}>Add to trail</button>
          </div>
        </div>}
        <ul className="divide-y divide-border">
          {session.data.trail?.slice(-20).reverse().map((visit, index) =>
            <li key={`${visit.source_id}-${visit.version}-${index}`} className="space-y-2 py-3">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <a href={visit.url} target="_blank" rel="noopener noreferrer"
                  className="font-medium underline-offset-2 hover:underline">{visit.title}</a>
                <span className="text-xs text-muted-foreground">v{visit.version} · {visit.saved ? 'Saved' : 'Visited'}</span>
              </div>
              {visit.note && <p className="text-muted-foreground">{visit.note}</p>}
              <div className="flex flex-wrap gap-2">
                <button className={buttonClass} disabled={busy} onClick={() => void inspectVisit(visit)}>Notes</button>
                {visit.saved && <button className={buttonClass} disabled={busy || !!researchPending.value.request}
                  onClick={() => { setResearchSource(visit); setResearchQuestion(''); setResearchDone(''); }}>
                  Research this source</button>}
              </div>
            </li>)}
        </ul>
        {!session.data.trail?.length && <p className="text-muted-foreground">No pages visited yet. Finishing without a discovery is valid when the time box ends.</p>}
        {(researchSource || pendingResearchRequest) &&
          <div className="space-y-3 border-t border-border pt-4">
            <h3 className="font-medium">Start a research topic</h3>
            {pendingResearchRequest ? <p role="status" className="text-sm text-muted-foreground">
              A topic start may already be committed in Noesis. Retry the saved request before starting another.
            </p> : <>
              <p className="text-sm text-muted-foreground">Source: {researchSource?.title} · Scope: {namespace}</p>
              <label className="grid gap-1">Research question
                <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  value={researchQuestion} onChange={event => setResearchQuestion(event.target.value)} />
              </label>
              <label className="grid gap-1">Definition of Done
                <textarea className="min-h-20 rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                  placeholder="One reviewable criterion per line" value={researchDone}
                  onChange={event => setResearchDone(event.target.value)} />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className="grid gap-1">Request budget
                  <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    type="number" min="1" step="1" value={researchRequests}
                    onChange={event => setResearchRequests(event.target.value)} />
                </label>
                <label className="grid gap-1">Token budget
                  <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    type="number" min="1" step="1" value={researchTokens}
                    onChange={event => setResearchTokens(event.target.value)} />
                </label>
                <label className="grid gap-1">Max paid spend (USD)
                  <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                    type="number" min="0" step="0.01" value={researchUsd}
                    onChange={event => setResearchUsd(event.target.value)} />
                </label>
              </div>
            </>}
            {researchPending.error && <p role="alert">Research start state: {researchPending.error}</p>}
            {researchPending.conflict && <p role="alert">Resolve the research start sync conflict before retrying.</p>}
            <div className="flex gap-2">
              <button className={buttonClass} disabled={busy || !researchPending.ready || !!researchPending.conflict}
                onClick={() => void startResearch()}>{pendingResearchRequest ? 'Retry saved topic start' : 'Start topic and project'}</button>
              {pendingResearchRequest && <button className={buttonClass} disabled={busy || !researchPending.ready}
                onClick={() => void run(async () => { await researchPending.set({ namespace }); })}>
                Abandon pending start</button>}
              {!pendingResearchRequest && <button className={buttonClass} disabled={busy}
                onClick={() => setResearchSource(undefined)}>Cancel</button>}
            </div>
          </div>}
        {selectedVisit && !session.access_degraded && <div className="space-y-2 border-t border-border pt-4">
          <h3 className="font-medium">Notes on {selectedVisit.title} · v{selectedVisit.version}</h3>
          {sourceAnnotations.map((annotation, index) =>
            <p key={`${annotation.source_version}-${index}`} className="text-muted-foreground">{annotation.body}</p>)}
          {!sourceAnnotations.length && <p className="text-muted-foreground">No source notes yet.</p>}
          <label className="grid gap-1">Add a source note
            <textarea className="min-h-20 rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
              value={annotationBody} onChange={event => setAnnotationBody(event.target.value)} />
          </label>
          <button className={buttonClass} disabled={busy || !annotationBody.trim()}
            onClick={() => void annotateVisit()}>Save note</button>
        </div>}
        {session.status === 'active' && <div className="space-y-2 border-t border-border pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="font-medium">Related reading</h3>
            <button className={buttonClass} disabled={busy}
              onClick={() => setSuggestionRefresh(value => value + 1)}>Refresh suggestions</button>
          </div>
          {!suggestions.length && <p className="text-muted-foreground">No related pages in your captured sources yet.</p>}
          {suggestions.map(suggestion => <div key={suggestion.suggestion_id} className="space-y-1 py-2">
            <a href={suggestion.candidate.url} target="_blank" rel="noopener noreferrer"
              className="font-medium underline-offset-2 hover:underline">{suggestion.candidate.title}</a>
            <p className="text-xs text-muted-foreground">Shared with {suggestion.anchor.title}: {suggestion.shared_terms.join(', ')}
              {suggestion.cross_domain ? ' · Different sites' : ''}</p>
            <div className="flex gap-2">
              <button className={buttonClass} disabled={busy} onClick={() => void decideSuggestion(suggestion, 'follow')}>Follow and save</button>
              <button className={buttonClass} disabled={busy} onClick={() => void decideSuggestion(suggestion, 'dismiss')}>Dismiss</button>
            </div>
          </div>)}
        </div>}
        {session.status === 'active' && session.unmet_completion_checks?.includes('timebox_or_escalation') &&
          <div className="flex flex-wrap items-end gap-2 border-t border-border pt-4">
            <label className="grid min-w-64 flex-1 gap-1">Reason to end early
              <input className="rounded-md border border-input bg-background px-2.5 py-1.5 shadow-sm focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                value={escalationReason} onChange={event => setEscalationReason(event.target.value)} />
            </label>
            <button className={buttonClass} disabled={busy || !escalationReason.trim()}
              onClick={() => void recordEscalation()}>Record escalation</button>
          </div>}
      </section>}
      </>}

      {tab === 'setup' && <>
      <section className="space-y-3 border-t border-border pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Knowledge · Research Workflow data</h2>
            <p className="text-muted-foreground">Preview this browser's Research Workflow and Information Intake records, then copy them into signed-in plugin state. The original local data stays in place.</p>
          </div>
          <button className={buttonClass} disabled={migrationBusy || !preferences.ready}
            onClick={() => void previewMigration()}>Preview local intake</button>
        </div>
        {migrationError && <p role="alert" className="text-destructive">{migrationError}</p>}
        {migration?.status === 'absent' && <p role="status">No browser-local Information Intake records found on this device.</p>}
        {migration && migration.status !== 'absent' && <div className="space-y-2">
          <p>{migration.records.length} records · {migration.toCreate} to add · {migration.alreadyPresent} already present</p>
          <dl className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground">
            {Object.entries(migration.counts).filter(([, count]) => count > 0).map(([name, count]) =>
              <div key={name} className="flex gap-1"><dt>{name}</dt><dd>{count}</dd></div>)}
          </dl>
          {migration.blockers.map(message => <p key={message} role="alert" className="text-destructive">{message}</p>)}
          {migration.warnings.map((message, index) => <p key={`${index}-${message}`} className="text-muted-foreground">{message}</p>)}
          <button className={buttonClass} disabled={migrationBusy || migration.status !== 'ready'}
            onClick={() => void importMigration()}>Import into plugin state</button>
          {migration.reportExists && <button className={buttonClass} disabled={migrationBusy}
            onClick={() => void undoMigration()}>Undo unchanged import</button>}
        </div>}
        {migrationResult && <p role="status">
          Import report {migrationResult.reportKey}: {migrationResult.confirmed} confirmed,
          {' '}{migrationResult.pending} queued, {migrationResult.conflicts} conflicts.
          {migrationResult.reportPending && ' The report is queued.'}
          {migrationResult.reportConflict && ' The report has a conflict.'}
          The browser-local copy was retained.
        </p>}
        {undoResult && <p role="status">Undo queued {undoResult.pending} deletions with {undoResult.conflicts} conflicts. The browser-local copy was retained.</p>}
      </section>

      <section className="space-y-3 border-t border-border pt-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold">Migrated Research Workflow records</h2>
            <p className="text-muted-foreground">Read-only records from your signed-in Modulo plugin state, including on another device.</p>
          </div>
          <button className={buttonClass} disabled={savedRecordsBusy || !preferences.ready}
            onClick={() => void loadSavedRecords()}>Load saved records</button>
        </div>
        {savedRecordsError && <p role="alert" className="text-destructive">{savedRecordsError}</p>}
        {savedRecords && <>
          <p role="status">{savedRecords.length} migrated records available.</p>
          <ul className="divide-y divide-border">
            {savedRecords.slice(0, 50).map(record => <li key={record.key} className="flex flex-wrap gap-x-3 py-2">
              <span className="text-muted-foreground">{record.collection}</span>
              <span className="font-medium">{record.title}</span>
              <span className="font-mono text-xs text-muted-foreground">{record.legacyId}</span>
            </li>)}
          </ul>
          {savedRecords.length > 50 && <p className="text-muted-foreground">Showing the first 50 records.</p>}
        </>}
      </section>
      </>}
      </div>
      </div>
    </div>
  );
}
