import { useEffect, useState, useSyncExternalStore } from 'react';
import { randomId } from '../../lib/randomId';
import { praxisApi, PRAXIS_MESSAGES, PraxisError, type ProcessView, type Submission } from './praxisApi';

/** The lists that hold tasks. The identifier of a task is unique only within its list. */
/** hw works on a hardware system or block; the server keeps it in the enclave of the system. swe builds a work package, which the server allows only over the crest of its hill; swe-plan prepares it. */
export type TaskSource = 'todo' | 'para' | 'work' | 'mission' | 'swe' | 'swe-plan' | 'spec' | 'hw';

export const AGENT_EXECUTOR = 'harness';
export const MOST_INSTRUCTIONS = 2000;
const POLL_MS = 10_000;
/** The agent works in a workspace that nobody opens afterwards, so what it says has to be complete. */
const ANSWER = 'Give the complete result as your final answer. The person who asked sees only that, and no files. '
  + 'If you lack something that you need, say exactly what is missing instead of guessing.';

export interface TaskRuns {
  /** null until the server has answered. */
  ready: boolean | null;
  /** The newest run of each task, by reference. */
  runs: ReadonlyMap<string, Submission>;
  error: string | null;
  /** An agent reaches the internet for a task of internal engineering. */
  network: boolean;
  /** It may change repositories and the server too. */
  writes: boolean;
  /** It may use other devices of the user, and then has none of this. */
  devices: boolean;
  /** Every run that was started for a task or a mission, the newest first. */
  all: readonly Submission[];
}

const NOTHING: TaskRuns = { ready: null, runs: new Map(), error: null, network: false, writes: false, devices: false, all: [] };
let current = NOTHING;
let asking: Promise<void> | null = null;
let timer: number | undefined;
const listeners = new Set<() => void>();

export const taskRef = (source: TaskSource, id: string) => `${source}:${encodeURIComponent(id)}`;

function publish(next: TaskRuns) {
  if (!listeners.size) return;
  current = next;
  listeners.forEach(listener => listener());
}

function schedule() {
  window.clearTimeout(timer);
  // Also after a first question that failed: without an answer there is no button at all.
  if (listeners.size && (current.ready === null || [...current.runs.values()].some(run => run.active))) timer = window.setTimeout(() => void refreshTaskRuns(), POLL_MS);
}

/** One request for all the buttons on the screen. */
export function refreshTaskRuns(): Promise<void> {
  asking ??= (async () => {
    try {
      const status = await praxisApi.status();
      const ready = status.configured && AGENT_EXECUTOR in status.executors;
      const runs = new Map<string, Submission>();
      const all = ready ? (await praxisApi.list()).filter(run => run.task) : []; // newest first
      for (const run of all) if (!runs.has(run.task!)) runs.set(run.task!, run);
      publish({ ready, runs, error: null, network: status.taskNetwork === true, writes: status.taskWrites === true, devices: status.taskDevices === true, all });
    } catch (reason) {
      publish({ ...current, error: explain(reason) });
    } finally {
      asking = null;
      schedule();
    }
  })();
  return asking;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { window.clearTimeout(timer); current = NOTHING; } // the next user may be somebody else
  };
}

export function useTaskRuns(): TaskRuns {
  const state = useSyncExternalStore(subscribe, () => current);
  useEffect(() => { if (current.ready === null) void refreshTaskRuns(); }, []);
  return state;
}

export const newRunKey = (ref: string) => `task:${ref}:${randomId(16)}`;

export async function startAgent(key: string, instructions: string, enclave: Parameters<typeof praxisApi.submit>[0]['enclave'], devices = false,
  inputs: Record<string, string> = {}) {
  const receipt = await praxisApi.submit({ objective: instructions.trim(), executor: AGENT_EXECUTOR, publish: false, requiredOutputs: [],
    enclave, inputs: { ...inputs, answer: ANSWER }, ...(devices && { devices }) }, key);
  await showNewRun();
  return receipt;
}

export async function showNewRun() {
  await asking; // an answer from before the start would not have the run
  await refreshTaskRuns();
}

/** One run as Praxis sees it now, asked again while it works. */
export function useRun(processId: string, active: boolean) {
  const [view, setView] = useState<ProcessView | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [asked, setAsked] = useState(0);
  useEffect(() => {
    let closed = false;
    const ask = () => praxisApi.inspect(processId).then(
      next => { if (!closed) { setView(next); setError(null); } }, reason => { if (!closed) setError(explain(reason)); });
    void ask();
    const timer = active ? window.setInterval(() => void ask(), 5000) : undefined;
    return () => { closed = true; window.clearInterval(timer); };
  }, [processId, active, asked]);
  return { view, error, askAgain: () => setAsked(n => n + 1) };
}

export function lastWord(view: ProcessView): string {
  if (view.quota) return 'The agent waits until a subscription has quota again.';
  if (!view.summary.finished) return view.state === 'suspended' ? 'The agent is paused.' : 'The agent is working on it.';
  if (view.state === 'completed') return 'The agent has finished. Read the answer before you tick the task off.';
  if (view.summary.execution.reason === 'harness_repository_unavailable') return 'The repository or its branch could not be fetched.';
  if (view.summary.execution.reason === 'harness_turn_limit' || view.summary.execution.reason === 'harness_budget_exhausted') {
    return 'The agent reached the limit of a run before it had an answer. Start it again with a smaller part of the task.';
  }
  return view.state === 'cancelled' ? 'The run was cancelled.' : `The agent did not manage it${view.summary.execution.reason ? ` (${view.summary.execution.reason})` : ''}.`;
}

export function explain(reason: unknown): string {
  if (reason instanceof PraxisError) return PRAXIS_MESSAGES[reason.code] ?? reason.message;
  return reason instanceof Error ? reason.message : 'Something went wrong.';
}
