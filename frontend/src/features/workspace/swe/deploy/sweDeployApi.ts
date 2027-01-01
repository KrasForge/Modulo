import { authenticatedRequest } from '../../../../services/authenticatedRequest';
import type { TaskEnclave } from '../../../praxis/praxisApi';

export type WaveHandoffMode = 'manual_gate' | 'auto_on_green';
export type DeployPool = 'auto' | 'claude' | 'codex' | 'gemini' | 'local_llama';
export type SteerAction =
  | 'inject_note'
  | 'pause'
  | 'resume'
  | 'retry_verify'
  | 'abort_and_bundle'
  | 'request_changes'
  | 'sign_arbitration';

export interface BlockedPackage {
  package_id: string;
  wbs_code: string;
  title: string;
  hill_position_pct: number;
  component: string;
  reasons: ('uphill' | 'missing_ears' | 'open_questions' | 'dsm_cycle' | string)[];
  cycle_modules: string[];
}

export interface PlannedCell {
  package_id: string;
  wbs_code: string;
  title: string;
  wave_index: number;
  wsjf: number;
  expedite: boolean;
  component: string;
  predicted_files: string[];
  worktree_branch: string;
  parent_branch: string;
  stacked_after_wbs: string[];
  dependency_wbs: string[];
}

export interface CompiledWave {
  wave_index: number;
  label: string;
  cells: PlannedCell[];
}

export interface PreflightDeployPlan {
  plan_id: string;
  repo: string;
  enclave: TaskEnclave;
  base_commit_sha: string;
  capsule_sha256: string;
  max_active_worktrees: number;
  cloud_pools_locked: boolean;
  recommended_pool: DeployPool;
  quota_floor_pct: number;
  quota_parked_expected: boolean;
  quota: {
    pools?: { id?: string; name?: string; remaining_pct?: number; used_pct?: number; state?: string; paused?: boolean }[];
  } | null;
  ready_count: number;
  blocked_count: number;
  waves: CompiledWave[];
  held_back: BlockedPackage[];
  dsm_cycles: string[][];
}

export interface SteeringNote {
  at: string;
  action: SteerAction;
  note: string;
}

export interface DeploymentCell {
  cell_id: string;
  deployment_id: string;
  package_id: string;
  wbs_code: string;
  package_title: string;
  wave_index: number;
  worktree_branch: string;
  parent_branch: string;
  predicted_files_json: string[];
  praxis_process_id: string | null;
  pool_assigned: string;
  current_stage?: string | null;
  mutant_kill_pct?: number | null;
  diff_sha256?: string | null;
  arbitration_receipt_id?: string | null;
  parked_until_utc?: string | null;
  status: 'queued' | 'running' | 'verifying' | 'pr_ready' | 'merged' | 'quota_parked' | 'paused' | 'failed' | 'aborted';
  pr_number: number | null;
  steering_notes_json: SteeringNote[];
  started_at: string | null;
  finished_at: string | null;
  updated_at: string;
}

export interface DeploymentRun {
  deployment_id: string;
  repo: string;
  plan_id: string;
  base_commit_sha: string;
  capsule_sha256: string;
  approval_receipt_id: string;
  approval_signature: string;
  wave_handoff_mode: WaveHandoffMode;
  selected_pool: string;
  max_active_worktrees: number;
  max_turns?: number;
  run_basanos_reaudit?: boolean;
  status: 'compiled' | 'running' | 'paused' | 'quota_parked' | 'completed' | 'aborted';
  current_wave_index: number;
  wave_plan_json: CompiledWave[];
  cells: DeploymentCell[];
  created_at: string;
  updated_at: string;
}

export interface DeploymentListResponse {
  repo: string;
  enclave: TaskEnclave;
  cloud_pools_locked: boolean;
  runs: DeploymentRun[];
  active_run_count: number;
  active_worktrees: number;
}

export interface LaunchDeployInput {
  enclave: TaskEnclave;
  repo: string;
  releaseSlice?: string;
  packageIds?: string[];
  maxWorktrees?: number;
  expectedCapsuleSha256: string;
  expectedBaseCommitSha: string;
  pool: DeployPool;
  waveHandoffMode: WaveHandoffMode;
  approvalNote?: string;
  maxTurns?: number;
  runBasanosReaudit?: boolean;
}

const DEPLOY_MESSAGES: Record<string, string> = {
  ArtifactDrift: 'Plan or repository HEAD changed after preflight. Re-compile preflight before signing.',
  UPHILL_OR_CYCLIC_PACKAGE_BLOCKED: 'One or more packages are uphill, missing EARS clauses, or part of an unresolved DSM cycle.',
  CUSTODY_EGRESS_DENIED: 'This TLP:RED enclave cannot route work to cloud model pools. Use local_llama.',
  unknown_enclave: 'Unknown enclave.',
  unknown_pool: 'Unknown execution pool.',
  invalid_wave_handoff_mode: 'Unknown wave handoff mode.',
  unknown_steer_action: 'Unknown steering action.',
  not_found: 'Deployment or cell was not found.',
};

export class SweDeployError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    public readonly details: Record<string, unknown>,
  ) {
    super(DEPLOY_MESSAGES[code] ?? 'Could not complete wave deployment request.');
  }
}

async function requestDeploy<T>(path: string, init: RequestInit = {}): Promise<T> {
  const response = await authenticatedRequest(path, {
    ...init,
    headers: {
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers as Record<string, string> | undefined),
    },
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as Record<string, unknown>;
    throw new SweDeployError(response.status, String(body.code ?? 'server_error'), body);
  }
  return (await response.json()) as T;
}

export const sweDeployApi = {
  list(enclave: TaskEnclave, repo: string): Promise<DeploymentListResponse> {
    const q = new URLSearchParams({ enclave, repo });
    return requestDeploy(`/api/swe-governance/deployments?${q.toString()}`);
  },
  preflight(input: {
    enclave: TaskEnclave;
    repo: string;
    releaseSlice?: string;
    packageIds?: string[];
    maxWorktrees?: number;
  }): Promise<PreflightDeployPlan> {
    return requestDeploy('/api/swe-governance/deployments/preflight', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  launch(input: LaunchDeployInput): Promise<DeploymentRun> {
    return requestDeploy('/api/swe-governance/deployments/launch', {
      method: 'POST',
      body: JSON.stringify(input),
    });
  },
  steer(deploymentId: string, cellId: string, enclave: TaskEnclave, action: SteerAction, note = ''): Promise<DeploymentRun> {
    return requestDeploy(`/api/swe-governance/deployments/${deploymentId}/cells/${cellId}/steer`, {
      method: 'POST',
      body: JSON.stringify({ enclave, action, note }),
    });
  },
  setHandoff(deploymentId: string, enclave: TaskEnclave, mode: WaveHandoffMode): Promise<DeploymentRun> {
    const q = new URLSearchParams({ enclave, mode });
    return requestDeploy(`/api/swe-governance/deployments/${deploymentId}/handoff?${q.toString()}`, { method: 'POST' });
  },
  advanceWave(deploymentId: string, enclave: TaskEnclave): Promise<DeploymentRun> {
    const q = new URLSearchParams({ enclave });
    return requestDeploy(`/api/swe-governance/deployments/${deploymentId}/advance-wave?${q.toString()}`, {
      method: 'POST',
    });
  },
};
