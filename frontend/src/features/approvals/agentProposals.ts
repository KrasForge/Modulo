import { authenticatedRequest } from '../../services/authenticatedRequest';

/**
 * Changes an agent proposed through tools/modulo_mcp (MODULO-03). They live in the owner's
 * agent-proposals namespace and change nothing until the owner applies them; applying writes
 * only if the target is still at `baseVersion`, otherwise the proposal becomes a conflict.
 */
export type ProposalKind = 'note_create' | 'note_update' | 'record_create' | 'record_put' | 'record_append' | 'task_status';
export type ProposalStatus = 'pending' | 'applying' | 'applied' | 'rejected' | 'conflict';

export interface AgentProposal {
  id: string;
  kind: ProposalKind;
  target: Record<string, unknown>;
  baseVersion?: number;
  payload: Record<string, unknown>;
  summary: string;
  agent: string;
  status: ProposalStatus;
  createdAt: string;
  decidedAt?: string;
  outcome?: { reason?: string; noteId?: number; version?: number };
}

export const PROPOSAL_NAMESPACE = 'agent-proposals';

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedRequest(`/api/agent-proposals${path}`, {
    ...init,
    headers: { Accept: 'application/json', ...(init.body ? { 'Content-Type': 'application/json' } : {}), ...init.headers },
  });
  if (!response.ok) {
    const body = await response.json().catch(() => ({})) as { message?: string; error?: string };
    throw new Error(body.message || body.error || `Request failed (${response.status})`);
  }
  return response.json() as Promise<T>;
}

export const agentProposals = {
  pending: () => call<{ proposals: AgentProposal[] }>('?status=pending').then(result => result.proposals),
  apply: (id: string) => call<AgentProposal>(`/${encodeURIComponent(id)}/apply`, { method: 'POST' }),
  reject: (id: string, reason: string) =>
    call<AgentProposal>(`/${encodeURIComponent(id)}/reject`, { method: 'POST', body: JSON.stringify({ reason }) }),
};

const KIND_LABEL: Record<ProposalKind, string> = {
  note_create: 'New note', note_update: 'Note edit', record_create: 'New record', record_put: 'Record replacement',
  record_append: 'Record entry', task_status: 'Task status',
};

/** One line naming what the proposal would change. */
export function describeTarget(proposal: AgentProposal): string {
  const target = proposal.target;
  switch (proposal.kind) {
    case 'note_create': return `${KIND_LABEL.note_create}: ${String(proposal.payload.title ?? '')}`;
    case 'note_update': return `${KIND_LABEL.note_update}: note ${String(target.noteId)} (version ${proposal.baseVersion})`;
    case 'task_status': return `${KIND_LABEL.task_status}: ${String(target.taskId)} → ${String(proposal.payload.status)}`;
    default: return `${KIND_LABEL[proposal.kind]}: ${String(target.namespace)}/${String(target.key)}${proposal.kind === 'record_create' ? '' : ` (version ${proposal.baseVersion})`}`;
  }
}
