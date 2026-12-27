import { useMemo, useState } from 'react';
import {
  CheckCircle2,
  Cpu,
  FileCheck2,
  Lock,
  Play,
  Radar,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle, Button, Input, Progress, cn } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';

export type BasanosSubstrate =
  | 'evm_protocol'
  | 'systems_native'
  | 'app_service'
  | 'infra_policy'
  | 'supply_chain'
  | 'hw_rtl';

export type SecurityTabId =
  | 'engagement'
  | 'cpg_triage'
  | 'blind_lanes'
  | 'dynamic_pocs'
  | 'reports_monitors';

interface SubstrateMeta {
  id: BasanosSubstrate;
  label: string;
  repo: string;
  commit: string;
  engagementId: string;
  lanes: string[];
}

export const BASANOS_SUBSTRATES: readonly SubstrateMeta[] = [
  {
    id: 'evm_protocol',
    label: 'EVM Protocol',
    repo: 'client/vault-v3-solidity',
    commit: '9b2d4e18',
    engagementId: 'ENG-2026-19',
    lanes: ['access_control', 'state_machine', 'economic'],
  },
  {
    id: 'systems_native',
    label: 'Systems Native (Rust/C)',
    repo: 'KrasForge/Basanos',
    commit: '4e71a9c2',
    engagementId: 'ENG-2026-21',
    lanes: ['access_control', 'memory_concurrency', 'state_machine'],
  },
  {
    id: 'app_service',
    label: 'App & API Service',
    repo: 'KrasForge/Modulo',
    commit: 'b1bb5412',
    engagementId: 'ENG-2026-22',
    lanes: ['access_control', 'state_machine', 'economic'],
  },
  {
    id: 'infra_policy',
    label: 'Infra & Policy (Oikos)',
    repo: 'KrasForge/Oikos',
    commit: '7f11c8a9',
    engagementId: 'ENG-2026-23',
    lanes: ['access_control', 'state_machine'],
  },
  {
    id: 'supply_chain',
    label: 'Supply Chain & SBOM',
    repo: 'KrasForge/Praxis',
    commit: '88c4e019',
    engagementId: 'ENG-2026-24',
    lanes: ['access_control', 'memory_concurrency'],
  },
  {
    id: 'hw_rtl',
    label: 'Hardware / RTL (SV)',
    repo: 'KrasForge/Morphe',
    commit: '3c90e2b1',
    engagementId: 'ENG-2026-25',
    lanes: ['state_machine', 'cdc_reset_glitch'],
  },
];

type PhaseStatus = 'closed' | 'active' | 'pending' | 'ruled_out' | 'waived';

interface PhaseStep {
  id: string;
  label: string;
  status: PhaseStatus;
  receipt?: string;
}

const INITIAL_PHASE_LEDGER: readonly PhaseStep[] = [
  { id: 'p0', label: 'Intake & Custody', status: 'closed', receipt: 'sha256:1a2b3c4d' },
  { id: 'p1', label: 'Skeleton & Build', status: 'closed', receipt: 'sha256:2b3c4d5e' },
  { id: 'p2', label: 'CPG Lowering', status: 'closed', receipt: 'sha256:3c4d5e6f' },
  { id: 'p3', label: 'Soufflé Triage', status: 'closed', receipt: 'sha256:4d5e6f70' },
  { id: 'p4', label: 'Blind Lanes', status: 'active' },
  { id: 'p5', label: 'Harness & Fuzz', status: 'pending' },
  { id: 'p6', label: '3-Gate PoC', status: 'pending' },
  { id: 'p7', label: 'Severity Judge', status: 'pending' },
  { id: 'p8', label: 'Report Draft', status: 'pending' },
  { id: 'p9', label: 'Fix Verification', status: 'pending' },
  { id: 'p10', label: 'Runtime Monitors', status: 'pending' },
];

interface SafetyAssumption {
  id: string;
  lane: string;
  statement: string;
  status: 'Pending Challenge' | 'Falsified in p5' | 'Discharged';
  evidenceRef: string;
}

