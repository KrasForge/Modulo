import { useEffect, useMemo, useState } from 'react';
import { ArrowUpRight, CircleParking, Compass, FileCheck2, Sunset } from 'lucide-react';
import { Button, Checkbox, Input, Textarea, cn } from '@/ui';
import {
  extractDecimalPacks,
  formatRemainingMinutes,
  type IntakeSession,
} from '../../knowledge/intakeModes';
import { parkActiveIntakeSession, useIntakeSession } from '../../knowledge/useIntakeSession';
import {
  buildUphillWorkspaceLinks,
  isUphillItem,
  selectParkedMissionSessions,
  startUphillDiscoverySession,
  type StartUphillDiscoveryResult,
} from '../uphillDiscovery';
import {
  serializeMissionMarkdown,
  type EnclaveProjectedView,
  type HumanTaskItem,
  type MissionEntityV1,
  type OikosSliceState,
  type SystemGateNode,
} from './workMissionsModel';
import { friendlyEnclaveName } from './WorkHubSidebar';

type DossierTab = 'decisions' | 'premortems' | 'waiting_for';

export interface MissionDossierAltitudeProps {
  projected: EnclaveProjectedView;
  selectedMissionId: string | null;
  oikosSlice: OikosSliceState;
  shutdownSummary: string | null;
  onSelectMission: (missionId: string) => void;
  onUpdateCharter: (missionId: string, markdown: string) => void;
  onSyncMissionToVaultNote: (mission: MissionEntityV1) => void;
  onAddDecision: (
    missionId: string,
    entry: {
      title: string;
      expectedValue: string;
      confidenceLowPct: number;
      confidenceHighPct: number;
      brierCalibrationDate: string;
      rationale: string;
    },
  ) => void;
  onAddPremortem: (
    missionId: string,
    entry: { failureMode: string; tripwireCondition: string; mitigation: string },
  ) => void;
  onCyclePremortemStatus: (missionId: string, premortemId: string) => void;
  onAddWaitingFor: (
    missionId: string,
    entry: { counterparty: string; deliverable: string; dueDate: string },
  ) => void;
  onToggleHumanTask: (taskId: string) => void;
  onAttemptTickSystemGate: (gateId: string) => void;
  onOpenCockpit: (viewId: string) => void;
  onRunDailyShutdownRitual: (missionId: string, distilledDecision?: string) => void;
  onStartUphillDiscovery?: (mission: MissionEntityV1, result: StartUphillDiscoveryResult) => void;
  onResumeParkedResearch?: (session: IntakeSession) => void;
}

