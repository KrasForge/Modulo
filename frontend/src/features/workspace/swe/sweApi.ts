import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { TaskEnclave } from '../../praxis/praxisApi';
import type { Relation, Resource } from './schedule';

/** Client of /api/swe-governance. Names are those of the database. */
export const STAGES = ['framing', 'ready', 'in_progress', 'verifying', 'arbitration', 'merged'] as const;
export type Stage = typeof STAGES[number];
export const STAGE_NAMES: Record<Stage, string> = { framing: 'Framing', ready: 'Ready', in_progress: 'In progress', verifying: 'Verifying', arbitration: 'Arbitration', merged: 'Merged' };

export interface Clause { id: string; text: string }
export interface SwePackage {
  package_id: string; repo: string; mission_id: string | null; parent_id: string | null; wbs_code: string; title: string; pbs_component_ref: string;
  story_backbone_step: string; release_slice: string; preconditions: string; out_of_scope: string; design_note: string; open_questions: string[];
  acceptance_ears_json: Clause[]; hill_position_pct: number; wsjf_business_value: number; wsjf_time_criticality: number; wsjf_risk_reduction: number;
  pert_optimistic_min: number; pert_likely_min: number; pert_pessimistic_min: number; resource: Resource; expedite: boolean; milestone: boolean;
  change_capsule_id: string | null; pr_number: number | null; status: Stage; revision: number; created_at: string; updated_at: string;
}
export interface PdmLink { link_id: string; predecessor_id: string; successor_id: string; relation_type: Relation; lag_minutes: number }
export interface Transition { transition_id: number; package_id: string; from_status: Stage | null; to_status: Stage; override_reason: string | null; at: string }
export interface Snapshot { start: string; minutesPerDay: number; finish: number; packages: Record<string, { es: number; ef: number }>; chain: { id: string; duration: number }[]; projectBuffer: number }
export interface Baseline { baseline_id: string; label: string; snapshot_json: Snapshot; created_at: string }
export type RaidKind = 'risk' | 'assumption' | 'issue' | 'dependency';
export interface Raid {
  raid_id: string; raid_kind: RaidKind; title: string; likelihood_1_5: number | null; impact_1_5: number | null; mitigation_or_test: string; owner_daci_driver: string;
  due_at: string | null; status: 'open' | 'mitigated' | 'validated' | 'falsified' | 'closed'; history: { at: string; exposure: number }[]; updated_at: string;
}
export interface Daci { daci_id: string; topic: string; driver: string; approver_id: number; approver_kind: 'human'; contributors: string[]; informed: string[] }
export interface PostMortem {
  postmortem_id: string; kind: 'incident' | 'retro'; title: string; occurred_on: string; source_ref: string; whys: string[]; causes: Record<string, string[]>;
  regression_rule: string; status: 'open' | 'closed';
}
export interface Board {
  repos: string[]; wip: Partial<Record<Stage, number>>; packages: SwePackage[]; links: PdmLink[]; transitions: Transition[]; baselines: Baseline[]; raid: Raid[]; daci: Daci[]; postmortems: PostMortem[];
}
export interface Pull {
  number: number; title: string; url: string; head: string; base: string; sha: string; draft: boolean; created_at: string; merged_at: string | null; merge_sha: string | null;
  /** The pull request that this one took back; 0 when it does not say which. */
  reverts: number | null;
}
export interface Delivery { pulls: Pull[]; releases: { tag: string; at: string }[]; complete: boolean }
export interface ModuleGraph { commit: string; prefix: string; modules: { name: string; files: number }[]; edges: { from: number; to: number; count: number; example: string }[] }
export interface Requirement {
  key: string; text: string; source: 'repository' | 'package'; package_id?: string; trace_id?: string; design?: string; code: string[]; tests: string[];
  status: 'verified' | 'drift' | 'unverified' | 'unknown'; code_name?: 'ArtifactDrift' | 'UNVERIFIED_REQUIREMENT'; reasons: string[];
  verified_at?: string | null; verified_commit?: string | null; verified_checks?: string | null; verified_note?: string | null;
}
export interface Matrix { commit: string | null; source_problem: string | null; rows: Requirement[] }
export type Register = 'baselines' | 'raid' | 'daci' | 'postmortems' | 'traces' | 'packages' | 'links';
export interface Scope { enclave: TaskEnclave; repo: string }

