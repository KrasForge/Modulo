import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { GitBranch, Loader2, Plus } from 'lucide-react';
import { Alert, AlertDescription, Button, cn, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui';
import { ENCLAVES } from '../../praxis/enclaves';
import type { TaskEnclave } from '../../praxis/praxisApi';
import { useTaskRuns } from '../../praxis/taskRuns';
import { EmptyPanel } from '../viewkit';
import { NoSource, WorkbenchView } from '../workbench/Workbench';
import { DeployAgentsToolbarButton } from './deploy/DeployAgentsToolbarButton';
import { SweAgentDeploySheet } from './deploy/SweAgentDeploySheet';
import { SweDeployContext } from './deploy/SweDeployContext';
import { SweLiveWaveStrip } from './deploy/SweLiveWaveStrip';
import { useSweDeployments } from './deploy/useSweDeployments';
import { randomUuid } from './ids';
import { sweApi } from './sweApi';
import { useSwe, type Swe } from './useSwe';

export function Segments<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1">
      {options.map(([id, name]) => <button key={id} type="button" aria-pressed={value === id} onClick={() => onChange(id)}
        className={cn('rounded-md px-2.5 py-1 text-xs transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring', value === id ? 'bg-primary/10 font-medium text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground')}>{name}</button>)}
    </div>
  );
}

function Repository({ value, repos, onChange }: { value: string; repos: readonly string[]; onChange: (repo: string) => void }) {
  const [adding, setAdding] = useState(false);
  const [name, setName] = useState('');
  const known = value && !repos.includes(value) ? [value, ...repos] : repos;
  if (adding || !known.length) {
    return (
      <form className="flex items-center gap-1" onSubmit={(event) => { event.preventDefault(); if (name.trim()) { onChange(name.trim()); setAdding(false); } }}>
        <Input aria-label="Repository as owner/name" placeholder="owner/name" value={name} onChange={(event) => setName(event.target.value)} className="h-8 w-48 text-xs" />
        <Button type="submit" size="sm" variant="outline" disabled={!name.trim()}>Open</Button>
        {known.length > 0 && <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(false)}>Cancel</Button>}
      </form>
    );
  }
  return (
    <Select value={value || undefined} onValueChange={(next) => (next === '+' ? setAdding(true) : onChange(next))}>
      <SelectTrigger aria-label="Repository" className="h-8 w-auto max-w-56 gap-1 text-xs"><SelectValue placeholder="Repository" /></SelectTrigger>
      <SelectContent>{known.map((repo) => <SelectItem key={repo} value={repo}>{repo}</SelectItem>)}<SelectItem value="+">Another repository…</SelectItem></SelectContent>
    </Select>
  );
}

const ALL = '__all__';

