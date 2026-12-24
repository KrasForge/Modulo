import { call } from '../../praxis/praxisApi';

export type TriggerKind = 'event' | 'cron' | 'webhook';
export type RunState = 'running' | 'waiting' | 'completed' | 'failed' | 'cancelled';
export interface Trigger {
  id: string; name: string; kind: TriggerKind; enabled: boolean; /** Its runs act in Modulo without asking each time. */ permitted?: boolean; next_due: string | null;
  workflow: { name: string; version: string; digest: string };
  event?: { type: string }; cron?: { schedule: string; time_zone: string; missed: string };
}
export interface TriggerRun { event_id: string; graph_id: string | null; refused: string | null; at: string; state: RunState | null }
export interface WorkflowInput { name: string; type: 'string' | 'integer' | 'number' | 'boolean' | 'json'; description: string; required: boolean; default?: unknown }
export interface InstalledWorkflow { name: string; version: string; digest: string; description: string; inputs: WorkflowInput[] }
export interface WaitingEvent { id: number; type: string; state: 'PENDING' | 'REFUSED'; attempts: number; error: string; createdAt: string }
export interface Upcoming {
  configured: boolean;
  scheduled: { id: string; name: string; at: string; workflow: string }[];
  missions: { processId: string; objective: string; startedAt: string; endsBy: string }[];
}
export type InputSource = { value: unknown } | { event: string };
export interface NewTrigger {
  name: string; kind: 'event' | 'cron'; workflow: Trigger['workflow']; inputs: Record<string, InputSource>;
  event?: { type: string }; cron?: { schedule: string; time_zone: string; missed: 'skip' | 'once' | 'all' };
}

export const EVENTS: Record<string, { label: string; fields: string[] }> = {
  'modulo.capture.created': { label: 'Something was captured', fields: ['data.kind', 'data.source', 'data.capture_id', 'data.note_id'] },
  'modulo.note.saved': { label: 'A note was saved', fields: ['data.note_id', 'data.created'] },
  'modulo.link.created': { label: 'Two notes were linked', fields: ['data.source_id', 'data.target_id', 'data.link_id'] },
  'modulo.ledger.imported': { label: 'Bookings were imported', fields: ['data.batch_id', 'data.account_id', 'data.format', 'data.added', 'data.skipped'] },
  'modulo.gate.resolved': { label: 'A decision was made in the inbox', fields: ['data.kind', 'data.source', 'data.outcome', 'data.external_id', 'data.artifact_sha256', 'data.receipt_id'] },
};

/** The first codes come with an event that did not arrive, the others with a trigger that was not accepted. */
const REASONS: Record<string, string> = {
  event_signer_unknown: 'Praxis does not know the key of this server.',
  unknown_event_type: 'Praxis does not accept this kind of event from this server.',
  event_owner_not_allowed: 'Praxis does not accept events for this account.',
  trigger_chain_too_deep: 'Runs kept starting each other, so Praxis stopped the chain.',
  trigger_rate_limited: 'Too many runs were started within a minute.',
  too_many_active_runs: 'Too many runs are under way.',
  praxis_unavailable: 'Praxis cannot be reached.',
  event_field_missing: 'The event has no such field.',
  trigger_name_in_use: 'A trigger with this name exists already.',
  invalid_schedule: 'This is no schedule. It takes five fields, such as 0 7 * * 1-5.',
  schedule_never_runs: 'This schedule never comes due.',
  workflow_changed: 'The workflow has changed. Look at it again before you allow it.',
  authority_escalation: 'The workflow needs more than a trigger may give it.',
};
export const reason = (code: string): string => REASONS[code] ?? code.replaceAll('_', ' ');

const send = (method: string, body?: unknown): RequestInit => ({ method, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
const of = (id: string) => `/triggers/${encodeURIComponent(id)}`;

export const triggersApi = {
  list: () => call<{ triggers: Trigger[]; open: { triggerId: string; state: RunState; runs: number }[] }>('/triggers'),
  runs: (id: string) => call<{ runs: TriggerRun[] }>(of(id)).then((found) => found.runs),
  create: (trigger: NewTrigger) => call<Trigger>('/triggers', send('POST', trigger)),
  enable: (id: string, enabled: boolean) => call<Trigger>(`${of(id)}/enabled`, send('POST', { enabled })),
  permit: (trigger: Pick<Trigger, 'id' | 'workflow'>, allowed: boolean) => call<unknown>(`${of(trigger.id)}/permission`, send('POST', { allowed, digest: trigger.workflow.digest })),
  remove: (id: string) => call<unknown>(of(id), send('DELETE')),
  workflows: () => call<{ workflows: InstalledWorkflow[] }>('/workflows').then((found) => found.workflows),
  install: (source: string) => call<InstalledWorkflow>('/workflows', send('POST', { source })),
  waiting: () => call<{ events: WaitingEvent[] }>('/events').then((found) => found.events),
  resend: (id: number) => call<unknown>(`/events/${id}/resend`, send('POST')),
  upcoming: () => call<Upcoming>('/upcoming'),
};

/** What somebody typed, as the type that the workflow expects. */
export function fixedValue(input: WorkflowInput, text: string): unknown {
  if (input.type === 'string') return text;
  if (input.type === 'boolean') return text === 'true';
  if (input.type === 'json') {
    try { return JSON.parse(text); } catch { throw new Error(`${input.name}: this is no JSON.`); }
  }
  const number = Number(text);
  if (!text.trim() || !Number.isFinite(number) || (input.type === 'integer' && !Number.isInteger(number))) throw new Error(`${input.name}: a ${input.type === 'integer' ? 'whole ' : ''}number, please.`);
  return number;
}

type Entry = { key: string; at: string; title: string; detail: string; path: string };
const day = (iso: string) => new Date(iso).toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

/** What agents will do and until when they are busy, by day like the rest of the planning. */
export function agenda({ scheduled, missions }: Upcoming): [string, Entry[]][] {
  const entries: Entry[] = [
    ...scheduled.map((one) => ({ key: one.id, at: one.at, title: one.name, detail: `starts ${one.workflow}`, path: 'triggers' })),
    ...missions.map((one) => ({ key: one.processId, at: one.endsBy, title: one.objective, detail: 'mission ends by then', path: `praxis-tasks?task=${encodeURIComponent(one.processId)}` })),
  ].sort((a, b) => Date.parse(a.at) - Date.parse(b.at));
  const days = new Map<string, Entry[]>();
  for (const entry of entries) days.set(day(entry.at), [...(days.get(day(entry.at)) ?? []), entry]);
  return [...days];
}
