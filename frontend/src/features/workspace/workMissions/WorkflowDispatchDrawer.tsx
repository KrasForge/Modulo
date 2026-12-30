import { useEffect, useId, useMemo, useState } from 'react';
import { Loader2, Maximize2, Minimize2, Pause, Play, Square, Terminal, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { Alert, AlertDescription, Button, Input, Label, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/ui';
import { ENCLAVES } from '../../praxis/enclaves';
import { praxisApi, type ControlOperation, type Submission } from '../../praxis/praxisApi';
import { explain, lastWord, newRunKey, showNewRun, taskRef, useRun, useTaskRuns } from '../../praxis/taskRuns';
import { DEPTHS, missionsApi, readInput, type DepthName, type Mission } from '../missions/missionsApi';
import { InputField, minutes } from '../missions/MissionsView';
import { readAnswer, repositoryName } from './workflowText';
import type { CustodyEnclave, MissionEntityV1 } from './workMissionsModel';

const MOST_RUNS = 8;

function RunCard({ run }: { run: Submission }) {
  const navigate = useNavigate();
  const { view, error, askAgain } = useRun(run.processId, run.active === true);
  const [busy, setBusy] = useState(false);
  const [refused, setRefused] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const stdout = view?.result?.outcome?.stdout;
  const answer = stdout ? readAnswer(stdout) : null;
  const control = async (operation: ControlOperation) => {
    if (!view) return;
    setBusy(true);
    setRefused(null);
    try {
      await praxisApi.control(run.processId, operation, view.attempt_id);
    } catch (reason) {
      setRefused(explain(reason));
    }
    askAgain();
    await showNewRun();
    setBusy(false);
  };
  const button = (operation: ControlOperation, label: string, icon: React.ReactNode) => view?.controls[operation]?.available
    && <Button type="button" size="sm" variant="outline" disabled={busy} className="h-6 gap-1 px-2 text-xxs" onClick={() => void control(operation)}>{icon}{label}</Button>;
  return (
    <li data-testid={`workflow-run-${run.processId}`} className="space-y-2 rounded-lg border border-border/80 bg-background p-2.5">
      <p className="flex items-start gap-1.5 break-words font-medium text-foreground">
        {run.active && <Loader2 aria-hidden className="mt-0.5 size-3 shrink-0 animate-spin text-primary motion-reduce:animate-none" />}{run.objective}
      </p>
      <p role="status" className="text-muted-foreground">{error ?? (view ? lastWord(view) : 'Loading…')}</p>
      {refused && <p role="alert" className="text-destructive">{refused}</p>}
      {answer && <pre aria-label="Answer of the agent" tabIndex={0} className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded-md border border-border p-2 font-sans">{answer.text}</pre>}
      {answer?.patch && <details><summary className="cursor-pointer text-primary">Patch</summary>
        <pre tabIndex={0} aria-label="Patch" className="mt-1 max-h-72 overflow-auto rounded-md border border-border p-2 font-mono text-xxs">{answer.patch}</pre></details>}
      <div className="flex flex-wrap gap-1">
        {button('suspend', 'Pause', <Pause aria-hidden className="size-2.5" />)}
        {button('resume', 'Resume', <Play aria-hidden className="size-2.5" />)}
        {button('cancel', 'Stop', <Square aria-hidden className="size-2.5" />)}
        {answer?.patch && <Button type="button" size="sm" variant="outline" className="h-6 px-2 text-xxs"
          onClick={() => void navigator.clipboard.writeText(answer.patch!).then(() => setCopied(true), () => setRefused('The browser did not allow copying.'))}>{copied ? 'Copied' : 'Copy patch'}</Button>}
        <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xxs" onClick={() => navigate(`/app/praxis-tasks?task=${encodeURIComponent(run.processId)}`)}>Open the run</Button>
      </div>
    </li>
  );
}

function LaunchForm({ workflow, mission, task, enclave }: { workflow: Mission; mission: MissionEntityV1 | null; task?: { id: string; title: string }; enclave: CustodyEnclave }) {
  const depths = DEPTHS.filter((one) => workflow.depths[one]);
  const reference = task ? taskRef('work', task.id) : taskRef('mission', mission?.mission_id ?? 'none');
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(workflow.inputs.map((input, n) => [input.name,
    n === 0 && task ? task.title : input.default !== undefined ? (input.type === 'json' ? JSON.stringify(input.default) : String(input.default))
      : String(input.choices?.[0] ?? (input.type === 'boolean' ? false : ''))])));
  const [depth, setDepth] = useState<DepthName | null>(depths[0] ?? null);
  const [repository, setRepository] = useState(() => repositoryName(mission?.resource_bindings?.repo_path));
  const [branch, setBranch] = useState(() => mission?.resource_bindings?.git_branch ?? '');
  const [key, setKey] = useState(() => newRunKey(reference));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const withCode = (workflow.repositories?.length ?? 0) > 0 && enclave === 'internal_eng';
  // Another request is another run; the same one sent again after a lost answer is not.
  const changed = <T,>(set: (value: T) => void) => (value: T) => { set(value); setKey(newRunKey(reference)); };
  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const inputs = Object.fromEntries(workflow.inputs.filter((input) => input.required || values[input.name].trim() !== '')
        .map((input) => [input.name, readInput(input, values[input.name])]));
      const name = repository.trim(), ref = branch.trim();
      await missionsApi.start(workflow.name, depth, inputs, key, { enclave, ...(withCode && name ? { repository: { name, ...(ref ? { ref } : {}) } } : {}) });
      setKey(newRunKey(reference));
      await showNewRun();
    } catch (reason) {
      setError(explain(reason));
    } finally {
      setBusy(false);
    }
  };
  const id = useId();
  return (
    <form className="space-y-2.5" onSubmit={(event) => { event.preventDefault(); if (!busy) void start(); }}>
      <p className="text-muted-foreground">{workflow.description}</p>
      {workflow.inputs.map((input) => <InputField key={input.name} id={`${id}-${input.name}`} input={input} value={values[input.name]}
        onChange={changed((value: string) => setValues((now) => ({ ...now, [input.name]: value })))} />)}
      {withCode && <div className="space-y-1">
        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1"><Label htmlFor={`${id}-repo`}>Repository</Label>
            <Input id={`${id}-repo`} value={repository} placeholder={workflow.repositories![0].replace('*', 'name')} onChange={(event) => changed(setRepository)(event.target.value)} /></div>
          <div className="space-y-1"><Label htmlFor={`${id}-branch`}>Branch</Label>
            <Input id={`${id}-branch`} value={branch} placeholder="the default one" onChange={(event) => changed(setBranch)(event.target.value)} /></div>
        </div>
        <p className="text-muted-foreground">The agent gets a copy and answers with a patch; it pushes nothing. Its sandbox has no network, so tests that need installed packages cannot run there.</p>
      </div>}
      {depths.length > 0 && <div className="space-y-1"><Label htmlFor={`${id}-depth`}>Depth</Label>
        <Select value={depth ?? undefined} onValueChange={changed((value: string) => setDepth(value as DepthName))}>
          <SelectTrigger id={`${id}-depth`}><SelectValue /></SelectTrigger>
          <SelectContent>{depths.map((one) => <SelectItem key={one} value={one}>{one}, {minutes(workflow.depths[one]!.wall_seconds)}</SelectItem>)}</SelectContent>
        </Select></div>}
      <p className="text-muted-foreground">Enclave: {ENCLAVES[enclave]}</p>
      {error && <Alert variant="destructive"><AlertDescription>{error}</AlertDescription></Alert>}
      <Button type="submit" size="sm" data-testid="workflow-launch-btn" className="w-full gap-1.5"
        disabled={busy || workflow.inputs.some((input) => input.required && !values[input.name].trim())}>
        <Play className="size-3.5" aria-hidden="true" />{busy ? 'Starting…' : `Run ${workflow.command}`}
      </Button>
    </form>
  );
}
export interface WorkflowDispatchDrawerProps {
  mission: MissionEntityV1 | null;
  /** The task it is opened for; without one the run belongs to the mission. */
  task?: { id: string; title: string };
  /** Tasks of the mission, whose runs are listed too. */
  taskIds: readonly string[];
  defaultWorkflow?: string;
  enclave: CustodyEnclave;
  expanded: boolean;
  onToggleExpanded: () => void;
  onClose: () => void;
}