const MESSAGES: Record<string, string> = {
  invalid_repository: 'Name a repository as owner/name.', repository_not_public: 'GitHub has no public repository with this name.',
  github_rate_limited: 'GitHub answers no more questions for now. It allows 60 an hour.', github_unavailable: 'GitHub cannot be reached right now.',
  github_unreadable: 'GitHub gave an answer that could not be read.', repository_too_large: 'The repository is too large to be read.',
  enclave_is_offline: 'For this enclave, nothing is asked on GitHub.', schedule_cycle: 'This link would close a circle in the schedule.',
  parent_cycle: 'A package cannot lie below itself.', changed_meanwhile: 'The package changed in the meantime. Try again.', not_found: 'This is no longer there.',
  package_is_uphill: 'The package is still uphill. Plan or research it first: write an acceptance clause, answer the open questions and move it over the crest.',
  wrong_enclave: 'The run has to stay in the enclave of the package.', checks_not_green: 'The checks of this commit are not green. Say why you confirm the requirement anyway.',
  reference_not_found: 'A reference is not in the repository.', UNVERIFIED_REQUIREMENT: 'The requirement needs code and a test first.', ArtifactDrift: 'Code or clauses changed after they were confirmed. Confirm them again before the export.',
  single_human_approver: 'Only you can be the approver.', exit_criteria_unmet: 'The package does not meet the exit criteria yet.',
};
const RULES: Record<string, string> = {
  swe_wbs_code: 'Another package has this code.', swe_raid_risk_has_score: 'A risk needs a likelihood and an impact.', swe_postmortem_ends_in_a_rule: 'Write down the rule or test that would have caught it before you close this.',
  swe_pdm_pair: 'These two packages are linked already.', swe_pdm_not_itself: 'A package cannot depend on itself.', swe_wbs_packages_wbs_code_check: 'A code looks like 1.2.1.',
  swe_wbs_mission: 'There is no such mission.', swe_wbs_packages_change_capsule_id_check: 'The name of a change has only small letters, digits and hyphens.',
};
/** What a package lacks for the next stage. */
export const criterion = (name: string) => ({
  spec_not_anchored: 'It has an acceptance clause, no open question, and is over the crest', no_pull_request: 'It names its pull request', no_checks: 'The pull request has checks',
  not_merged: 'The pull request is merged', wip_limit: 'The stage has room', repository_not_read: 'The repository can be read from this enclave',
}[name] ?? (name.startsWith('check:') ? `Check is green: ${name.slice(6)}` : MESSAGES[name] ?? name));

export class SweError extends Error {
  constructor(public readonly code: string, public readonly details: Record<string, unknown>) {
    super((code === 'invalid_record' ? RULES[String(details.rule)] ?? 'Check what you entered.' : MESSAGES[code]) ?? 'The server could not do this.');
  }
}

async function call<T>(path: string, scope: Partial<Scope>, method = 'GET', body?: unknown, more: Record<string, string> = {}): Promise<T> {
  const query = new URLSearchParams({ ...(scope.enclave && { enclave: scope.enclave }), ...(scope.repo && { repo: scope.repo }), ...more });
  const answer = await authenticatedRequest(`/api/swe-governance${path}?${query}`, { method, headers: { Accept: 'application/json', ...(body !== undefined && { 'Content-Type': 'application/json' }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
  if (!answer.ok) {
    const said = await answer.json().catch(() => ({})) as Record<string, unknown>;
    throw new SweError(typeof said.code === 'string' ? said.code : `http_${answer.status}`, said);
  }
  return (answer.status === 204 ? undefined : await answer.json()) as T;
}

export const sweApi = {
  board: (scope: Scope) => call<Board>('/board', scope),
  savePackage: (scope: Scope, id: string, body: Partial<SwePackage>) => call<SwePackage>(`/packages/${id}`, scope, 'PUT', body),
  move: (scope: Scope, id: string, to: Stage, reason?: string) => call<SwePackage>(`/packages/${id}/move`, scope, 'POST', { to, reason }),
  saveLink: (scope: Scope, id: string, body: Partial<PdmLink>) => call<PdmLink>(`/links/${id}`, scope, 'PUT', body),
  save: (scope: Scope, register: Register, id: string, body: unknown) => call<unknown>(`/registers/${register}/${id}`, scope, 'PUT', body),
  remove: (scope: Scope, register: Register, id: string) => call<void>(`/registers/${register}/${id}`, scope, 'DELETE'),
  delivery: (scope: Scope) => call<Delivery>('/delivery', scope),
  checks: (scope: Scope, sha: string) => call<Record<string, string>>('/checks', scope, 'GET', undefined, { sha }),
  modules: (scope: Scope, prefix: string) => call<ModuleGraph>('/modules', scope, 'GET', undefined, { prefix }),
  rtm: (scope: Scope) => call<Matrix>('/rtm', scope),
  confirm: (scope: Scope, key: string, note?: string) => call<Requirement>('/rtm/confirm', scope, 'POST', { key, note }),
  exportRtm: (scope: Scope) => call<Matrix>('/rtm/export', scope),
};