const INITIAL_ASSUMPTIONS: readonly SafetyAssumption[] = [
  {
    id: 'SA-01',
    lane: 'access_control',
    statement: 'export_project enforces tenant_owns_project before bundling attachments',
    status: 'Falsified in p5',
    evidenceRef: 'harness/tenant_bypass_test.rs:L48',
  },
  {
    id: 'SA-02',
    lane: 'state_machine',
    statement: 'Withdraw epoch monotonically increases even across emergency pause cycles',
    status: 'Pending Challenge',
    evidenceRef: 'specs/vault_epoch.tla:L112',
  },
  {
    id: 'SA-03',
    lane: 'cdc_reset_glitch',
    statement: 'Async reset synchronizer holds DMA FIFO quiescent for >= 2 clock edges',
    status: 'Discharged',
    evidenceRef: 'symbiyosys/dma_cdc_cover.receipt',
  },
];

function initialTabFromView(currentView?: string): SecurityTabId {
  if (currentView === 'audit-core-scope' || currentView === 'audit-core-threats' || currentView === 'pipeline') {
    return 'cpg_triage';
  }
  if (currentView === 'findings' || currentView === 'audit-core-findings') return 'blind_lanes';
  if (currentView === 'audit-core-tests') return 'dynamic_pocs';
  if (currentView === 'audit-reports' || currentView === 'audit-core-report' || currentView === 'audit-core-remediation') {
    return 'reports_monitors';
  }
  return 'engagement';
}

const TABS: ReadonlyArray<{ id: SecurityTabId; label: string }> = [
  { id: 'engagement', label: 'Engagement & Scope' },
  { id: 'cpg_triage', label: 'CPG & Triage' },
  { id: 'blind_lanes', label: 'Blind Lanes & Assumptions' },
  { id: 'dynamic_pocs', label: 'Dynamic, Fuzzing & PoCs' },
  { id: 'reports_monitors', label: 'Reports, Fixes & Monitors' },
];

/**
 * 6-Substrate Security & Assurance Workbench (`PR #168`, §5.1).
 * Matches Modulo's calm `h-12` toolbar + `max-w-6xl` 2-column (`1fr` + `22rem`) grammar.
 */