/** Starts a playbook of Techne through Praxis for the mission or its focused task, and shows its runs as Praxis reports them. */
export function WorkflowDispatchDrawer({ mission, task, taskIds, defaultWorkflow = '/implement', enclave, expanded, onToggleExpanded, onClose }: WorkflowDispatchDrawerProps) {
  const [workflows, setWorkflows] = useState<Mission[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [picked, setPicked] = useState<string | null>(null);
  const { all, error: runsError } = useTaskRuns();
  useEffect(() => {
    let closed = false;
    setError(null);
    missionsApi.list().then((found) => { if (!closed) setWorkflows(found.configured ? (found.missions ?? []).filter((one) => one.command) : []); },
      (reason) => { if (!closed) setError(explain(reason)); });
    return () => { closed = true; };
  }, [attempt]);
  const ready = useMemo(() => (workflows ?? []).filter((one) => !one.missing?.length), [workflows]);
  const lacking = useMemo(() => (workflows ?? []).filter((one) => one.missing?.length), [workflows]);
  const chosen = ready.find((one) => one.command === picked) ?? ready.find((one) => one.command === defaultWorkflow) ?? ready[0];
  const refs = new Set([taskRef('mission', mission?.mission_id ?? 'none'), ...taskIds.map((id) => taskRef('work', id)), ...(task ? [taskRef('work', task.id)] : [])]);
  const runs = all.filter((run) => refs.has(run.task!)).slice(0, MOST_RUNS);
  const wanted = lacking.find((one) => one.command === defaultWorkflow);

  return (
    <section aria-label="Workflow Launcher" data-testid="workflow-dispatch-drawer" className="space-y-3 rounded-xl border border-primary/40 bg-surface/60 p-3.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-1.5 font-semibold text-foreground"><Terminal className="size-3.5 text-primary" aria-hidden="true" />Workflow Launcher</h2>
        <div className="flex items-center gap-1">
          <Button type="button" size="icon-sm" variant="ghost" aria-label={expanded ? 'Narrow the launcher' : 'Widen the launcher'} onClick={onToggleExpanded}>
            {expanded ? <Minimize2 className="size-3.5" /> : <Maximize2 className="size-3.5" />}
          </Button>
          <Button type="button" size="icon-sm" variant="ghost" aria-label="Close workflow launcher" onClick={onClose}><X className="size-3.5" /></Button>
        </div>
      </div>
      {error ? <Alert variant="destructive"><AlertDescription>{error} <Button size="sm" variant="outline" onClick={() => setAttempt((n) => n + 1)}>Try again</Button></AlertDescription></Alert>
        : !workflows ? <p role="status" className="text-muted-foreground">Loading…</p>
          : !chosen ? <p className="text-muted-foreground">{workflows.length ? 'The worker lacks the tools for every workflow.' : 'This server is not connected to Praxis and Techne.'}</p>
            : <>
              <p className="text-muted-foreground">For {task ? `the task “${task.title}”` : mission ? `the mission “${mission.title}”` : 'no mission'}</p>
              {wanted && <p className="text-warning">{wanted.command} cannot start here: the worker has no connection to {wanted.missing!.join(', ')}.</p>}
              <div className="flex flex-wrap gap-1" role="group" aria-label="Workflow">
                {ready.map((one) => <Button key={one.name} type="button" size="sm" variant={one === chosen ? 'primary' : 'outline'} aria-pressed={one === chosen}
                  className="h-6 px-2 font-mono text-xxs" onClick={() => setPicked(one.command)}>{one.command}</Button>)}
              </div>
              <LaunchForm key={`${chosen.name}:${mission?.mission_id}:${task?.id}`} workflow={chosen} mission={mission} task={task} enclave={enclave} />
            </>}
      {lacking.length > 0 && <details className="text-muted-foreground"><summary className="cursor-pointer">{lacking.length} more need tools that the worker does not have</summary>
        <ul className="mt-1 space-y-0.5">{lacking.map((one) => <li key={one.name}><span className="font-mono">{one.command}</span>: {one.missing!.join(', ')}</li>)}</ul></details>}
      {(runs.length > 0 || runsError) && <div className="space-y-2 border-t border-border/70 pt-2.5">
        <h3 className="font-semibold text-muted-foreground">Runs</h3>
        {runsError && <p role="alert" className="text-destructive">{runsError}</p>}
        <ul className="space-y-2">{runs.map((run) => <RunCard key={run.processId} run={run} />)}</ul>
      </div>}
    </section>
  );
}
