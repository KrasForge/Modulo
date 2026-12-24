import { authenticatedRequest } from '../../../services/authenticatedRequest';

/** The state of a git working copy, read by Techne on the machine where it is (`techne.worktree-v1`). */
export interface WorktreeState {
  schema: 'techne.worktree-v1';
  repository: string;
  branch: string | null;
  commit: string | null;
  changes: { path: string; mode: string | null; sha256: string | null; staged?: string | null }[];
  changes_sha256: string;
  next_verification: string;
}

export interface Difference { kind: string; path?: string; change?: string; parked?: string | null; now?: string | null; detail?: string }
export interface Comparison { same: boolean; differences: Difference[]; now: WorktreeState; next_verification: string }

/** One record of the account holds all contexts and may have 1 MB. */
const MOST_CHARS = 100_000;

const MESSAGES: Record<string, string> = {
  repository_not_configured: 'Techne does not know a working copy of that name.',
  not_a_working_copy: 'The configured folder is no git working copy.',
  worktree_is_changing: 'The working copy kept changing while it was read.',
  too_many_changes: 'There are too many uncommitted changes to record.',
  WorktreesNotConfigured: 'This server is not connected to the working copies of this account.',
};

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await authenticatedRequest(`/api/capsules${path}`, body === undefined ? {}
    : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => null) as { error?: string } | null;
  if (!response.ok || !answer) throw new Error(MESSAGES[answer?.error ?? ''] ?? 'Techne did not answer.');
  return answer as T;
}

export const capsules = {
  available: () => call<{ worktrees?: boolean }>('').then((status) => status.worktrees === true, () => false),
  async record(repository: string, nextVerification: string): Promise<WorktreeState> {
    const state = await call<WorktreeState>('/state', { repository, nextVerification });
    if (JSON.stringify(state).length > MOST_CHARS) throw new Error(MESSAGES.too_many_changes);
    return state;
  },
  compare: (state: WorktreeState) => call<Comparison>('/comparison', state),
};

/** One line for each difference. */
export function describeDifference(one: Difference): string {
  switch (one.kind) {
    case 'branch': return `Branch ${one.parked ?? 'none'} is now ${one.now ?? 'none'}`;
    case 'commit': return `Commit ${one.parked?.slice(0, 10) ?? 'none'} is now ${one.now?.slice(0, 10) ?? 'none'}`;
    case 'committed': return `${one.path}: differs between the two commits`;
    case 'file': return `${one.path}: ${one.change === 'new' ? 'changed since, was unchanged' : one.change === 'gone' ? 'the uncommitted change is gone' : 'changed again'}`;
    default: return one.detail ?? one.kind;
  }
}