export function SweFrame({
  title,
  lenses,
  actions,
  children,
  inspector,
  wide = false,
  onSelectPackage,
  onInspectDsm,
}: {
  title: string;
  lenses?: ReactNode;
  actions?: (swe: Swe) => ReactNode;
  children: (swe: Swe) => ReactNode;
  inspector?: (swe: Swe) => ReactNode;
  wide?: boolean;
  onSelectPackage?: (packageId: string) => void;
  onInspectDsm?: () => void;
}) {
  const { choice, choose, scope, board, leaves, error, setError, run, fail, reload } = useSwe();
  const [deployOpen, setDeployOpen] = useState(false);
  const [scopedPackageIds, setScopedPackageIds] = useState<string[] | undefined>(undefined);
  const [stripVisible, setStripVisible] = useState(true);
  const deploy = useSweDeployments(
    board && scope.repo ? scope.enclave : null,
    board && scope.repo ? scope.repo : null,
    choice.release,
    choice.slots,
    reload,
  );
  const { all } = useTaskRuns();
  const planRuns = all.filter((r) => r.task?.startsWith('spec:') || r.task?.startsWith('swe-plan:'));
  const planningActive = planRuns.some((r) => r.active === true);
  const completedPlanKey = planRuns
    .filter((r) => r.active === false)
    .map((r) => r.processId)
    .sort()
    .join(',');
  const prevPlanKey = useRef(completedPlanKey);
  const { refreshList, compilePreflight } = deploy;
  useEffect(() => {
    if (completedPlanKey && completedPlanKey !== prevPlanKey.current) {
      prevPlanKey.current = completedPlanKey;
      reload();
      void refreshList();
    } else {
      prevPlanKey.current = completedPlanKey;
    }
  }, [completedPlanKey, reload, refreshList]);

  const openDeploySheet = useCallback((packageIds?: string[]) => {
    setScopedPackageIds(packageIds && packageIds.length > 0 ? packageIds : undefined);
    setDeployOpen(true);
    void compilePreflight(packageIds && packageIds.length > 0 ? packageIds : undefined);
  }, [compilePreflight]);

  const toggleStrip = useCallback(() => {
    setStripVisible((prev) => !prev);
  }, []);

  // Global workbench shortcut: Shift+D toggles Live Wave Strip when active, or opens wave deploy sheet
  useEffect(() => {
    if (!board || !scope.repo) return;
    const onKeyDown = (event: KeyboardEvent) => {
      const tag = (event.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.shiftKey && event.key === 'D') {
        event.preventDefault();
        if (deploy.activeRun) {
          setStripVisible((prev) => !prev);
        } else {
          openDeploySheet();
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [board, scope.repo, openDeploySheet, deploy.activeRun]);

  const swe: Swe | null = board && scope.repo ? {
    scope, choice, choose, board, leaves, run, fail,
    save: (register, id, body) => run(() => sweApi.save(scope, register, id ?? randomUuid(), body)), remove: (register, id) => run(() => sweApi.remove(scope, register, id)),
  } : null;
  const releases = [...new Set([...(board?.packages ?? []).map((one) => one.release_slice), ...(choice.release ? [choice.release] : [])])].sort();

  const moveToCrest = (packageId: string) => {
    if (!swe) return;
    void swe.run(() => sweApi.savePackage(swe.scope, packageId, { hill_position_pct: 55 })).then(() => {
      void deploy.compilePreflight();
    });
  };

  const pauseOrResumeWave = (action: 'pause' | 'resume') => {
    const active = deploy.activeRun;
    if (!active) return;
    const waveCells = active.cells.filter((c) => c.wave_index === active.current_wave_index);
    for (const cell of waveCells) {
      void deploy.steerCell(active.deployment_id, cell.cell_id, action, action === 'pause' ? 'Wave paused from strip' : 'Wave resumed from strip');
    }
  };

  return (
    <SweDeployContext.Provider value={{ ...deploy, openDeploySheet, stripVisible, toggleStrip }}>
      <WorkbenchView title={title} wide={wide}
        toolbar={<>
          <GitBranch className="size-4 text-muted-foreground" aria-hidden="true" />
          <Repository value={choice.repo} repos={board?.repos ?? []} onChange={(repo) => choose({ repo, release: '' })} />
          <Select value={choice.release || ALL} onValueChange={(release) => choose({ release: release === ALL ? '' : release })}>
            <SelectTrigger aria-label="Release" className="h-8 w-auto gap-1 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent><SelectItem value={ALL}>All releases</SelectItem>{releases.map((one) => <SelectItem key={one} value={one}>{one}</SelectItem>)}</SelectContent>
          </Select>
          <Select value={choice.enclave} onValueChange={(enclave) => choose({ enclave: enclave as TaskEnclave, repo: '', release: '' })}>
            <SelectTrigger aria-label="Enclave" className="h-8 w-auto gap-1 text-xs"><SelectValue /></SelectTrigger>
            <SelectContent>{Object.entries(ENCLAVES).map(([id, name]) => <SelectItem key={id} value={id}>{name}</SelectItem>)}</SelectContent>
          </Select>
          {lenses}
          {swe && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {actions?.(swe)}
              <DeployAgentsToolbarButton
                leaves={swe.leaves}
                activeRun={deploy.activeRun}
                preflight={deploy.preflight}
                preflighting={deploy.preflighting}
                maxSlots={choice.slots}
                onOpenSheet={() => openDeploySheet()}
                onToggleStrip={toggleStrip}
                onJumpToPackage={onSelectPackage}
                onMoveToCrest={moveToCrest}
                onInspectDsm={onInspectDsm}
              />
            </div>
          )}
        </>}
        strip={swe && deploy.activeRun && stripVisible && (
          <SweLiveWaveStrip
            run={deploy.activeRun}
            runs={deploy.openRuns}
            onSelectRun={deploy.selectRun}
            busy={deploy.steering}
            onSelectPackage={onSelectPackage}
            onInspectSheet={() => openDeploySheet()}
            onPauseWave={() => pauseOrResumeWave('pause')}
            onResumeWave={() => pauseOrResumeWave('resume')}
            onAdvanceWave={() => void deploy.advanceWave(deploy.activeRun!.deployment_id)}
            onSetHandoff={(mode) => void deploy.setHandoff(deploy.activeRun!.deployment_id, mode)}
          />
        )}
        notice={<>
          {planningActive && (
            <Alert>
              <AlertDescription className="flex items-center gap-2 text-xs">
                <Loader2 className="size-3.5 animate-spin text-primary" aria-hidden="true" />
                <span>Planning agent is running — resolved questions, EARS clauses, and work packages will sync here automatically when it finishes.</span>
              </AlertDescription>
            </Alert>
          )}
          {error && <Alert variant="destructive"><AlertDescription className="flex items-start justify-between gap-2">{error}<Button type="button" size="sm" variant="ghost" onClick={() => setError(null)}>Dismiss</Button></AlertDescription></Alert>}
        </>}
        inspector={swe && inspector?.(swe)}>
        {swe ? children(swe) : board ? <EmptyPanel size="page" icon={GitBranch} title="Choose a repository" description="Type its name as owner/name above. Its work packages, schedule and risks are kept here." />
          : !error && <NoSource>Loading…</NoSource>}
      </WorkbenchView>
      <SweAgentDeploySheet
        open={deployOpen}
        onOpenChange={(open) => {
          setDeployOpen(open);
          if (!open) {
            setScopedPackageIds(undefined);
            deploy.clearError();
          }
        }}
        preflight={deploy.preflight}
        preflighting={deploy.preflighting}
        launching={deploy.launching}
        error={deploy.error}
        onRefreshPreflight={() => void deploy.compilePreflight(scopedPackageIds)}
        onLaunch={async ({ pool, waveHandoffMode, approvalNote, packageIds, maxTurns, runBasanosReaudit }) => {
          if (!deploy.preflight) return;
          const started = await deploy.launch({
            packageIds: packageIds ?? scopedPackageIds,
            expectedCapsuleSha256: deploy.preflight.capsule_sha256,
            expectedBaseCommitSha: deploy.preflight.base_commit_sha,
            pool,
            waveHandoffMode,
            approvalNote: approvalNote || undefined,
            maxTurns,
            runBasanosReaudit,
          });
          if (started) {
            setDeployOpen(false);
            setScopedPackageIds(undefined);
            setStripVisible(true);
          }
        }}
      />
    </SweDeployContext.Provider>
  );
}

export function NoPackages({ onAdd }: { onAdd?: () => void }) {
  return <EmptyPanel size="page" title="No work packages" description="Break the work down in Scope & Architecture. Every other tab is calculated from the packages." action={onAdd && <Button type="button" size="sm" onClick={onAdd}><Plus className="mr-1.5 size-3.5" aria-hidden="true" />Add a package</Button>} />;
}
