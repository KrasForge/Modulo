import { useState } from 'react';
import { Alert, AlertDescription, Badge, Button, Progress } from '@/ui';
import { praxisApi, type ControlOperation, type Submission } from '../../praxis/praxisApi';
import { ParkedTask, SubscriptionPools } from '../../praxis/SubscriptionPools';
import { explain, lastWord, refreshTaskRuns, useRun, useTaskRuns } from '../../praxis/taskRuns';
import { bytes, useHomelab } from '../homelabOps/homelabStatus';
import { Fact, FactGrid, Panel } from '../viewkit';
import { NoSource } from '../workbench/Workbench';
import { SweFrame } from './SweFrame';
import { useSource } from './useSource';
import type { Swe } from './useSwe';
import { sweApi } from './sweApi';

const CONTROLS: [ControlOperation, string][] = [['suspend', 'Pause'], ['resume', 'Go on'], ['retry', 'Try again'], ['cancel', 'Stop']];

function RunRow({ run, name, navigate }: { run: Submission; name: string; navigate: (view: string) => void }) {
  const { view, error, askAgain } = useRun(run.processId, run.active === true);
  const [busy, setBusy] = useState(false), [failure, setFailure] = useState<string | null>(null);
  const act = async (work: () => Promise<unknown>) => { setBusy(true); setFailure(null); try { await work(); askAgain(); await refreshTaskRuns(); } catch (reason) { setFailure(explain(reason)); } finally { setBusy(false); } };
  return (
    <li className="space-y-2 px-3 py-2.5 text-xs">
      <div className="flex flex-wrap items-center gap-2"><span className="min-w-0 flex-1 truncate font-medium">{name}</span><Badge variant={run.active ? 'secondary' : 'outline'}>{view?.state ?? (run.active ? 'running' : 'ended')}</Badge>
        {view && CONTROLS.filter(([operation]) => view.controls[operation]?.available).map(([operation, label]) => <Button key={operation} type="button" size="sm" variant="outline" disabled={busy} onClick={() => void act(() => praxisApi.control(run.processId, operation, view.attempt_id))}>{label}</Button>)}
        <Button type="button" size="sm" variant="ghost" onClick={() => navigate(`praxis-tasks?task=${encodeURIComponent(run.processId)}`)}>Open</Button></div>
      <p className="text-muted-foreground">{error ?? (view ? lastWord(view) : 'Loading…')}{run.createdAt ? ` Started ${new Date(run.createdAt).toLocaleString()}.` : ''}</p>
      {failure && <p className="text-destructive">{failure}</p>}
      {view?.quota && <ParkedTask park={view.quota} busy={busy} onResume={(mode) => void act(() => praxisApi.resumeParked(run.processId, mode, view.attempt_id))} />}
    </li>
  );
}

const QUALITY = /mutant|mutation|bench|criterion|hyperfine|oracle|slop|arch|lint/i;
function Quality({ swe }: { swe: Swe }) {
  const found = useSource(async () => {
    const wanted = swe.leaves.filter((one) => one.pr_number && one.status !== 'merged').slice(0, 5);
    if (!wanted.length) return [];
    const { pulls } = await sweApi.delivery(swe.scope);
    return Promise.all(wanted.map(async (one) => { const pull = pulls.find((each) => each.number === one.pr_number); return { one, checks: pull ? Object.entries(await sweApi.checks(swe.scope, pull.sha)) : [] }; }));
  }, `${swe.scope.enclave} ${swe.scope.repo} ${swe.leaves.map((one) => `${one.pr_number}${one.status}`).join()}`);
  return (
    <Panel title="Checks of quality" description="From the pull requests of packages that are not merged: mutants, benchmarks, architecture and lint.">
      {found.error ? <NoSource>{found.error}</NoSource> : !found.value ? <NoSource>Asking GitHub…</NoSource> : !found.value.length ? <NoSource>No open package names a pull request.</NoSource> : <ul className="space-y-3 text-xs">{found.value.map(({ one, checks }) => { const quality = checks.filter(([name]) => QUALITY.test(name)), red = checks.filter(([, state]) => state === 'failure').length; return (
        <li key={one.package_id}><p className="font-medium">#{one.pr_number} {one.title} <span className="font-normal text-muted-foreground">{checks.length} checks, {red} red</span></p>
          {quality.length ? <ul className="mt-1 flex flex-wrap gap-1">{quality.map(([name, state]) => <li key={name}><Badge variant={state === 'failure' ? 'destructive' : state === 'pending' ? 'outline' : 'secondary'}>{name}: {state}</Badge></li>)}</ul> : <p className="text-muted-foreground">This repository runs no such check.</p>}</li>); })}</ul>}
    </Panel>
  );
}

function Cells() {
  const { status, error } = useHomelab(), slice = status?.slices?.find((one) => one.name === 'praxis-cells.slice'), limit = slice?.memory_max_bytes;
  return <Panel title="Room for worktrees">{slice?.present ? <div className="space-y-2">
    {limit && <Progress value={((slice.memory_bytes ?? 0) / limit) * 100} aria-label="Memory of the worktrees" className="h-2" />}
    <FactGrid><Fact label="Memory in use" value={bytes(slice.memory_bytes)} /><Fact label="Limit" value={bytes(limit)} /><Fact label="Killed for memory" value={String(slice.oom_kills ?? 0)} /></FactGrid></div> : <NoSource>{error ?? 'The server does not report this.'}</NoSource>}</Panel>;
}

function Runs({ swe, navigate }: { swe: Swe; navigate: (view: string) => void }) {
  const { ready, all, error } = useTaskRuns();
  const byId = new Map(swe.board.packages.map((one) => [one.package_id, one]));
  const own = all.map((run) => { const [list, id] = (run.task ?? '').split(':'); return { run, one: list === 'swe' || list === 'swe-plan' ? byId.get(decodeURIComponent(id)) : undefined, plan: list === 'swe-plan' }; }).filter((each) => each.one);
  const others = all.filter((run) => run.active && !own.some((each) => each.run === run)).length;
  return (
    <Panel title="Runs for these packages" bodyClassName="p-0">
      {ready && <p className="border-b border-border px-3 py-2 text-xs text-muted-foreground">{own.filter((each) => each.run.active).length} of {swe.choice.slots} planned worktrees in use{others ? `, and ${others} more for other tasks` : ''}.</p>}
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      {ready === false ? <NoSource>This Modulo has no agents.</NoSource> : ready === null ? <NoSource>Loading…</NoSource> : !own.length ? <NoSource>No agent has worked on these packages yet. Start one from a package in Scope & Architecture.</NoSource>
        : <ul className="divide-y divide-border">{own.slice(0, 12).map(({ run, one, plan }) => <RunRow key={run.processId} run={run} name={`${plan ? 'Plan' : 'Build'}: ${one!.title}`} navigate={navigate} />)}</ul>}
    </Panel>
  );
}

export function SweWorktreesQuotaView({ navigateView }: { navigateView: (view: string) => void }) {
  return <SweFrame title="Worktrees and quota" inspector={() => <><Panel title="Subscriptions"><SubscriptionPools /></Panel><Cells /></>}>
    {(swe) => <><Runs swe={swe} navigate={navigateView} /><Quality swe={swe} /></>}
  </SweFrame>;
}
