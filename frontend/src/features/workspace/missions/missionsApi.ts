import { authenticatedRequest } from '../../../services/authenticatedRequest';

export type DepthName = 'recon' | 'deep' | 'campaign';
export const DEPTHS: readonly DepthName[] = ['recon', 'deep', 'campaign'];
export interface Depth { input_tokens: number | null; cost_usd: number | null; wall_seconds: number | null; subagents: number }
export interface MissionInput {
  name: string; type: 'string' | 'integer' | 'number' | 'boolean' | 'json'; description: string; required: boolean;
  default?: unknown; choices?: unknown[]; max_length?: number;
}
export interface Mission { name: string; version: string; description: string; command: string | null; inputs: MissionInput[]; depths: Partial<Record<DepthName, Depth>> }
export interface MissionPauseResult { process_id: string; attempt_id?: string; state: string; status: string; paused: boolean }
export interface MissionResumeResult { process_id: string; attempt_id?: string; state: string; status: string; resumed: boolean }

const MESSAGES: Record<string, string> = {
  techne_not_configured: 'This server is not connected to Techne.',
  techne_unavailable: 'Techne cannot be reached right now. Try again shortly.',
  praxis_not_configured: 'This server is not connected to Praxis.',
  praxis_unavailable: 'Praxis cannot be reached right now. Try again shortly.',
  unknown_mission: 'That mission is not installed any more.',
  missing_input: 'A required field is empty.',
  invalid_process_spec: 'Praxis refused the mission.',
  invalid_run_id: 'That mission run identifier is not valid.',
};

async function call<T>(init?: RequestInit, suffix = ''): Promise<T> {
  const response = await authenticatedRequest(`/api/missions${suffix}`, init);
  const answer = await response.json().catch(() => null) as { code?: string } | null;
  if (!response.ok || !answer) throw new Error(MESSAGES[answer?.code ?? ''] ?? `The mission was refused (${answer?.code ?? response.status}).`);
  return answer as T;
}

export const missionsApi = {
  list: () => call<{ configured?: boolean; missions?: Mission[] }>(),
  /** The key names one form, so that sending it again after a lost answer starts nothing twice. */
  start: (mission: string, depth: DepthName | null, inputs: Record<string, unknown>, key: string) => call<{ process_id: string }>({
    method: 'POST', headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key },
    body: JSON.stringify({ mission, ...(depth ? { depth } : {}), inputs }),
  }),
  /** Requests a turn-boundary pause (`harness_paused`) when the owning Context capsule is parked. */
  pause: (runId: string) => call<MissionPauseResult>({
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'harness_paused' }),
  }, `/${encodeURIComponent(runId)}/pause`),
  /** Requests resumption of a paused mission run when its Context capsule is resumed. */
  resume: (runId: string) => call<MissionResumeResult>({
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({}),
  }, `/${encodeURIComponent(runId)}/resume`),
};

/** `why is the sky blue --depth deep` */
export function readMissionText(rest: string): { ask: string; depth: DepthName | null } {
  const found = /(?:^|\s)--depth[ =](\w+)(?=\s|$)/.exec(rest);
  const depth = DEPTHS.find((one) => one === found?.[1]) ?? null;
  return { ask: (depth ? rest.replace(found![0], ' ') : rest).replace(/\s+/g, ' ').trim(), depth };
}

/** What a field holds, as the type that Techne expects. Throws with the reason if it is none. */
export function readInput(input: MissionInput, text: string): unknown {
  if (input.choices) return input.choices.find((one) => String(one) === text);
  if (input.type === 'string') return text;
  if (input.type === 'boolean') return text === 'true';
  if (input.type === 'json') {
    try { return JSON.parse(text); } catch { throw new Error(`${input.description}: this is no JSON.`); }
  }
  const number = Number(text);
  if (!Number.isFinite(number) || (input.type === 'integer' && !Number.isInteger(number))) throw new Error(`${input.description}: a ${input.type === 'integer' ? 'whole ' : ''}number, please.`);
  return number;
}
