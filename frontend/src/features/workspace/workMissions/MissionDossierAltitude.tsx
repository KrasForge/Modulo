import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  BarChart3,
  BookCheck,
  CheckSquare,
  Clock,
  FileCheck2,
  FileText,
  ShieldAlert,
  Sparkles,
  Square,
  Sunset,
} from 'lucide-react';
import { Badge, Button, Input, Textarea, cn } from '@/ui';
import {
  serializeMissionMarkdown,
  type EnclaveProjectedView,
  type HumanTaskItem,
  type MissionEntityV1,
  type OikosSliceState,
  type SystemGateNode,
} from './workMissionsModel';

type EpistemicDrawerTab = 'decisions' | 'premortems' | 'waiting_for';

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
}: MissionDossierAltitudeProps) {
  const allEnclaveMissions = useMemo(
    () => [...projected.visibleActiveMissions, ...projected.stagedMissions],
    [projected.visibleActiveMissions, projected.stagedMissions],
  );
  const mission = useMemo(
    () =>
      allEnclaveMissions.find((m) => m.mission_id === selectedMissionId) ??
      allEnclaveMissions[0] ??
      null,
    [allEnclaveMissions, selectedMissionId],
  );

  const [drawerTab, setDrawerTab] = useState<EpistemicDrawerTab>('decisions');
  const [showYamlFrontmatter, setShowYamlFrontmatter] = useState(false);

  // Decision form
  const [decTitle, setDecTitle] = useState('');
  const [decEv, setDecEv] = useState('');
  const [decLow, setDecLow] = useState('75');
  const [decHigh, setDecHigh] = useState('92');
  const [decDate, setDecDate] = useState('2027-01-31');

  // Premortem form
  const [pmFailure, setPmFailure] = useState('');
  const [pmTripwire, setPmTripwire] = useState('');
  const [pmMitigation, setPmMitigation] = useState('');

  // Waiting-for form
  const [wfParty, setWfParty] = useState('');
  const [wfDeliverable, setWfDeliverable] = useState('');
  const [wfDue, setWfDue] = useState('2027-01-10');

  // Daily shutdown /vault-review distill input
  const [distillText, setDistillText] = useState('');

  if (!mission) {
    return (
      <div
        data-testid="altitude-mission-dossier"
        className="flex flex-1 items-center justify-center p-8 text-sm text-muted-foreground"
      >
        No Mission exists in custody enclave <code className="mx-1 font-mono">{projected.activeEnclave}</code>{' '}
        yet. Create one from Flight Deck (Alt+1).
      </div>
    );
  }

  const mHuman = projected.humanTasks.filter((t) => t.mission_id === mission.mission_id);
  const mGates = projected.systemGates.filter((g) => g.mission_id === mission.mission_id);
  const yamlPreview = serializeMissionMarkdown(mission);

  return (
    <div
      data-testid="altitude-mission-dossier"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden"
    >
      {/* Dossier Sub-header: Mission Picker + Export/Sync to Vault Note */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/30 px-4 py-2 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-mono text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
            Mission Dossier (Alt+2)
          </span>
          {allEnclaveMissions.map((m) => (
            <button
              key={m.mission_id}
              type="button"
              onClick={() => onSelectMission(m.mission_id)}
              className={cn(
                'rounded border px-2 py-0.5 font-mono text-[11px] transition-colors',
                m.mission_id === mission.mission_id
                  ? 'border-primary bg-primary/15 font-semibold text-foreground'
                  : 'border-border bg-background text-muted-foreground hover:text-foreground',
              )}
            >
              {m.mission_id}
            </button>
          ))}
          <Badge variant="outline" className="font-mono text-[10px]">
            {mission.okr_parent}
          </Badge>
        </div>

        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            className="h-7 text-xs"
            onClick={() => setShowYamlFrontmatter((v) => !v)}
          >
            {showYamlFrontmatter ? 'Hide YAML Frontmatter' : 'YAML Frontmatter (#005)'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            data-testid="sync-mission-vault-note-btn"
            className="h-7 gap-1 text-xs"
            onClick={() => onSyncMissionToVaultNote(mission)}
          >
            <FileCheck2 className="size-3.5" />
            <span>Sync to Vault Note (#001)</span>
          </Button>
        </div>
      </div>

      {/* Two-Pane 50% / 50% Split (§2.3) */}
      <div className="grid min-h-0 flex-1 divide-y divide-border overflow-y-auto lg:grid-cols-2 lg:divide-x lg:divide-y-0 lg:overflow-hidden">
        {/* LEFT COLUMN (50%): Narrative Charter (#001/#005) + Decision/Premortem/Waiting-For Drawers */}
        <section
          aria-label="Mission Narrative and Epistemic Governance"
          className="flex min-h-0 flex-col space-y-4 overflow-y-auto p-4"
        >
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-xs font-semibold">
                <FileText className="size-3.5 text-primary" />
                <span>
                  {mission.mission_id}: {mission.title}
                </span>
              </div>
              <span className="font-mono text-[10px] text-muted-foreground">
                Target {mission.target_date} • {mission.weekly_hours_target.toFixed(1)}h/wk
              </span>
            </div>

            {showYamlFrontmatter && (
              <pre
                data-testid="mission-yaml-frontmatter"
                className="max-h-48 overflow-auto rounded-md border border-border bg-muted/40 p-2.5 font-mono text-[11px] leading-relaxed"
              >
                {yamlPreview}
              </pre>
            )}

            <Textarea
              rows={8}
              aria-label="Mission Charter Markdown"
              data-testid="mission-charter-editor"
              value={mission.charter_markdown}
              onChange={(e) => onUpdateCharter(mission.mission_id, e.target.value)}
              className="font-mono text-xs leading-relaxed"
            />
          </div>

          {/* Tabbed Epistemic Governance Drawers (#039, #040, #042) */}
          <div className="space-y-3 rounded-lg border border-border bg-surface/20 p-3">
            <div role="tablist" aria-label="Epistemic Drawers" className="flex flex-wrap gap-1.5">
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'decisions'}
                data-testid="dossier-tab-decisions"
                onClick={() => setDrawerTab('decisions')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                  drawerTab === 'decisions'
                    ? 'bg-primary/15 text-foreground'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                <BookCheck className="size-3.5" />
                <span>Decision Journal (#039) ({mission.decisions.length})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'premortems'}
                data-testid="dossier-tab-premortems"
                onClick={() => setDrawerTab('premortems')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                  drawerTab === 'premortems'
                    ? 'bg-primary/15 text-foreground'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                <ShieldAlert className="size-3.5" />
                <span>Premortem & Tripwires (#040) ({mission.premortems.length})</span>
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={drawerTab === 'waiting_for'}
                data-testid="dossier-tab-waiting"
                onClick={() => setDrawerTab('waiting_for')}
                className={cn(
                  'inline-flex items-center gap-1 rounded px-2.5 py-1 text-xs font-medium',
                  drawerTab === 'waiting_for'
                    ? 'bg-primary/15 text-foreground'
                    : 'text-muted-foreground hover:bg-muted',
                )}
              >
                <Clock className="size-3.5" />
                <span>Waiting-For / SLAs (#042) ({mission.waiting_for.length})</span>
              </button>
            </div>

            {drawerTab === 'decisions' && (
              <div className="space-y-2.5 text-xs">
                {mission.decisions.map((d) => (
                  <div
                    key={d.id}
                    className="rounded-md border border-border bg-background p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span>{d.title}</span>
                      <Badge variant="outline" className="font-mono text-[10px]">
                        CI [{d.confidenceLowPct}%–{d.confidenceHighPct}%] · Brier {d.brierCalibrationDate}
                      </Badge>
                    </div>
                    <div className="font-mono text-[11px] text-primary/90">EV: {d.expectedValue}</div>
                    <p className="text-muted-foreground">{d.rationale}</p>
                  </div>
                ))}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!decTitle.trim()) return;
                    onAddDecision(mission.mission_id, {
                      title: decTitle.trim(),
                      expectedValue: decEv.trim() || 'Positive expected epistemic leverage',
                      confidenceLowPct: Number(decLow) || 70,
                      confidenceHighPct: Number(decHigh) || 90,
                      brierCalibrationDate: decDate,
                      rationale: 'Logged from Mission Dossier (#039)',
                    });
                    setDecTitle('');
                    setDecEv('');
                  }}
                  className="grid gap-2 rounded border border-dashed border-border p-2 sm:grid-cols-2"
                >
                  <Input
                    value={decTitle}
                    onChange={(e) => setDecTitle(e.target.value)}
                    placeholder="Decision hypothesis…"
                    aria-label="Decision hypothesis"
                    className="h-7 text-xs sm:col-span-2"
                  />
                  <Input
                    value={decEv}
                    onChange={(e) => setDecEv(e.target.value)}
                    placeholder="Expected value (EV)…"
                    aria-label="Expected value"
                    className="h-7 text-xs"
                  />
                  <div className="flex items-center gap-1">
                    <Input
                      value={decLow}
                      onChange={(e) => setDecLow(e.target.value)}
                      aria-label="Confidence low %"
                      className="h-7 w-14 font-mono text-xs"
                    />
                    <span>–</span>
                    <Input
                      value={decHigh}
                      onChange={(e) => setDecHigh(e.target.value)}
                      aria-label="Confidence high %"
                      className="h-7 w-14 font-mono text-xs"
                    />
                    <Input
                      value={decDate}
                      onChange={(e) => setDecDate(e.target.value)}
                      aria-label="Brier calibration date"
                      className="h-7 flex-1 font-mono text-xs"
                    />
                    <Button type="submit" size="sm" className="h-7 text-xs">
                      Log
                    </Button>
                  </div>
                </form>
              </div>
            )}

            {drawerTab === 'premortems' && (
              <div className="space-y-2.5 text-xs">
                {mission.premortems.map((pm) => (
                  <div
                    key={pm.id}
                    className="rounded-md border border-border bg-background p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">{pm.failureMode}</span>
                      <button
                        type="button"
                        onClick={() => onCyclePremortemStatus(mission.mission_id, pm.id)}
                        className={cn(
                          'rounded border px-1.5 py-0.5 font-mono text-[10px] uppercase',
                          pm.status === 'triggered'
                            ? 'border-red-500/60 bg-red-500/15 text-red-600'
                            : pm.status === 'watch'
                              ? 'border-amber-500/60 bg-amber-500/15 text-amber-600'
                              : 'border-emerald-500/50 bg-emerald-500/10 text-emerald-600',
                        )}
                      >
                        {pm.status}
                      </button>
                    </div>
                    <div className="font-mono text-[11px] text-muted-foreground">
                      Tripwire: {pm.tripwireCondition}
                    </div>
                    <div className="text-[11px]">Mitigation: {pm.mitigation}</div>
                  </div>
                ))}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!pmFailure.trim()) return;
                    onAddPremortem(mission.mission_id, {
                      failureMode: pmFailure.trim(),
                      tripwireCondition: pmTripwire.trim() || 'Threshold breach observed',
                      mitigation: pmMitigation.trim() || 'Fallback to staged slice',
                    });
                    setPmFailure('');
                    setPmTripwire('');
                    setPmMitigation('');
                  }}
                  className="space-y-1.5 rounded border border-dashed border-border p-2"
                >
                  <Input
                    value={pmFailure}
                    onChange={(e) => setPmFailure(e.target.value)}
                    placeholder="Failure mode…"
                    className="h-7 text-xs"
                  />
                  <div className="flex gap-1.5">
                    <Input
                      value={pmTripwire}
                      onChange={(e) => setPmTripwire(e.target.value)}
                      placeholder="Observable tripwire…"
                      className="h-7 flex-1 text-xs"
                    />
                    <Input
                      value={pmMitigation}
                      onChange={(e) => setPmMitigation(e.target.value)}
                      placeholder="Mitigation…"
                      className="h-7 flex-1 text-xs"
                    />
                    <Button type="submit" size="sm" className="h-7 text-xs">
                      Add
                    </Button>
                  </div>
                </form>
              </div>
            )}

            {drawerTab === 'waiting_for' && (
              <div className="space-y-2.5 text-xs">
                {mission.waiting_for.map((wf) => (
                  <div
                    key={wf.id}
                    className="flex items-center justify-between gap-2 rounded-md border border-border bg-background p-2.5"
                  >
                    <div>
                      <div className="font-semibold">{wf.deliverable}</div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        From: {wf.counterparty} · SLA {wf.dueDate}
                      </div>
                    </div>
                    <Badge variant="outline" className="font-mono text-[10px]">
                      {wf.status.toUpperCase()}
                    </Badge>
                  </div>
                ))}

                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!wfDeliverable.trim()) return;
                    onAddWaitingFor(mission.mission_id, {
                      counterparty: wfParty.trim() || 'External Dependency',
                      deliverable: wfDeliverable.trim(),
                      dueDate: wfDue,
                    });
                    setWfParty('');
                    setWfDeliverable('');
                  }}
                  className="flex flex-wrap gap-1.5 rounded border border-dashed border-border p-2"
                >
                  <Input
                    value={wfParty}
                    onChange={(e) => setWfParty(e.target.value)}
                    placeholder="Counterparty…"
                    className="h-7 w-32 text-xs"
                  />
                  <Input
                    value={wfDeliverable}
                    onChange={(e) => setWfDeliverable(e.target.value)}
                    placeholder="Deliverable…"
                    className="h-7 min-w-36 flex-1 text-xs"
                  />
                  <Input
                    value={wfDue}
                    onChange={(e) => setWfDue(e.target.value)}
                    className="h-7 w-28 font-mono text-xs"
                  />
                  <Button type="submit" size="sm" className="h-7 text-xs">
                    Add
                  </Button>
                </form>
              </div>
            )}
          </div>
        </section>

        {/* RIGHT COLUMN (50%): Merged Human + Agent Milestone Tree, Chora Fan (#061), Daily Shutdown (#036) */}
        <section
          aria-label="Mission Execution and Assurance"
          className="flex min-h-0 flex-col space-y-4 overflow-y-auto p-4"
        >
          {/* Merged Human [ ] + Agent ◈ Milestone Tree */}
          <div className="space-y-2 rounded-lg border border-border bg-surface/20 p-3">
            <div className="flex items-center justify-between text-xs font-semibold">
              <span>Merged Human [ ] + Agent ◈ Milestone Tree</span>
              <span className="font-mono text-[10px] text-muted-foreground">
                Repos: {mission.linked_repos.join(', ') || 'Vault'}
              </span>
            </div>

            <div className="space-y-1.5">
              {mHuman.map((ht: HumanTaskItem) => (
                <div
                  key={ht.id}
                  className="flex items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onToggleHumanTask(ht.id)}
                    className="flex min-w-0 items-center gap-2 text-left"
                  >
                    {ht.completed ? (
                      <CheckSquare className="size-4 shrink-0 text-primary" />
                    ) : (
                      <Square className="size-4 shrink-0 text-primary" />
                    )}
                    <span className={cn('truncate', ht.completed && 'line-through text-muted-foreground')}>
                      {ht.title}
                    </span>
                  </button>
                  <span className="shrink-0 font-mono text-[10px] text-muted-foreground">
                    Human · {ht.duration_min}m
                  </span>
                </div>
              ))}

              {mGates.map((sg: SystemGateNode) => (
                <div
                  key={sg.id}
                  className="flex items-center justify-between gap-2 rounded border border-border bg-background px-2.5 py-2 text-xs"
                >
                  <button
                    type="button"
                    onClick={() => onAttemptTickSystemGate(sg.id)}
                    className="flex min-w-0 items-center gap-2 text-left"
                  >
                    <span className="font-mono text-sm text-cyan-500">◈</span>
                    <div className="min-w-0">
                      <div className="truncate font-medium">{sg.title}</div>
                      <div className="truncate font-mono text-[10px] text-muted-foreground">
                        {sg.projector_plugin_id} · {sg.required_receipt_kind}
                      </div>
                    </div>
                  </button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => onOpenCockpit(sg.cockpit_view_id)}
                    className="h-6 shrink-0 gap-1 px-2 text-[10px]"
                  >
                    <span>{sg.engine}</span>
                    <ArrowUpRight className="size-3" />
                  </Button>
                </div>
              ))}
            </div>
          </div>

          {/* #061 Chora Sensitivity & Burndown Fan */}
          <div
            data-testid="chora-burndown-fan"
            data-plugin-id="engineering.chora_sweep_dashboard"
            className="space-y-2.5 rounded-lg border border-border bg-surface/20 p-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold">
                <BarChart3 className="size-3.5 text-cyan-500" />
                <span>Chora Monte Carlo Burndown Fan (#061)</span>
              </div>
              <button
                type="button"
                onClick={() => onOpenCockpit('simulations')}
                className="inline-flex items-center gap-1 font-mono text-[10px] text-primary hover:underline"
              >
                <span>{mission.chora_forecast.receipt_ref}</span>
                <ArrowUpRight className="size-3" />
              </button>
            </div>

            <svg
              viewBox="0 0 320 92"
              role="img"
              aria-label="Chora Monte Carlo completion quantiles p50 p80 p95"
              className="h-24 w-full rounded border border-border/60 bg-background/80"
            >
              {/* p95 outer uncertainty fan */}
              <polygon
                points="16,16 140,36 300,82 220,82 140,46"
                fill="rgba(6,182,212,0.13)"
              />
              {/* p80 mid cone */}
              <polygon
                points="16,16 140,38 258,82 204,82 140,44"
                fill="rgba(6,182,212,0.24)"
              />
              {/* p50 median trajectory */}
              <polyline
                points="16,16 140,41 215,82"
                fill="none"
                stroke="rgb(6,182,212)"
                strokeWidth="2.2"
              />
              <line x1="16" y1="82" x2="306" y2="82" stroke="currentColor" strokeOpacity="0.2" />
              <text x="195" y="76" fontSize="9" fill="currentColor" opacity="0.8">
                p50 {mission.chora_forecast.p50_date}
              </text>
              <text x="242" y="64" fontSize="9" fill="currentColor" opacity="0.7">
                p80 {mission.chora_forecast.p80_date}
              </text>
              <text x="264" y="48" fontSize="9" fill="currentColor" opacity="0.6">
                p95 {mission.chora_forecast.p95_date}
              </text>
            </svg>

            <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
              <div className="rounded border border-border bg-background p-2">
                <div className="text-[10px] text-muted-foreground">p50 Median</div>
                <div className="font-semibold">{mission.chora_forecast.p50_date}</div>
              </div>
              <div className="rounded border border-border bg-background p-2">
                <div className="text-[10px] text-muted-foreground">p80 Commitment</div>
                <div className="font-semibold text-cyan-600 dark:text-cyan-400">
                  {mission.chora_forecast.p80_date}
                </div>
              </div>
              <div className="rounded border border-border bg-background p-2">
                <div className="text-[10px] text-muted-foreground">p95 Tail Bound</div>
                <div className="font-semibold">{mission.chora_forecast.p95_date}</div>
              </div>
            </div>
          </div>

          {/* #036 Guided Daily Shutdown & /vault-review Ritual (§4.4) */}
          <div
            data-testid="daily-shutdown-ritual"
            data-plugin-id="execution.review_retrospective"
            className="space-y-2.5 rounded-lg border border-border bg-surface/20 p-3 text-xs"
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-1.5 font-semibold">
                <Sunset className="size-3.5 text-amber-500" />
                <span>Guided Daily Shutdown & /vault-review (#036)</span>
              </div>
              <Badge variant="outline" className="font-mono text-[10px]">
                {projected.activeEnclave} • {projected.enclaveProfile.defaultTlp}
              </Badge>
            </div>
            <p className="text-[11px] text-muted-foreground">
              Sweeps unfinished human blocks into tomorrow&apos;s candidate queue, summarizes closed{' '}
              <code>Praxis</code>/<code>Basanos</code> gates &amp; <code>Oikos</code> slice health (
              {oikosSlice.active_worktrees}/{oikosSlice.max_worktrees} worktrees), and distills an
              atomic decision log preserving custody tier.
            </p>
            <div className="flex gap-2">
              <Input
                value={distillText}
                onChange={(e) => setDistillText(e.target.value)}
                placeholder="/distill-session atomic takeaway (optional)…"
                aria-label="Distill session takeaway"
                className="h-8 flex-1 text-xs"
              />
              <Button
                size="sm"
                data-testid="run-shutdown-ritual-btn"
                onClick={() => {
                  onRunDailyShutdownRitual(mission.mission_id, distillText.trim() || undefined);
                  setDistillText('');
                }}
                className="h-8 gap-1 text-xs"
              >
                <Sparkles className="size-3.5" />
                <span>Run Shutdown</span>
              </Button>
            </div>
            {shutdownSummary && (
              <div
                role="status"
                data-testid="shutdown-ritual-summary"
                className="rounded border border-emerald-500/40 bg-emerald-500/10 p-2 font-mono text-[11px] text-emerald-700 dark:text-emerald-300"
              >
                {shutdownSummary}
              </div>
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
