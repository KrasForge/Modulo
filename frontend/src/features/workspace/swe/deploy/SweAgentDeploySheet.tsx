import { useRef, useEffect, useState } from 'react';
import { AlertTriangle, Check, ChevronDown, ChevronRight, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import {
  Alert,
  AlertDescription,
  Badge,
  Button,
  Checkbox,
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Label,
  RadioGroup,
  RadioGroupItem,
} from '@/ui';
import type { SweDeployError, DeployPool, PreflightDeployPlan, WaveHandoffMode } from './sweDeployApi';

const POOL_OPTIONS: { id: DeployPool; label: string; cloud: boolean }[] = [
  { id: 'auto', label: 'Auto (highest available cloud pool)', cloud: true },
  { id: 'claude', label: 'Claude pool', cloud: true },
  { id: 'codex', label: 'Codex pool', cloud: true },
  { id: 'gemini', label: 'Gemini pool', cloud: true },
  { id: 'local_llama', label: 'Local Llama (airgap-safe)', cloud: false },
];

export function SweAgentDeploySheet({
  open,
  onOpenChange,
  preflight,
  preflighting,
  launching,
  error,
  onRefreshPreflight,
  onLaunch,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  preflight: PreflightDeployPlan | null;
  preflighting: boolean;
  launching: boolean;
  error: SweDeployError | null;
  onRefreshPreflight: () => void;
  onLaunch: (opts: {
    pool: DeployPool;
    waveHandoffMode: WaveHandoffMode;
    approvalNote: string;
    packageIds?: string[];
    maxTurns: number;
    runBasanosReaudit: boolean;
  }) => Promise<void>;
}) {
  const [pool, setPool] = useState<DeployPool>('auto');
  const [handoff, setHandoff] = useState<WaveHandoffMode>('auto_on_green');
  const [note, setNote] = useState('');
  const [maxTurns, setMaxTurns] = useState(12);
  const [runBasanosReaudit, setRunBasanosReaudit] = useState(true);
  const [excludedIds, setExcludedIds] = useState<Set<string>>(() => new Set());
  const [detailsOpen, setDetailsOpen] = useState(false);

  const cloudLocked = preflight?.cloud_pools_locked ?? false;
  const isDrift = error?.code === 'ArtifactDrift';

  const allCellIds = preflight ? preflight.waves.flatMap((w) => w.cells.map((c) => c.package_id)) : [];
  const selectedIds = allCellIds.filter((id) => !excludedIds.has(id));

  useEffect(() => {
    if (!preflight) return;
    setExcludedIds(new Set());
    if (preflight.cloud_pools_locked) {
      setPool('local_llama');
    } else {
      setPool((chosen) => (chosen === 'local_llama' ? preflight.recommended_pool : chosen));
    }
  }, [preflight]);

  useEffect(() => {
    if (isDrift) setDetailsOpen(true);
  }, [isDrift]);

  const togglePackage = (packageId: string) => {
    setExcludedIds((prev) => {
      const next = new Set(prev);
      if (next.has(packageId)) next.delete(packageId);
      else next.add(packageId);
      return next;
    });
  };

  const triggerLaunch = () => {
    if (!preflight || selectedIds.length === 0) return;
    const isSubset = selectedIds.length < allCellIds.length;
    void onLaunch({
      pool: cloudLocked ? 'local_llama' : pool,
      waveHandoffMode: handoff,
      approvalNote: note,
      packageIds: isSubset ? selectedIds : undefined,
      maxTurns: Math.max(1, Math.min(50, maxTurns || 12)),
      runBasanosReaudit,
    });
  };
  const launchRef = useRef(triggerLaunch);
  launchRef.current = triggerLaunch; // the shortcut launches what is selected now

  // Keyboard shortcuts inside open sheet: r = re-compile preflight, s = sign & deploy
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.key === 'r' && !preflighting) {
        event.preventDefault();
        onRefreshPreflight();
      } else if (event.key === 's' && preflight && selectedIds.length > 0 && !launching && !isDrift) {
        event.preventDefault();
        launchRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, preflight, preflighting, launching, isDrift, selectedIds.length, onRefreshPreflight]);

  const effectivePool: DeployPool = cloudLocked ? 'local_llama' : pool;
  const canLaunch = Boolean(preflight && selectedIds.length > 0 && !preflighting && !launching && !isDrift);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90vh] max-w-[34rem] overflow-y-auto p-5">
        <DialogHeader className="space-y-1">
          <div className="flex items-center justify-between gap-2 pr-6">
            <DialogTitle className="text-base">Deploy agent wave</DialogTitle>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              disabled={preflighting}
              onClick={onRefreshPreflight}
              title="Re-compile preflight (r)"
            >
              <RefreshCw className={`mr-1 size-3.5 ${preflighting ? 'animate-spin' : ''}`} aria-hidden="true" />
              Refresh
            </Button>
          </div>
          <DialogDescription className="text-xs">
            {preflight
              ? `${preflight.repo} · ${preflight.enclave} · ${preflight.ready_count} ready, ${preflight.blocked_count} held back`
              : 'Compiling disjoint worktree waves and capsule digest…'}
          </DialogDescription>
        </DialogHeader>

        {error && (
          <Alert variant="destructive">
            <AlertDescription className="space-y-2 text-xs">
              <p className="font-medium">{error.code === 'ArtifactDrift' ? 'Artifact drift detected (409)' : error.code}</p>
              <p>{error.message}</p>
              {isDrift && (
                <Button type="button" size="sm" variant="outline" onClick={onRefreshPreflight}>
                  <RefreshCw className="mr-1.5 size-3.5" aria-hidden="true" />
                  Re-compile preflight (r)
                </Button>
              )}
            </AlertDescription>
          </Alert>
        )}

        {preflight && (
          <div className="space-y-4 text-xs">
            {/* 1. Topological Wave & Worktree Plan */}
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-foreground">Topological wave &amp; worktree plan</h3>
                <span className="text-muted-foreground">Max {preflight.max_active_worktrees} parallel</span>
              </div>
              {preflight.waves.length === 0 ? (
                <div className="rounded-md border border-border p-3 text-muted-foreground">
                  No downhill packages are ready to deploy. Resolve blockers first.
                </div>
              ) : (
                <div className="space-y-2">
                  {preflight.waves.map((wave) => (
                    <div key={wave.wave_index} className="rounded-md border border-border">
                      <div className="flex items-center justify-between border-b border-border bg-muted/40 px-3 py-1.5 font-medium">
                        <span>{wave.label}</span>
                        <span className="tabular-nums text-muted-foreground">{wave.cells.length} cell{wave.cells.length === 1 ? '' : 's'}</span>
                      </div>
                      <ul className="divide-y divide-border">
                        {wave.cells.map((cell) => {
                          const checked = !excludedIds.has(cell.package_id);
                          return (
                            <li key={cell.package_id} className={`space-y-1 px-3 py-2 ${checked ? '' : 'opacity-50'}`}>
                              <div className="flex items-center justify-between gap-2">
                                <label className="flex min-w-0 cursor-pointer items-center gap-2">
                                  <Checkbox
                                    checked={checked}
                                    aria-label={`Include ${cell.wbs_code} ${cell.title}`}
                                    onCheckedChange={() => togglePackage(cell.package_id)}
                                  />
                                  <span className="truncate font-medium text-foreground">
                                    {cell.wbs_code} {cell.title}
                                  </span>
                                </label>
                                <span className="shrink-0 tabular-nums text-muted-foreground">WSJF {cell.wsjf.toFixed(1)}</span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-6 text-muted-foreground">
                                <code className="rounded bg-muted px-1 py-0.5 text-[11px]">{cell.worktree_branch}</code>
                                {cell.stacked_after_wbs.length > 0 && (
                                  <span>stacked after {cell.stacked_after_wbs.join(', ')}</span>
                                )}
                                {cell.dependency_wbs.length > 0 && (
                                  <span>depends on {cell.dependency_wbs.join(', ')}</span>
                                )}
                              </div>
                              <p className="truncate pl-6 text-[11px] text-muted-foreground">
                                Touch-set ({cell.predicted_files.length} {cell.predicted_files.length === 1 ? 'file' : 'files'}): {cell.predicted_files.join(', ')}
                              </p>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ))}
                </div>
              )}
              {preflight.held_back.length > 0 && (
                <div className="space-y-1 rounded-md border border-border bg-muted/20 p-2.5 text-muted-foreground">
                  <p className="flex items-center gap-1.5 font-medium text-foreground">
                    <AlertTriangle className="size-3.5 text-warning" aria-hidden="true" />
                    <span>Held back ({preflight.held_back.length} excluded)</span>
                  </p>
                  <ul className="space-y-0.5 pl-5 text-[11px]">
                    {preflight.held_back.map((hb) => (
                      <li key={hb.package_id}>
                        {hb.wbs_code} {hb.title} @ {hb.hill_position_pct}% ({hb.reasons.join(', ')})
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* 2. Wave Handoff Mode */}
            <section className="space-y-2 border-t border-border pt-3">
              <h3 className="font-medium text-foreground">Wave handoff</h3>
              <RadioGroup value={handoff} onValueChange={(v) => setHandoff(v as WaveHandoffMode)} className="grid grid-cols-2 gap-2">
                <Label
                  htmlFor="handoff-manual"
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2.5 text-xs font-normal"
                >
                  <RadioGroupItem id="handoff-manual" value="manual_gate" className="mt-0.5" />
                  <span>
                    <span className="block font-medium text-foreground">Manual gate</span>
                    <span className="text-muted-foreground">Pause before Wave k+1</span>
                  </span>
                </Label>
                <Label
                  htmlFor="handoff-auto"
                  className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2.5 text-xs font-normal"
                >
                  <RadioGroupItem id="handoff-auto" value="auto_on_green" className="mt-0.5" />
                  <span>
                    <span className="block font-medium text-foreground">Auto-advance</span>
                    <span className="text-muted-foreground">Next wave starts when every task has a PR</span>
                  </span>
                </Label>
              </RadioGroup>
            </section>

            {/* 3. Harness & Subscription Quota Routing */}
            <section className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center justify-between">
                <h3 className="font-medium text-foreground">Harness &amp; quota routing</h3>
                {cloudLocked && (
                  <Badge variant="outline" className="gap-1">
                    <Lock className="size-3" aria-hidden="true" />
                    TLP:RED locked
                  </Badge>
                )}
              </div>
              {cloudLocked && (
                <p className="rounded-md border border-border bg-muted/40 p-2 text-muted-foreground">
                  Cloud pools are disabled in <span className="font-medium text-foreground">{preflight.enclave}</span>. Execution is bound to <code>local_llama</code>.
                </p>
              )}
              {!cloudLocked && preflight.quota_parked_expected && (
                <Alert>
                  <AlertDescription className="text-xs">
                    Cloud quota is at or below the {preflight.quota_floor_pct}% interactive floor. Wave 0 cells will enter <code>quota_parked</code> until quota recovers or you switch to <code>local_llama</code>.
                  </AlertDescription>
                </Alert>
              )}
              <RadioGroup
                value={effectivePool}
                onValueChange={(v) => setPool(v as DeployPool)}
                className="space-y-1.5"
              >
                {POOL_OPTIONS.map((opt) => {
                  const disabled = cloudLocked && opt.cloud;
                  const poolStat = preflight.quota?.pools?.find((p) => (p.id ?? p.name ?? '').toLowerCase().includes(opt.id));
                  const pct = poolStat?.remaining_pct != null
                    ? `${Math.round(poolStat.remaining_pct)}% left`
                    : poolStat?.used_pct != null
                      ? `${Math.round(100 - poolStat.used_pct)}% left`
                      : null;
                  return (
                    <Label
                      key={opt.id}
                      htmlFor={`pool-${opt.id}`}
                      className={`flex items-center justify-between rounded-md border border-border px-2.5 py-2 text-xs font-normal ${disabled ? 'cursor-not-allowed opacity-50' : 'cursor-pointer'}`}
                    >
                      <span className="flex items-center gap-2">
                        <RadioGroupItem id={`pool-${opt.id}`} value={opt.id} disabled={disabled} />
                        <span className="text-foreground">{opt.label}</span>
                      </span>
                      {pct && <span className="tabular-nums text-muted-foreground">{pct}</span>}
                    </Label>
                  );
                })}
              </RadioGroup>
              <div className="flex items-center justify-between gap-2 pt-1">
                <Label htmlFor="deploy-max-turns" className="text-xs text-muted-foreground">Max turns per cell</Label>
                <Input
                  id="deploy-max-turns"
                  type="number"
                  min={1}
                  max={50}
                  value={maxTurns}
                  onChange={(e) => setMaxTurns(Math.max(1, Math.min(50, Number(e.target.value) || 12)))}
                  className="h-7 w-20 text-right text-xs tabular-nums"
                />
              </div>
            </section>

            {/* 4. Definition of Done Verification Funnel */}
            <section className="space-y-2 border-t border-border pt-3">
              <div className="flex items-center gap-1.5 font-medium text-foreground">
                <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>Definition-of-Done verification funnel (<code>swe_antislop_gate</code>)</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 text-[11px] text-muted-foreground">
                <span className="flex items-center gap-1"><Check className="size-3 text-primary" aria-hidden="true" />Build &amp; cognitive LSP 0-err</span>
                <span className="flex items-center gap-1"><Check className="size-3 text-primary" aria-hidden="true" />Unit / prop tests</span>
                <span className="flex items-center gap-1"><Check className="size-3 text-primary" aria-hidden="true" />Diff mutants (&gt;=85%)</span>
                <span className="flex items-center gap-1"><Check className="size-3 text-primary" aria-hidden="true" />Logos check-arch</span>
              </div>
              <label className="flex cursor-pointer items-center gap-2 pt-0.5 text-xs text-foreground">
                <Checkbox
                  id="deploy-basanos-reaudit"
                  checked={runBasanosReaudit}
                  onCheckedChange={(on) => setRunBasanosReaudit(on === true)}
                />
                <span>Run Basanos <code>reaudit-delta</code> on diff</span>
              </label>
            </section>

            {/* 5. Collapsible Verification Details & Capsule Digest */}
            <Collapsible open={detailsOpen} onOpenChange={setDetailsOpen} className="border-t border-border pt-3">
              <CollapsibleTrigger className="flex w-full items-center justify-between text-left font-medium text-foreground">
                <span>Verification details &amp; capsule digest</span>
                {detailsOpen ? <ChevronDown className="size-3.5 text-muted-foreground" /> : <ChevronRight className="size-3.5 text-muted-foreground" />}
              </CollapsibleTrigger>
              <CollapsibleContent className="mt-2 space-y-1.5 rounded-md border border-border bg-muted/30 p-2.5 font-mono text-[11px] text-muted-foreground">
                <div>plan_id: <span className="text-foreground">{preflight.plan_id}</span></div>
                <div>base_commit_sha: <span className="text-foreground">{preflight.base_commit_sha}</span></div>
                <div className="break-all">capsule_sha256: <span className="text-foreground">{preflight.capsule_sha256}</span></div>
                {isDrift && error?.details && (
                  <div className="mt-2 space-y-1 border-t border-border pt-2 text-destructive">
                    <div className="font-sans font-medium">Drift delta (409 ArtifactDrift):</div>
                    {typeof error.details.expected_capsule_sha256 === 'string' && (
                      <div className="break-all">- expected capsule: {error.details.expected_capsule_sha256}</div>
                    )}
                    {typeof error.details.actual_capsule_sha256 === 'string' && (
                      <div className="break-all">+ actual capsule:   {error.details.actual_capsule_sha256}</div>
                    )}
                    {typeof error.details.actual_base_commit_sha === 'string' && (
                      <div>actual HEAD: {error.details.actual_base_commit_sha}</div>
                    )}
                  </div>
                )}
              </CollapsibleContent>
            </Collapsible>

            {/* 6. Inline Approval Note & Atomic Sign-and-Deploy */}
            <section className="space-y-2.5 border-t border-border pt-3">
              <div className="space-y-1">
                <Label htmlFor="deploy-approval-note" className="text-xs text-muted-foreground">Approval note (optional, recorded in decision ledger)</Label>
                <Input
                  id="deploy-approval-note"
                  value={note}
                  maxLength={240}
                  placeholder="e.g. Verified Wave 0 scope and touch-sets"
                  className="h-8 text-xs"
                  onChange={(e) => setNote(e.target.value)}
                />
              </div>
              <div className="flex items-center justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => onOpenChange(false)}>
                  Cancel
                </Button>
                <Button
                  type="button"
                  size="sm"
                  disabled={!canLaunch}
                  onClick={triggerLaunch}
                >
                  {launching ? 'Signing & dispatching…' : `Approve, Sign & Deploy (${selectedIds.length}) [s]`}
                </Button>
              </div>
            </section>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