export function MissionDossierAltitude({
  projected,
  selectedMissionId,
  oikosSlice,
  shutdownSummary,
  onSelectMission,
  onUpdateCharter,
  onSyncMissionToVaultNote,
  onAddDecision,
  onAddPremortem,
  onCyclePremortemStatus,
  onAddWaitingFor,
  onToggleHumanTask,
  onAttemptTickSystemGate,
  onOpenCockpit,
  onRunDailyShutdownRitual,
  onStartUphillDiscovery,
  onResumeParkedResearch,
}: MissionDossierAltitudeProps) {
  const intake = useIntakeSession();
  const allMissions = useMemo(
    () => [...projected.visibleActiveMissions, ...projected.stagedMissions],
    [projected.visibleActiveMissions, projected.stagedMissions],
  );
  const mission = useMemo(
    () =>
      allMissions.find((m) => m.mission_id === selectedMissionId) ??
      allMissions[0] ??
      null,
    [allMissions, selectedMissionId],
  );

  const [drawerTab, setDrawerTab] = useState<DossierTab>('decisions');
  const [decTitle, setDecTitle] = useState('');
  const [decEv, setDecEv] = useState('');
  const [decLow, setDecLow] = useState('75');
  const [decHigh, setDecHigh] = useState('90');
  const [decDate, setDecDate] = useState('2027-01-31');

  const [pmFailure, setPmFailure] = useState('');
  const [pmTripwire, setPmTripwire] = useState('');
  const [pmMitigation, setPmMitigation] = useState('');

  const [wfParty, setWfParty] = useState('');
  const [wfDeliverable, setWfDeliverable] = useState('');
  const [wfDue, setWfDue] = useState('2027-01-10');

  const [distillText, setDistillText] = useState('');
  const [discoveryState, setDiscoveryState] = useState<'idle' | 'starting' | 'linked' | 'error'>('idle');
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);
  const [restoredNotice, setRestoredNotice] = useState<IntakeSession | null>(null);

  useEffect(() => {
    if (!mission) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (!event.altKey || !event.shiftKey || event.code !== 'KeyS') return;
      const active = intake.session;
      if (
        active &&
        active.status === 'active' &&
        active.workspaceLinks?.some((link) => link.kind === 'mission' && link.id === mission.mission_id)
      ) {
        event.preventDefault();
        parkActiveIntakeSession();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mission, intake.session]);

  if (!mission) {
    return (
      <div
        data-testid="altitude-mission-dossier"
        className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground"
      >
        No missions in {friendlyEnclaveName(projected.activeEnclave)} yet.
      </div>
    );
  }

  const mHuman = projected.humanTasks.filter((t) => t.mission_id === mission.mission_id);
  const mGates = projected.systemGates.filter((g) => g.mission_id === mission.mission_id);
  const yamlPreview = serializeMissionMarkdown(mission);
  const missionHillPct = typeof mission.hill_position_pct === 'number'
    ? mission.hill_position_pct
    : (() => {
        const total = mHuman.length + mGates.length;
        if (total === 0) return 0;
        const done =
          mHuman.filter((t) => t.completed).length +
          mGates.filter((g) => g.state === 'VERIFIED_RECEIPT').length;
        return Math.round((done / total) * 100);
      })();
  const isMissionUphill = isUphillItem(missionHillPct);
  const parkedSessions = selectParkedMissionSessions(intake.sessions, mission.mission_id);
  const visibleRestored =
    restoredNotice &&
    restoredNotice.workspaceLinks?.some((link) => link.kind === 'mission' && link.id === mission.mission_id)
      ? restoredNotice
      : null;

  const handleRunUphillDiscovery = async () => {
    setDiscoveryState('starting');
    setDiscoveryError(null);
    try {
      const workspaceLinks = buildUphillWorkspaceLinks({
        workspaceId: 'personal',
        missionId: mission.mission_id,
        missionVersion: mission.revision ?? 1,
      });
      const extracted = extractDecimalPacks(mission.charter_markdown);
      const result = await startUphillDiscoverySession({
        namespace: mission.custody_tier,
        mode: 'Problem-Solving',
        intent: `Uphill discovery for mission ${mission.title}`,
        workspaceLinks,
        decimalPacks: extracted.length > 0 ? extracted : ['d330'],
        trail: mission.wikilinks.length > 0 ? [...mission.wikilinks] : undefined,
        enclaveCustody: mission.custody_tier,
      });
      setDiscoveryState('linked');
      onStartUphillDiscovery?.(mission, result);
    } catch (error) {
      setDiscoveryState('error');
      setDiscoveryError(error instanceof Error ? error.message : 'Unable to start discovery session.');
    }
  };

  const handleResumeParked = (parked: IntakeSession) => {
    const resumed = intake.resumeById(parked.sessionId);
    if (!resumed) return;
    setRestoredNotice(resumed);
    onResumeParkedResearch?.(resumed);
  };

  return (
    <div
      data-testid="altitude-mission-dossier"
      className="min-h-0 flex-1 overflow-y-auto bg-background"
    >
      <div className="mx-auto max-w-6xl space-y-6 p-4 lg:p-6">
        {/* Clean Hero Header */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              {allMissions.map((m) => (
                <button
                  key={m.mission_id}
                  type="button"
                  onClick={() => onSelectMission(m.mission_id)}
                  className={cn(
                    'rounded-full px-2.5 py-0.5 text-xxs font-medium transition-colors',
                    m.mission_id === mission.mission_id
                      ? 'bg-primary/15 text-primary'
                      : 'bg-surface-2 text-muted-foreground hover:text-foreground',
                  )}
                >
                  {m.title}
                </button>
              ))}
            </div>
            <h2 className="mt-2 text-2xl font-semibold tracking-tight text-foreground">
              {mission.title}
            </h2>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Target {mission.target_date} · {mission.weekly_hours_target.toFixed(0)}h / week ·{' '}
              {friendlyEnclaveName(mission.custody_tier)}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {parkedSessions.map((parked) => (
              <button
                key={parked.sessionId}
                type="button"
                data-testid={`resume-parked-research-chip-${parked.sessionId}`}
                className="inline-flex h-8 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/10 px-3 text-xs font-medium text-primary transition-colors hover:bg-primary/15"
                onClick={() => handleResumeParked(parked)}
              >
                <CircleParking className="size-3.5" aria-hidden="true" />
                <span>Resume Parked Research ({formatRemainingMinutes(parked.remainingSeconds)})</span>
              </button>
            ))}
            {isMissionUphill && (
              <Button
                size="sm"
                variant="outline"
                data-testid="run-uphill-discovery-mission-btn"
                className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 text-xs shadow-none"
                disabled={discoveryState === 'starting'}
                title={discoveryError ?? `Start a linked Noesis discovery session for ${mission.title}`}
                onClick={() => void handleRunUphillDiscovery()}
              >
                <Compass className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>{discoveryState === 'linked' ? 'Discovery linked' : 'Run Uphill Discovery'}</span>
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              data-testid="sync-mission-vault-note-btn"
              className="h-8 gap-1.5 rounded-lg border-border/80 bg-surface/60 text-xs shadow-none"
              onClick={() => onSyncMissionToVaultNote(mission)}
            >
              <FileCheck2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Save to Notes</span>
            </Button>
          </div>
        </div>

        {discoveryState === 'error' && discoveryError && (
          <div
            role="alert"
            data-testid="uphill-discovery-error"
            className="rounded-lg border border-destructive/40 bg-destructive/10 px-3 py-2 text-xs text-destructive"
          >
            {discoveryError}
          </div>
        )}

        {visibleRestored && (
          <div
            role="status"
            data-testid="restored-research-status"
            className="rounded-lg border border-primary/25 bg-primary/5 px-3 py-2 text-xs text-foreground"
          >
            Resumed parked research · Packs: {visibleRestored.decimalPacks.join(', ')} · Trail:{' '}
            {visibleRestored.trail?.length ?? 0} steps · Enclave:{' '}
            {visibleRestored.enclaveCustody ?? intake.enclave}
          </div>
        )}

        {/* Calm 2-Column Layout */}
        <div className="grid gap-6 lg:grid-cols-2">
          {/* Left: Charter & Decisions / Risks / Waiting On */}
          <div className="space-y-6">
            <section className="space-y-3 rounded-xl border border-border bg-surface/50 p-5">
              <div className="flex items-center justify-between">
                <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Charter
                </h3>
                <span className="text-xxs text-muted-foreground">Markdown</span>
              </div>
              <Textarea
                rows={8}
                aria-label="Mission Charter Markdown"
                data-testid="mission-charter-editor"
                value={mission.charter_markdown}
                onChange={(e) => onUpdateCharter(mission.mission_id, e.target.value)}
                className="bg-background text-sm leading-relaxed"
              />
              <details className="text-xs">
                <summary className="cursor-pointer text-muted-foreground hover:text-foreground">
                  Frontmatter metadata
                </summary>
                <pre
                  data-testid="mission-yaml-frontmatter"
                  className="mt-2 max-h-44 overflow-auto rounded-lg border border-border bg-background p-2.5 font-mono text-xxs"
                >
                  {yamlPreview}
                </pre>
              </details>
            </section>

            <section className="space-y-4 rounded-xl border border-border bg-surface/50 p-5">
              <div
                role="tablist"
                aria-label="Mission governance notes"
                className="inline-flex items-center rounded-lg border border-border/80 bg-background/70 p-0.5"
              >
                {(
                  [
                    { id: 'decisions', label: `Decisions (${mission.decisions.length})` },
                    { id: 'premortems', label: `Risks (${mission.premortems.length})` },
                    { id: 'waiting_for', label: `Waiting on (${mission.waiting_for.length})` },
                  ] as const
                ).map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    role="tab"
                    aria-selected={drawerTab === t.id}
                    onClick={() => setDrawerTab(t.id)}
                    className={cn(
                      'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                      drawerTab === t.id
                        ? 'bg-surface-2 text-foreground'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {drawerTab === 'decisions' && (
                <div className="space-y-3 text-xs">
                  {mission.decisions.map((d) => (
                    <div
                      key={d.id}
                      className="space-y-1 rounded-lg border border-border bg-background p-3"
                    >
                      <div className="flex items-center justify-between gap-2 font-medium text-foreground">
                        <span>{d.title}</span>
                        <span className="shrink-0 text-xxs text-muted-foreground">
                          {d.confidenceLowPct}–{d.confidenceHighPct}%
                        </span>
                      </div>
                      <p className="text-muted-foreground">{d.expectedValue}</p>
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!decTitle.trim()) return;
                      onAddDecision(mission.mission_id, {
                        title: decTitle.trim(),
                        expectedValue: decEv.trim() || 'Recorded in mission dossier',
                        confidenceLowPct: Number(decLow) || 70,
                        confidenceHighPct: Number(decHigh) || 90,
                        brierCalibrationDate: decDate,
                        rationale: 'Logged from Mission Dossier',
                      });
                      setDecTitle('');
                      setDecEv('');
                    }}
                    className="space-y-2 pt-1"
                  >
                    <Input
                      value={decTitle}
                      onChange={(e) => setDecTitle(e.target.value)}
                      placeholder="Log a decision…"
                      className="h-8 bg-background text-xs"
                    />
                    <div className="flex gap-2">
                      <Input
                        value={decEv}
                        onChange={(e) => setDecEv(e.target.value)}
                        placeholder="Expected outcome…"
                        className="h-8 flex-1 bg-background text-xs"
                      />
                      <Input
                        value={decLow}
                        onChange={(e) => setDecLow(e.target.value)}
                        aria-label="Low confidence"
                        className="h-8 w-12 bg-background text-xs"
                      />
                      <Input
                        value={decHigh}
                        onChange={(e) => setDecHigh(e.target.value)}
                        aria-label="High confidence"
                        className="h-8 w-12 bg-background text-xs"
                      />
                      <Input
                        value={decDate}
                        onChange={(e) => setDecDate(e.target.value)}
                        aria-label="Review date"
                        className="hidden"
                      />
                      <Button type="submit" size="sm" className="h-8 text-xs">
                        Add
                      </Button>
                    </div>
                  </form>
                </div>
              )}

              {drawerTab === 'premortems' && (
                <div className="space-y-3 text-xs">
                  {mission.premortems.map((pm) => (
                    <div
                      key={pm.id}
                      className="space-y-1 rounded-lg border border-border bg-background p-3"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-foreground">{pm.failureMode}</span>
                        <button
                          type="button"
                          onClick={() => onCyclePremortemStatus(mission.mission_id, pm.id)}
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xxs font-medium capitalize',
                            pm.status === 'triggered'
                              ? 'bg-destructive/15 text-destructive'
                              : pm.status === 'watch'
                                ? 'bg-warning/15 text-warning'
                                : 'bg-success/15 text-success',
                          )}
                        >
                          {pm.status}
                        </button>
                      </div>
                      <p className="text-muted-foreground">Signal: {pm.tripwireCondition}</p>
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!pmFailure.trim()) return;
                      onAddPremortem(mission.mission_id, {
                        failureMode: pmFailure.trim(),
                        tripwireCondition: pmTripwire.trim() || 'Threshold reached',
                        mitigation: pmMitigation.trim() || 'Fallback plan',
                      });
                      setPmFailure('');
                      setPmTripwire('');
                      setPmMitigation('');
                    }}
                    className="space-y-2 pt-1"
                  >
                    <Input
                      value={pmFailure}
                      onChange={(e) => setPmFailure(e.target.value)}
                      placeholder="What could go wrong?"
                      className="h-8 bg-background text-xs"
                    />
                    <div className="flex gap-2">
                      <Input
                        value={pmTripwire}
                        onChange={(e) => setPmTripwire(e.target.value)}
                        placeholder="Early warning signal…"
                        className="h-8 flex-1 bg-background text-xs"
                      />
                      <Button type="submit" size="sm" className="h-8 text-xs">
                        Add
                      </Button>
                    </div>
                  </form>
                </div>
              )}

              {drawerTab === 'waiting_for' && (
                <div className="space-y-3 text-xs">
                  {mission.waiting_for.map((wf) => (
                    <div
                      key={wf.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-3"
                    >
                      <div>
                        <div className="font-medium text-foreground">{wf.deliverable}</div>
                        <div className="text-muted-foreground">
                          {wf.counterparty} · Due {wf.dueDate}
                        </div>
                      </div>
                      <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xxs capitalize text-muted-foreground">
                        {wf.status}
                      </span>
                    </div>
                  ))}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      if (!wfDeliverable.trim()) return;
                      onAddWaitingFor(mission.mission_id, {
                        counterparty: wfParty.trim() || 'External',
                        deliverable: wfDeliverable.trim(),
                        dueDate: wfDue,
                      });
                      setWfParty('');
                      setWfDeliverable('');
                    }}
                    className="flex flex-wrap gap-2 pt-1"
                  >
                    <Input
                      value={wfParty}
                      onChange={(e) => setWfParty(e.target.value)}
                      placeholder="Who…"
                      className="h-8 w-28 bg-background text-xs"
                    />
                    <Input
                      value={wfDeliverable}
                      onChange={(e) => setWfDeliverable(e.target.value)}
                      placeholder="Waiting for…"
                      className="h-8 flex-1 bg-background text-xs"
                    />
                    <Input
                      value={wfDue}
                      onChange={(e) => setWfDue(e.target.value)}
                      className="h-8 w-28 bg-background text-xs"
                    />
                    <Button type="submit" size="sm" className="h-8 text-xs">
                      Add
                    </Button>
                  </form>
                </div>
              )}
            </section>
          </div>

          {/* Right: Milestones, Forecast, and End-of-Day Review */}
          <div className="space-y-6">
            <section className="space-y-3 rounded-xl border border-border bg-surface/50 p-5">
              <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                Milestones &amp; tasks
              </h3>
              <div className="divide-y divide-border/70 rounded-lg border border-border bg-background">
                {mHuman.map((ht: HumanTaskItem) => (
                  <div key={ht.id} className="flex items-center gap-3 px-3 py-2.5 text-xs">
                    <Checkbox
                      checked={ht.completed}
                      onCheckedChange={() => onToggleHumanTask(ht.id)}
                    />
                    <span className={cn('flex-1 truncate', ht.completed && 'line-through text-muted-foreground')}>
                      {ht.title}
                    </span>
                    <span className="text-xxs text-muted-foreground">{ht.duration_min}m</span>
                  </div>
                ))}
                {mGates.map((sg: SystemGateNode) => (
                  <div key={sg.id} className="flex items-center justify-between gap-3 px-3 py-2.5 text-xs">
                    <button
                      type="button"
                      onClick={() => onAttemptTickSystemGate(sg.id)}
                      className="flex min-w-0 items-center gap-2.5 text-left"
                    >
                      <span className="text-primary">◈</span>
                      <span className="truncate font-medium text-foreground">{sg.title}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onOpenCockpit(sg.cockpit_view_id)}
                      className="inline-flex shrink-0 items-center gap-1 text-xxs text-primary hover:underline"
                    >
                      <span>{sg.engine}</span>
                      <ArrowUpRight className="size-3" />
                    </button>
                  </div>
                ))}
              </div>
            </section>

            {/* Forecast Card (`#061`) — calm neutral styling */}
            <section
              data-testid="chora-burndown-fan"
              className="space-y-3 rounded-xl border border-border bg-surface/50 p-5"
            >
              <div className="flex items-center justify-between">
                <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  Completion forecast
                </h3>
                <button
                  type="button"
                  onClick={() => onOpenCockpit('simulations')}
                  className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-foreground"
                >
                  <span>Simulations</span>
                  <ArrowUpRight className="size-3" />
                </button>
              </div>
              <div className="grid grid-cols-3 gap-2.5 text-xs">
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="text-xxs text-muted-foreground">Expected (50%)</div>
                  <div className="mt-0.5 text-sm font-semibold">{mission.chora_forecast.p50_date}</div>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="text-xxs text-muted-foreground">Likely (80%)</div>
                  <div className="mt-0.5 text-sm font-semibold text-primary">
                    {mission.chora_forecast.p80_date}
                  </div>
                </div>
                <div className="rounded-lg border border-border bg-background p-3">
                  <div className="text-xxs text-muted-foreground">Conservative (95%)</div>
                  <div className="mt-0.5 text-sm font-semibold">{mission.chora_forecast.p95_date}</div>
                </div>
              </div>
            </section>

            {/* End-of-Day Review (`#036`) */}
            <section
              data-testid="daily-shutdown-ritual"
              className="space-y-3 rounded-xl border border-border bg-surface/50 p-5 text-xs"
            >
              <div className="flex items-center gap-2">
                <Sunset className="size-4 text-muted-foreground" aria-hidden="true" />
                <h3 className="text-xxs font-semibold uppercase tracking-[0.14em] text-muted-foreground">
                  End-of-day wrap-up
                </h3>
              </div>
              <p className="text-muted-foreground">
                Roll unfinished tasks to tomorrow, summarize verified runs ({oikosSlice.active_worktrees}/
                {oikosSlice.max_worktrees} active runners), and optionally capture a key takeaway.
              </p>
              <div className="flex gap-2">
                <Input
                  value={distillText}
                  onChange={(e) => setDistillText(e.target.value)}
                  placeholder="Optional takeaway to save…"
                  aria-label="Distill session takeaway"
                  className="h-8 flex-1 bg-background text-xs"
                />
                <Button
                  size="sm"
                  data-testid="run-shutdown-ritual-btn"
                  onClick={() => {
                    onRunDailyShutdownRitual(mission.mission_id, distillText.trim() || undefined);
                    setDistillText('');
                  }}
                  className="h-8 text-xs"
                >
                  Wrap up
                </Button>
              </div>
              {shutdownSummary && (
                <div
                  role="status"
                  data-testid="shutdown-ritual-summary"
                  className="rounded-lg border border-border bg-background px-3 py-2 text-xs text-foreground"
                >
                  {shutdownSummary}
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
}
