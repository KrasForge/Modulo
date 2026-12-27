import { useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Archive,
  CheckCircle2,
  Cpu,
  GitBranch,
  HardDrive,
  Play,
  RefreshCw,
  ShieldCheck,
  Terminal,
} from 'lucide-react';
import { Button, Progress, cn } from '@/ui';
import type { WorkspaceViewProps } from '../plugins/types';

type SoftwareTabId = 'repos_waves' | 'worktrees_cells' | 'verification_bench' | 'oikos_fleet';

function initialTabFromView(currentView?: string): SoftwareTabId {
  if (currentView === 'homelab-operations') return 'worktrees_cells';
  if (currentView === 'hobby-low-level') return 'verification_bench';
  if (currentView === 'hobby-security-research') return 'oikos_fleet';
  return 'repos_waves';
}

const TABS: ReadonlyArray<{ id: SoftwareTabId; label: string }> = [
  { id: 'repos_waves', label: 'Repos & Stacked Waves' },
  { id: 'worktrees_cells', label: 'Worktrees & Agent Cells' },
  { id: 'verification_bench', label: 'Verification & Benchmarks' },
  { id: 'oikos_fleet', label: 'Oikos Host & Fleet' },
];

const REPOS = [
  { id: 'KrasForge/Modulo', forge: 'GitHub', branch: 'main', dirty: false },
  { id: 'KrasForge/Basanos', forge: 'Forgejo', branch: 'feat/cpg-v2', dirty: true },
  { id: 'KrasForge/Praxis', forge: 'Forgejo', branch: 'stack/chg-0412/02', dirty: false },
  { id: 'KrasForge/Oikos', forge: 'Forgejo', branch: 'main', dirty: false },
];

const STACKED_PRS = [
  { layer: '01', branch: 'stack/chg-0412/01-rls-migration', title: 'PG RLS & opaque envelope SQL', ci: 'PASS', review: 'Approved' },
  { layer: '02', branch: 'stack/chg-0412/02-api-controller', title: 'WorkMissionsController + SAB-UI-02-SERVER', ci: 'PASS', review: 'Approved' },
  { layer: '03', branch: 'stack/chg-0412/03-quick-add-dag', title: 'Shortcut parity, Quick-Add & SVG DAG', ci: 'RUNNING', review: 'In Review' },
  { layer: '04', branch: 'stack/chg-0412/04-focus-workbenches', title: 'Split Focus Studio & 4 Workbenches', ci: 'QUEUED', review: 'Draft' },
];

/**
 * 4-Tab Software & Homelab Workbench (`PR #168`, §5.2).
 * Replaces legacy HobbyKitView templates with Modulo's calm PR #163 master-detail grammar.
 */