export function SecurityAssuranceWorkbench({ currentView }: WorkspaceViewProps) {
  const [activeTab, setActiveTab] = useState<SecurityTabId>(() => initialTabFromView(currentView));
  const [substrate, setSubstrate] = useState<BasanosSubstrate>('systems_native');
  const [phases, setPhases] = useState<PhaseStep[]>([...INITIAL_PHASE_LEDGER]);
  const [phaseError, setPhaseError] = useState<string | null>(null);
  const [waiverPhaseId, setWaiverPhaseId] = useState<string | null>(null);
  const [waiverReason, setWaiverReason] = useState('');

  const [cpgQuery, setCpgQuery] = useState('guard_chain_inspect(export_project)');
  const [cpgResult, setCpgResult] = useState<string>(
    'call_path: api::export_project -> authn_middleware [OK] -> MISSING tenant_owns_project (392 bytes)',
  );

  const [assumptions, setAssumptions] = useState<SafetyAssumption[]>([...INITIAL_ASSUMPTIONS]);
  const [replayNotice, setReplayNotice] = useState<string | null>(null);
  const [severityDecisions, setSeverityDecisions] = useState<Record<string, string>>({
    'F-01': 'HIGH (Pending #045 Sign-Off)',
    'F-02': 'MEDIUM (Signed)',
  });

  const activeSubstrate = useMemo(
    () => BASANOS_SUBSTRATES.find((s) => s.id === substrate) ?? BASANOS_SUBSTRATES[0],
    [substrate],
  );

  const closedCount = phases.filter((p) => p.status === 'closed' || p.status === 'waived').length;

  const handleTriggerPhase = (targetIdx: number) => {
    setPhaseError(null);
    const prevIncomplete = phases
      .slice(0, targetIdx)
      .find((p) => p.status !== 'closed' && p.status !== 'waived' && p.status !== 'ruled_out');
    if (prevIncomplete) {
      setPhaseError(
        `Blocked out-of-order trigger for ${phases[targetIdx].id}: prerequisite ${prevIncomplete.id} (${prevIncomplete.label}) is still ${prevIncomplete.status} in phase-ledger.json.`,
      );
      return;
    }
    setPhases((prev) =>
      prev.map((p, idx) =>
        idx === targetIdx
          ? { ...p, status: 'closed', receipt: `sha256:${p.id}e91a04c` }
          : idx === targetIdx + 1 && p.status === 'pending'
            ? { ...p, status: 'active' }
            : p,
      ),
    );
  };

  const handleSignWaiver = () => {
    if (!waiverPhaseId || !waiverReason.trim()) return;
    setPhases((prev) =>
      prev.map((p) =>
        p.id === waiverPhaseId
          ? { ...p, status: 'waived', receipt: `ed25519:#045:${waiverReason.trim().slice(0, 16)}` }
          : p,
      ),
    );
    setWaiverPhaseId(null);
    setWaiverReason('');
    setPhaseError(null);
  };

  return (
    <div
      data-testid="security-assurance-workbench"
      data-substrate={substrate}
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      {/* Calm h-12 Toolbar */}
      <header className="flex h-12 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
        <div
          role="tablist"
          aria-label="Security & Assurance tabs"
          className="inline-flex items-center overflow-x-auto rounded-lg border border-border/80 bg-surface/60 p-0.5"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              data-testid={`sec-tab-${tab.id}`}
              onClick={() => setActiveTab(tab.id)}
              className={cn(
                'h-7 shrink-0 rounded-md px-2.5 text-xs font-medium transition-colors',
                activeTab === tab.id
                  ? 'bg-background text-foreground shadow-xs'
                  : 'text-muted-foreground hover:text-foreground',
              )}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full border border-destructive/40 bg-destructive/10 px-2.5 py-0.5 font-mono text-xxs text-destructive">
            <Lock className="size-3" />
            <span>engagement_airgap · TLP:RED</span>
          </span>
        </div>
      </header>

      {/* Main 2-Column Content */}
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <main className="flex min-w-0 flex-col gap-5">
            {/* Substrate Selector Strip (All 6 Basanos Substrates) */}
            <section aria-label="Basanos substrate selector" className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xl font-semibold tracking-tight text-foreground">
                  Security &amp; Assurance — {activeSubstrate.label}
                </h2>
                <span className="font-mono text-xs text-muted-foreground">
                  {activeSubstrate.engagementId} · {activeSubstrate.commit}
                </span>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {BASANOS_SUBSTRATES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    data-testid={`substrate-btn-${s.id}`}
                    onClick={() => setSubstrate(s.id)}
                    className={cn(
                      'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors',
                      substrate === s.id
                        ? 'border-primary bg-primary/10 text-foreground'
                        : 'border-border bg-surface/40 text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {s.id === 'hw_rtl' ? (
                      <Cpu className="size-3 text-primary" />
                    ) : (
                      <Shield className="size-3 text-primary" />
                    )}
                    <span>{s.label}</span>
                  </button>
                ))}
              </div>
            </section>

            {phaseError && (
              <Alert variant="destructive" data-testid="phase-order-blocked-alert">
                <AlertTitle className="text-xs">Phase-ledger guard refused trigger</AlertTitle>
                <AlertDescription className="text-xs">{phaseError}</AlertDescription>
              </Alert>
            )}

            {/* TAB 1: Engagement & Scope (p0–p10 phase-ledger.json Stepper) */}
            {activeTab === 'engagement' && (
              <section
                data-testid="sec-panel-engagement"
                className="space-y-3 rounded-xl border border-border bg-surface/50 p-4"
              >
                <div className="flex items-center justify-between">
                  <div>
                    <h3 className="text-sm font-semibold text-foreground">
                      p0–p10 Phase Ledger ({closedCount}/11 closed)
                    </h3>
                    <p className="text-xs text-muted-foreground">
                      Target: <span className="font-mono">{activeSubstrate.repo}</span> @{' '}
                      <span className="font-mono">{activeSubstrate.commit}</span>
                    </p>
                  </div>
                  <Progress value={Math.round((closedCount / 11) * 100)} className="h-2 w-32" />
                </div>

                <div className="grid gap-2 sm:grid-cols-2">
                  {phases.map((phase, idx) => (
                    <div
                      key={phase.id}
                      data-testid={`phase-step-${phase.id}`}
                      data-phase-status={phase.status}
                      className={cn(
                        'flex items-center justify-between gap-2 rounded-lg border p-2.5 text-xs',
                        phase.status === 'active'
                          ? 'border-primary/50 bg-primary/8'
                          : phase.status === 'closed' || phase.status === 'waived'
                            ? 'border-border bg-background/80'
                            : 'border-border/70 bg-surface/40',
                      )}
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-foreground">
                          <span className="font-mono uppercase text-primary">{phase.id}</span>
                          <span className="truncate">{phase.label}</span>
                        </div>
                        <div className="mt-0.5 truncate font-mono text-xxs text-muted-foreground">
                          {phase.receipt ?? phase.status}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {phase.status !== 'closed' && phase.status !== 'waived' && (
                          <>
                            <Button
                              size="sm"
                              variant="outline"
                              data-testid={`trigger-phase-${phase.id}`}
                              onClick={() => handleTriggerPhase(idx)}
                              className="h-6 px-2 text-xxs"
                            >
                              Close
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              data-testid={`waive-phase-${phase.id}`}
                              onClick={() => setWaiverPhaseId(phase.id)}
                              className="h-6 px-1.5 text-xxs text-muted-foreground"
                            >
                              Waive
                            </Button>
                          </>
                        )}
                        {(phase.status === 'closed' || phase.status === 'waived') && (
                          <CheckCircle2 className="size-4 text-success" />
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 2: CPG & Triage (p1–p3) */}
            {activeTab === 'cpg_triage' && (
              <section
                data-testid="sec-panel-cpg_triage"
                className="space-y-4 rounded-xl border border-border bg-surface/50 p-4 text-xs"
              >
                <div className="flex items-center gap-2">
                  <Search className="size-4 text-primary" />
                  <h3 className="text-sm font-semibold text-foreground">
                    Sub-2 KiB CPG Query &amp; Soufflé Triage (p1–p3)
                  </h3>
                </div>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    setCpgResult(
                      `[OK 418B] ${cpgQuery} -> 3 call-reachable edges, 1 missing sibling guard in ${activeSubstrate.repo}`,
                    );
                  }}
                  className="flex gap-2"
                >
                  <Input
                    value={cpgQuery}
                    onChange={(e) => setCpgQuery(e.target.value)}
                    className="h-8 flex-1 bg-background font-mono text-xs"
                  />
                  <Button type="submit" size="sm" className="h-8 text-xs">
                    Query CPG
                  </Button>
                </form>
                <div className="flex flex-wrap gap-1.5">
                  {['cpg_slice(withdraw)', 'guard_chain_inspect(export_project)', 'semantic_variant_sweep(unchecked_cast)'].map(
                    (preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => setCpgQuery(preset)}
                        className="rounded-md bg-surface-2 px-2 py-0.5 font-mono text-xxs text-muted-foreground hover:text-foreground"
                      >
                        {preset}
                      </button>
                    ),
                  )}
                </div>
                <pre className="rounded-lg border border-border bg-background p-3 font-mono text-xs text-foreground">
                  {cpgResult}
                </pre>

                <div className="space-y-2 border-t border-border/70 pt-3">
                  <div className="text-xxs font-semibold uppercase tracking-wider text-muted-foreground">
                    skeleton.json Entrypoints &amp; Noesis d005 Call-Reachable CVEs
                  </div>
                  <div className="divide-y divide-border/70 rounded-lg border border-border bg-background">
                    {[
                      { fn: 'export_project(ctx, id)', cluster: 'souffle:missing_sibling_guard', cve: 'd005:CVE-2026-4410 (Reachable)' },
                      { fn: 'settle_epoch(proof, root)', cluster: 'souffle:reentrant_state_write', cve: 'Noesis clean' },
                      { fn: 'dma_ring_commit(desc)', cluster: 'souffle:cdc_unsync_crossing', cve: 'Noesis clean' },
                    ].map((row) => (
                      <div key={row.fn} className="flex items-center justify-between gap-2 px-3 py-2">
                        <span className="font-mono font-medium text-foreground">{row.fn}</span>
                        <div className="flex items-center gap-1.5">
                          <span className="rounded bg-warning/15 px-1.5 py-0.5 font-mono text-xxs text-warning">
                            {row.cluster}
                          </span>
                          <span className="rounded bg-surface-2 px-1.5 py-0.5 text-xxs text-muted-foreground">
                            {row.cve}
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              </section>
            )}

            {/* TAB 3: Blind Lanes & Safety Assumptions (p4) */}
            {activeTab === 'blind_lanes' && (
              <section
                data-testid="sec-panel-blind_lanes"
                className="space-y-4 rounded-xl border border-border bg-surface/50 p-4 text-xs"
              >
                <div>
                  <h3 className="text-sm font-semibold text-foreground">
                    p4 Blind Specialist Convergence &amp; safety-assumptions.json
                  </h3>
                  <p className="mt-0.5 text-muted-foreground">
                    Active lanes for {activeSubstrate.label}: {activeSubstrate.lanes.join(', ')}
                  </p>
                </div>

                <div className="space-y-2">
                  {assumptions.map((a) => (
                    <div
                      key={a.id}
                      data-testid={`assumption-row-${a.id}`}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-background p-3"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-semibold text-primary">{a.id}</span>
                          <span className="rounded bg-surface-2 px-1.5 py-px font-mono text-xxs text-muted-foreground">
                            {a.lane}
                          </span>
                        </div>
                        <div className="mt-1 font-medium text-foreground">{a.statement}</div>
                        <div className="mt-0.5 font-mono text-xxs text-muted-foreground">
                          {a.evidenceRef}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          setAssumptions((prev) =>
                            prev.map((x) =>
                              x.id === a.id
                                ? {
                                    ...x,
                                    status:
                                      x.status === 'Pending Challenge'
                                        ? 'Falsified in p5'
                                        : x.status === 'Falsified in p5'
                                          ? 'Discharged'
                                          : 'Pending Challenge',
                                  }
                                : x,
                            ),
                          )
                        }
                        className={cn(
                          'rounded-full px-2.5 py-0.5 text-xxs font-medium',
                          a.status === 'Falsified in p5'
                            ? 'bg-destructive/15 text-destructive'
                            : a.status === 'Discharged'
                              ? 'bg-success/15 text-success'
                              : 'bg-warning/15 text-warning',
                        )}
                      >
                        {a.status}
                      </button>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 4: Dynamic, Fuzzing & PoCs (p5–p6) */}
            {activeTab === 'dynamic_pocs' && (
              <section
                data-testid="sec-panel-dynamic_pocs"
                className="space-y-4 rounded-xl border border-border bg-surface/50 p-4 text-xs"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">
                    Handler Coverage, Mutation Kill-Rate &amp; 3-Gate PoCs (p5–p6)
                  </h3>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setReplayNotice(
                        `Launched deterministic Laplace / Foundry replay for ${activeSubstrate.engagementId} (epochs_diverged=0).`,
                      )
                    }
                    className="h-7 gap-1 text-xxs"
                  >
                    <Play className="size-3" />
                    <span>Launch Laplace / Foundry Replay</span>
                  </Button>
                </div>

                {replayNotice && (
                  <div className="rounded-lg border border-primary/40 bg-primary/5 px-3 py-2 text-xs text-foreground">
                    {replayNotice}
                  </div>
                )}

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5 rounded-lg border border-border bg-background p-3">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Handler Coverage</span>
                      <span className="font-mono font-semibold text-warning">74% (LOW_COVERAGE_HANDLER)</span>
                    </div>
                    <Progress value={74} className="h-1.5" />
                    <div className="text-xxs text-muted-foreground">
                      Warn: `emergency_drain()` below 80% branch threshold
                    </div>
                  </div>
                  <div className="space-y-1.5 rounded-lg border border-border bg-background p-3">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Diff-Mutation Kill Rate</span>
                      <span className="font-mono font-semibold text-success">95.2% (PASS)</span>
                    </div>
                    <Progress value={95} className="h-1.5" />
                    <div className="text-xxs text-muted-foreground">
                      40 / 42 mutants killed across p5 harnesses
                    </div>
                  </div>
                </div>

                <div className="divide-y divide-border/70 rounded-lg border border-border bg-background">
                  {[
                    { id: 'POC-01', title: 'Cross-tenant attachment bundle leak', gate: 'reproduced (Gate 3/3)', tone: 'text-destructive' },
                    { id: 'POC-02', title: 'Epoch fee rounding drift > 1 wei', gate: 'Chora model_result (p95 bound)', tone: 'text-warning' },
                    { id: 'POC-03', title: 'Zero-value self-transfer event spam', gate: 'refuted ("harmless")', tone: 'text-muted-foreground' },
                  ].map((poc) => (
                    <div key={poc.id} className="flex items-center justify-between px-3 py-2.5">
                      <div>
                        <span className="font-mono font-semibold text-foreground">{poc.id}</span>{' '}
                        <span className="text-foreground">{poc.title}</span>
                      </div>
                      <span className={cn('font-mono text-xxs font-medium', poc.tone)}>
                        {poc.gate}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 5: Reports, Fixes & Runtime Monitors (p7–p10) */}
            {activeTab === 'reports_monitors' && (
              <section
                data-testid="sec-panel-reports_monitors"
                className="space-y-4 rounded-xl border border-border bg-surface/50 p-4 text-xs"
              >
                <h3 className="text-sm font-semibold text-foreground">
                  Severity Decisions (#045), p9 Root-Cause Check &amp; p10 Monitor Scorecard
                </h3>
                <div className="space-y-2">
                  {Object.entries(severityDecisions).map(([id, label]) => (
                    <div
                      key={id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border bg-background p-3"
                    >
                      <div>
                        <span className="font-mono font-semibold text-foreground">{id}</span>{' '}
                        <span className="text-muted-foreground">· {label}</span>
                      </div>
                      {!label.includes('Signed') && (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            setSeverityDecisions((p) => ({ ...p, [id]: 'HIGH (Signed #045 Ed25519)' }))
                          }
                          className="h-7 text-xxs"
                        >
                          Sign #045
                        </Button>
                      )}
                    </div>
                  ))}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-border bg-background p-3">
                    <div className="flex items-center gap-1.5 font-medium text-foreground">
                      <FileCheck2 className="size-3.5 text-success" />
                      <span>p9 Root-Cause vs. Compensating Fix</span>
                    </div>
                    <p className="mt-1 text-muted-foreground">
                      Verified root-cause tenant predicate added at `export.rs:L45` (not a superficial caller guard).
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-background p-3">
                    <div className="flex items-center gap-1.5 font-medium text-foreground">
                      <Radar className="size-3.5 text-success" />
                      <span>p10 Tetragon / OTLP / SVA Dry-Run</span>
                    </div>
                    <p className="mt-1 font-mono text-success">
                      tp == 100% (14/14) · fp == 0 (0/12,400 benign traces)
                    </p>
                  </div>
                </div>
              </section>
            )}
          </main>

          {/* Right Inspector Rail (22rem) */}
          <aside className="flex min-w-0 flex-col gap-4">
            <div className="space-y-3 rounded-xl border border-border bg-surface/50 p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <ShieldCheck className="size-4 text-primary" />
                <span>Assurance Posture</span>
              </div>
              <dl className="space-y-1.5">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Substrate</dt>
                  <dd className="font-mono font-medium">{activeSubstrate.id}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Phase Progress</dt>
                  <dd className="tabular-nums font-medium">{closedCount} / 11</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Open Assumptions</dt>
                  <dd className="tabular-nums font-medium text-warning">
                    {assumptions.filter((a) => a.status !== 'Discharged').length}
                  </dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Enclave Custody</dt>
                  <dd className="font-mono text-destructive">engagement_airgap</dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 rounded-xl border border-border bg-surface/50 p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Terminal className="size-3.5 text-primary" />
                <span>Audit Invariants</span>
              </div>
              <ul className="space-y-1.5 text-muted-foreground">
                <li>• Out-of-order phase triggers are blocked unless prior phases close or hold a signed #045 waiver.</li>
                <li>• Every p4 assumption must be challenged in p5 or discharged before p7 report sign-off.</li>
                <li>• p10 runtime monitors require tp = 100% and fp = 0 on replay corpus.</li>
              </ul>
            </div>
          </aside>
        </div>
      </div>

      {/* Signed #045 Phase Waiver Modal */}
      {waiverPhaseId && (
        <div
          role="dialog"
          aria-modal="true"
          data-testid="phase-waiver-modal"
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
        >
          <div className="w-full max-w-md space-y-3 rounded-xl border border-border bg-background p-5 text-xs shadow-xl">
            <div className="flex items-center gap-2 text-sm font-semibold">
              <ShieldAlert className="size-4 text-warning" />
              <span>Sign #045 Phase Waiver ({waiverPhaseId})</span>
            </div>
            <Input
              autoFocus
              value={waiverReason}
              onChange={(e) => setWaiverReason(e.target.value)}
              placeholder="Justification recorded in Merkle ledger…"
              className="h-8 text-xs"
            />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="outline" onClick={() => setWaiverPhaseId(null)}>
                Cancel
              </Button>
              <Button size="sm" onClick={handleSignWaiver}>
                Sign Waiver
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