export function SoftwareHomelabWorkbench({ currentView }: WorkspaceViewProps) {
  const [activeTab, setActiveTab] = useState<SoftwareTabId>(() => initialTabFromView(currentView));
  const [selectedRepo, setSelectedRepo] = useState(REPOS[0].id);
  const [actionToast, setActionToast] = useState<string | null>(null);
  const [backupReceipts, setBackupReceipts] = useState([
    { id: 'drill-2026-12-26', result: 'PASS (Restore verified in 42s)', sha: 'sha256:9b2d4e18c3a4' },
    { id: 'drill-2026-12-19', result: 'PASS (Restore verified in 39s)', sha: 'sha256:4e71a9c280b3' },
  ]);

  return (
    <div
      data-testid="software-homelab-workbench"
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-background"
    >
      <header className="flex h-12 shrink-0 items-center justify-between gap-2 border-b border-border bg-surface/40 px-4">
        <div
          role="tablist"
          aria-label="Software & Homelab tabs"
          className="inline-flex items-center overflow-x-auto rounded-lg border border-border/80 bg-surface/60 p-0.5"
        >
          {TABS.map((tab) => (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={activeTab === tab.id}
              data-testid={`sw-tab-${tab.id}`}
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

        <span className="hidden font-mono text-xs text-muted-foreground sm:inline">
          praxis-cells.slice · 2/4 leases · PrefixGuard 94%
        </span>
      </header>

      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto grid w-full max-w-6xl gap-6 p-4 lg:p-6 xl:grid-cols-[minmax(0,1fr)_22rem]">
          <main className="flex min-w-0 flex-col gap-5">
            {actionToast && (
              <div
                role="status"
                className="rounded-xl border border-primary/40 bg-primary/5 px-4 py-2.5 text-xs text-foreground"
              >
                {actionToast}
              </div>
            )}

            {/* TAB 1: Repos & Stacked Waves (#067) */}
            {activeTab === 'repos_waves' && (
              <section data-testid="sw-panel-repos_waves" className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap gap-1.5">
                    {REPOS.map((repo) => (
                      <button
                        key={repo.id}
                        type="button"
                        onClick={() => setSelectedRepo(repo.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium',
                          selectedRepo === repo.id
                            ? 'border-primary bg-primary/10 text-foreground'
                            : 'border-border bg-surface/40 text-muted-foreground hover:text-foreground',
                        )}
                      >
                        <GitBranch className="size-3 text-primary" />
                        <span>{repo.id}</span>
                        <span className="text-xxs opacity-70">({repo.forge})</span>
                      </button>
                    ))}
                  </div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() =>
                      setActionToast(`Opened new Change Capsule (/plan-change) on ${selectedRepo}.`)
                    }
                    className="h-7 gap-1 text-xs"
                  >
                    <Play className="size-3" />
                    <span>New Change Capsule</span>
                  </Button>
                </div>

                <div className="divide-y divide-border/70 overflow-hidden rounded-xl border border-border bg-surface/50 text-xs">
                  {STACKED_PRS.map((pr) => (
                    <div key={pr.layer} className="flex items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="rounded bg-surface-2 px-1.5 py-0.5 font-mono text-xxs text-primary">
                            L{pr.layer}
                          </span>
                          <span className="truncate font-medium text-foreground">{pr.title}</span>
                        </div>
                        <div className="mt-0.5 font-mono text-xxs text-muted-foreground">
                          {pr.branch}
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xxs font-medium',
                            pr.ci === 'PASS'
                              ? 'bg-success/15 text-success'
                              : pr.ci === 'RUNNING'
                                ? 'bg-primary/15 text-primary'
                                : 'bg-surface-2 text-muted-foreground',
                          )}
                        >
                          CI: {pr.ci}
                        </span>
                        <span className="rounded-full bg-surface-2 px-2 py-0.5 text-xxs text-muted-foreground">
                          {pr.review}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 2: Worktrees & Agent Cells (#055, #056) */}
            {activeTab === 'worktrees_cells' && (
              <section data-testid="sw-panel-worktrees_cells" className="space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">
                    praxis-cells.slice Lease Grid (2 / 4 Active)
                  </h3>
                  <div className="flex gap-1.5">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() =>
                        setActionToast('Exported crash-recovery git bundle to .praxis/bundles/cell-T1.bundle.')
                      }
                      className="h-7 gap-1 text-xxs"
                    >
                      <Archive className="size-3" />
                      <span>Bundle Recovery</span>
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => setActionToast('Pruned 0 orphaned Bubblewrap worktrees.')}
                      className="h-7 gap-1 text-xxs"
                    >
                      <RefreshCw className="size-3" />
                      <span>Prune Orphans</span>
                    </Button>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  {[
                    { slot: 'Cell T1', status: 'ACTIVE', branch: 'feat/cpg-v2', mem: '1.1 GiB', lsp: 'rust-analyzer', hit: 96 },
                    { slot: 'Cell T2', status: 'ACTIVE', branch: 'stack/chg-0412/03', mem: '0.9 GiB', lsp: 'tsserver', hit: 92 },
                    { slot: 'Cell T3', status: 'IDLE', branch: '—', mem: '0.0 GiB', lsp: '—', hit: 0 },
                    { slot: 'Cell T4', status: 'IDLE', branch: '—', mem: '0.0 GiB', lsp: '—', hit: 0 },
                  ].map((cell) => (
                    <div
                      key={cell.slot}
                      className="space-y-2 rounded-xl border border-border bg-surface/50 p-3.5"
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-semibold text-foreground">{cell.slot}</span>
                        <span
                          className={cn(
                            'rounded-full px-2 py-0.5 text-xxs font-medium',
                            cell.status === 'ACTIVE'
                              ? 'bg-primary/15 text-primary'
                              : 'bg-surface-2 text-muted-foreground',
                          )}
                        >
                          {cell.status}
                        </span>
                      </div>
                      <div className="font-mono text-xxs text-muted-foreground">
                        {cell.branch} · {cell.lsp} · {cell.mem}
                      </div>
                      {cell.status === 'ACTIVE' && (
                        <div className="space-y-1">
                          <div className="flex justify-between text-xxs">
                            <span className="text-muted-foreground">PrefixGuard Cache Hit</span>
                            <span className="font-mono text-success">{cell.hit}%</span>
                          </div>
                          <Progress value={cell.hit} className="h-1.5" />
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </section>
            )}

            {/* TAB 3: Verification & Benchmarks (#105) */}
            {activeTab === 'verification_bench' && (
              <section data-testid="sw-panel-verification_bench" className="space-y-4 text-xs">
                <h3 className="text-sm font-semibold text-foreground">
                  6-Stage Anti-Slop Funnel &amp; Benchmark Regression Tracker
                </h3>
                <div className="grid gap-2 sm:grid-cols-3">
                  {[
                    { stage: '1. Format & Lint', val: '0 warnings', ok: true },
                    { stage: '2. Typecheck & Build', val: 'PASS', ok: true },
                    { stage: '3. Unit & Property', val: '184 / 184', ok: true },
                    { stage: '4. Diff Mutants', val: '94.8% killed', ok: true },
                    { stage: '5. Diff Oracle Probe', val: '0 mismatches', ok: true },
                    { stage: '6. Criterion / Hyperfine', val: '+6.2% regression!', ok: false },
                  ].map((s) => (
                    <div
                      key={s.stage}
                      className={cn(
                        'rounded-xl border p-3',
                        s.ok
                          ? 'border-border bg-surface/50'
                          : 'border-warning/60 bg-warning/10',
                      )}
                    >
                      <div className="text-xxs text-muted-foreground">{s.stage}</div>
                      <div
                        className={cn(
                          'mt-1 flex items-center gap-1.5 font-mono text-xs font-semibold',
                          s.ok ? 'text-success' : 'text-warning',
                        )}
                      >
                        {s.ok ? (
                          <CheckCircle2 className="size-3.5" />
                        ) : (
                          <AlertTriangle className="size-3.5" />
                        )}
                        <span>{s.val}</span>
                      </div>
                    </div>
                  ))}
                </div>

                <div className="rounded-xl border border-border bg-surface/50 p-4">
                  <div className="mb-2 font-semibold text-foreground">
                    Surviving Diff-Mutants (2)
                  </div>
                  <div className="space-y-1.5 font-mono text-xxs text-muted-foreground">
                    <div className="rounded bg-background p-2">
                      crates/basanos-cpg/src/lowering.rs:L92 — mutated `&gt;=` to `&gt;` in shard size bound
                    </div>
                    <div className="rounded bg-background p-2">
                      frontend/src/features/workspace/workMissions/workMissionsModel.ts:L422 — timeout fallback branch
                    </div>
                  </div>
                </div>
              </section>
            )}

            {/* TAB 4: Oikos Host & Fleet (#065, #066) */}
            {activeTab === 'oikos_fleet' && (
              <section data-testid="sw-panel-oikos_fleet" className="space-y-4 text-xs">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-foreground">
                    Oikos 4-Slice cgroup v2 &amp; Clean-Room Backup Drills
                  </h3>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      const next = {
                        id: `drill-${new Date().toISOString().slice(0, 10)}`,
                        result: 'PASS (Clean-room restore verified in 38s)',
                        sha: `sha256:${Math.random().toString(16).slice(2, 14)}`,
                      };
                      setBackupReceipts((prev) => [next, ...prev]);
                      setActionToast(`Completed /backup-drill receipt: ${next.sha}`);
                    }}
                    className="h-7 gap-1 text-xxs"
                  >
                    <HardDrive className="size-3" />
                    <span>Run /backup-drill</span>
                  </Button>
                </div>

                <div className="space-y-2.5 rounded-xl border border-border bg-surface/50 p-4">
                  {[
                    { name: 'oikos-core.slice', used: 1.2, cap: 2.0, psi: '0.1%' },
                    { name: 'modulo-plane.slice', used: 1.9, cap: 3.5, psi: '0.3%' },
                    { name: 'praxis-cells.slice', used: 2.8, cap: 5.0, psi: '0.8%' },
                    { name: 'oikos-solvers.slice', used: 0.4, cap: 4.0, psi: '0.0%' },
                  ].map((slice) => {
                    const pct = Math.round((slice.used / slice.cap) * 100);
                    return (
                      <div key={slice.name} className="space-y-1">
                        <div className="flex justify-between font-mono text-xxs">
                          <span className="font-medium text-foreground">{slice.name}</span>
                          <span className="text-muted-foreground">
                            {slice.used.toFixed(1)} / {slice.cap.toFixed(1)} GiB · PSI {slice.psi}
                          </span>
                        </div>
                        <Progress value={pct} className="h-1.5" />
                      </div>
                    );
                  })}
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-xl border border-border bg-surface/50 p-3.5">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      <Cpu className="size-3.5 text-primary" />
                      <span>/run/oikos/locks/heavy_solver.flock</span>
                    </div>
                    <p className="mt-1 font-mono text-xxs text-success">
                      IDLE · Last holder: logos-lean4 (14 ms wait)
                    </p>
                  </div>
                  <div className="rounded-xl border border-border bg-surface/50 p-3.5">
                    <div className="flex items-center gap-1.5 font-semibold text-foreground">
                      <ShieldCheck className="size-3.5 text-success" />
                      <span>Tetragon Runtime Policies</span>
                    </div>
                    <p className="mt-1 font-mono text-xxs text-muted-foreground">
                      0 denied syscalls · 100% Bubblewrap containment
                    </p>
                  </div>
                </div>

                <div className="divide-y divide-border/70 rounded-xl border border-border bg-surface/50">
                  {backupReceipts.map((r) => (
                    <div key={r.id} className="flex items-center justify-between px-4 py-2.5">
                      <div>
                        <span className="font-mono font-medium text-foreground">{r.id}</span>
                        <span className="ml-2 text-muted-foreground">{r.result}</span>
                      </div>
                      <span className="font-mono text-xxs text-muted-foreground">{r.sha}</span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </main>

          {/* Right Inspector Rail */}
          <aside className="flex min-w-0 flex-col gap-4">
            <div className="space-y-3 rounded-xl border border-border bg-surface/50 p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Activity className="size-4 text-primary" />
                <span>Host Snapshot</span>
              </div>
              <dl className="space-y-1.5">
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Selected Repo</dt>
                  <dd className="font-mono font-medium">{selectedRepo}</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Active Leases</dt>
                  <dd className="tabular-nums font-medium">2 / 4 cells</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Memory Footprint</dt>
                  <dd className="tabular-nums font-medium">6.3 / 16.0 GiB</dd>
                </div>
                <div className="flex justify-between">
                  <dt className="text-muted-foreground">Backup Drills</dt>
                  <dd className="text-success font-medium">{backupReceipts.length} verified</dd>
                </div>
              </dl>
            </div>

            <div className="space-y-2 rounded-xl border border-border bg-surface/50 p-4 text-xs">
              <div className="flex items-center gap-1.5 font-semibold text-foreground">
                <Terminal className="size-3.5 text-primary" />
                <span>Engineering Guardrails</span>
              </div>
              <ul className="space-y-1.5 text-muted-foreground">
                <li>• Heavy solvers serialize on `/run/oikos/locks/heavy_solver.flock`.</li>
                <li>• Any Criterion / hyperfine regression &gt; 5% triggers a warning before merge.</li>
              </ul>
            </div>
          </aside>
        </div>
      </div>
    </div>
  );
}
