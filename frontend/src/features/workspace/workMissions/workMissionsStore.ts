/**
 * Modulo Work & Missions v2.0 Full-Stack API Client & Bidirectional Store Sync (`PR #164`).
 *
 * Bridges `/api/work-missions/*` (PostgreSQL RLS + opaque cross-enclave envelopes) with:
 * - Hub #1 `useParaStore` (`Time & Tasks`) bidirectional task sync
 * - `#034` `useFocusSessions` logged focus-minutes sync
 * - `#032` / `#191` CalDAV hard calendar blocks (`usePlannerCalendars`)
 * - Debounced (`800 ms`) vault Markdown round-trip (`missions/<mission_id>-<slug>.md`)
 */

import { authenticatedRequest } from '../../../services/authenticatedRequest';
import type { ParaData, ParaTask, Priority as ParaPriority } from '../para';
import { isoDay, newParaId } from '../para';
import type { PlannerEvent } from '../plannerCalendarEvents';
import {
  ENCLAVE_PROFILES,
  type CustodyEnclave,
  type HumanTaskItem,
  type LineSteeringComment,
  type MissionEntityV1,
  type MissionResourceBindings,
  type OpaqueCapacityEnvelope,
  type WorkMissionsStateV1,
  type WorkflowRunState,
} from './workMissionsModel';

export interface ServerBootstrapPayload {
  active_enclave: CustodyEnclave;
  max_concurrent_epics: number;
  missions: Array<{
    mission_id: string;
    custody_tier: CustodyEnclave;
    tlp: MissionEntityV1['tlp'];
    title: string;
    status: MissionEntityV1['status'];
    wip_slot: number | null;
    blueprint_id?: string;
    okr_parent_link?: string;
    weekly_hours_target: number;
    target_date?: string;
    resource_bindings?: MissionResourceBindings;
    pinned_tool_ids?: string[];
    chora_forecast?: Partial<MissionEntityV1['chora_forecast']>;
    charter_markdown?: string;
    revision: number;
  }>;
  tasks: Array<{
    task_id: string;
    mission_id: string;
    custody_tier: CustodyEnclave;
    kind: 'human_task' | 'system_gate';
    title: string;
    start_hhmm: string;
    duration_min: number;
    priority: number;
    energy: string;
    completed: boolean;
    is_hard_commitment: boolean;
    deferred_next_cycle: boolean;
    para_task_id?: string | null;
    logged_minutes: number;
    revision: number;
  }>;
  opaque_envelopes: Array<{
    slot_hmac: string;
    kind: 'foreign_wip_slot' | 'foreign_timeblock';
    custody_tier: CustodyEnclave;
    wip_slot: number | null;
    start_hhmm: string;
    duration_min: number;
    weekly_hours: number;
    is_hard_commitment: boolean;
  }>;
  workflow_runs: WorkflowRunState[];
}

export interface ServerScheduleSolveResult {
  status: 'SAT' | 'UNSAT';
  slack_hours: number;
  conflict_count: number;
  unsat_core_atoms: string[];
  ranked_blocker_ids: string[];
  chora_forecast: {
    receipt_ref: string;
    p50_date: string;
    p80_date: string;
    p95_date: string;
  };
  solver_engine: string;
}

export interface ServerGateSteerResult {
  gate_id: string;
  action: 'sign' | 'request_changes';
  status: 'SIGNED' | 'REVISION_REQUESTED';
  receipt_hash?: string | null;
  merkle_root?: string | null;
  resumed_run_id?: string | null;
  comment_count: number;
  summary: string;
}

export const workMissionsApi = {
  async bootstrap(enclave: CustodyEnclave): Promise<ServerBootstrapPayload | null> {
    try {
      const resp = await authenticatedRequest(
        `/api/work-missions/bootstrap?enclave=${encodeURIComponent(enclave)}`,
        { headers: { Accept: 'application/json' } },
      );
      if (!resp.ok) return null;
      return (await resp.json()) as ServerBootstrapPayload;
    } catch {
      return null;
    }
  },

  async upsertMission(
    mission: MissionEntityV1,
    opts?: { swapOutSlot?: number; maxConcurrentEpics?: number },
  ): Promise<{ revision: number } | null> {
    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      };
      if (mission.revision) headers['If-Match'] = String(mission.revision);
      const resp = await authenticatedRequest('/api/work-missions/missions', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          mission_id: mission.mission_id,
          custody_tier: mission.custody_tier,
          tlp: mission.tlp,
          title: mission.title,
          status: mission.status,
          wip_slot: mission.wip_slot,
          swap_out_slot: opts?.swapOutSlot,
          max_concurrent_epics: opts?.maxConcurrentEpics,
          blueprint_id: mission.blueprint_id ?? 'custom',
          okr_parent_link: mission.okr_parent,
          weekly_hours_target: mission.weekly_hours_target,
          target_date: /^\d{4}-\d{2}-\d{2}$/.test(mission.target_date) ? mission.target_date : undefined,
          resource_bindings: mission.resource_bindings ?? {},
          pinned_tool_ids: mission.pinned_tool_ids ?? [],
          chora_forecast: mission.chora_forecast,
          charter_markdown: mission.charter_markdown,
        }),
      });
      if (!resp.ok) return null;
      return (await resp.json()) as { revision: number };
    } catch {
      return null;
    }
  },

  async upsertTask(task: HumanTaskItem): Promise<boolean> {
    try {
      const resp = await authenticatedRequest('/api/work-missions/tasks', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          task_id: task.id,
          mission_id: task.mission_id,
          custody_tier: task.custody_tier,
          kind: 'human_task',
          title: task.title,
          start_hhmm: task.start_hhmm,
          duration_min: task.duration_min,
          priority: task.priority,
          energy: task.energy,
          completed: task.completed,
          is_hard_commitment: !task.is_soft_commitment,
          deferred_next_cycle: Boolean(task.deferred_next_cycle),
          para_task_id: task.para_task_id ?? null,
          logged_minutes: task.logged_minutes,
          payload: { subtasks: task.subtasks ?? [], workflow_hint: task.workflow_hint ?? null },
        }),
      });
      return resp.ok;
    } catch {
      return false;
    }
  },

  async solveSchedule(
    state: WorkMissionsStateV1,
    calendarEvents: readonly PlannerEvent[] = [],
  ): Promise<ServerScheduleSolveResult | null> {
    try {
      const enclaveTasks = state.human_tasks.filter(
        (t) => t.custody_tier === state.active_enclave && !t.completed && !t.deferred_next_cycle,
      );
      const plannedDeepHours =
        enclaveTasks.reduce((sum, t) => sum + t.duration_min, 0) / 60;
      const blockers = state.reviewer_gates
        .filter((g) => g.custody_tier === state.active_enclave && g.status === 'PENDING')
        .map((g) => ({
          item_id: g.id,
          title: g.title,
          domain: g.pack,
          priority: g.priority,
          deadline_hours: g.deadline_hours,
          estimated_hours: g.estimated_review_min / 60,
          downstream_praxis_blocked_count: g.downstream_praxis_blocked_count,
          blocked_by: g.blocked_by,
          hard_deadline: g.hard_deadline,
        }));
      const resp = await authenticatedRequest('/api/work-missions/schedule/solve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          active_enclave: state.active_enclave,
          sleep_floor_hours: state.sleep_floor_hours,
          deep_work_daily_ceiling_hours: state.deep_work_daily_ceiling_hours,
          planned_deep_hours: plannedDeepHours,
          calendar_blocks: calendarEvents
            .filter((e) => !e.allDay && e.start)
            .map((e) => ({
              title: e.title,
              start_hhmm: e.start!,
              duration_min: 60,
              is_hard: true,
            })),
          blockers,
        }),
      });
      if (!resp.ok) return null;
      return (await resp.json()) as ServerScheduleSolveResult;
    } catch {
      return null;
    }
  },

  async dispatchWorkflow(payload: {
    mission_id: string;
    task_id?: string;
    custody_tier: CustodyEnclave;
    workflow: string;
    tier: '1' | '2' | '3';
    prompt: string;
    resource_bindings?: MissionResourceBindings;
  }): Promise<WorkflowRunState | null> {
    try {
      const resp = await authenticatedRequest('/api/work-missions/workflows/dispatch', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!resp.ok) return null;
      return (await resp.json()) as WorkflowRunState;
    } catch {
      return null;
    }
  },

  async controlWorkflow(
    runId: string,
    action: 'pause' | 'resume' | 'retry_failed_node' | 'abort_and_bundle',
    nodeId?: string,
  ): Promise<WorkflowRunState | null> {
    try {
      const resp = await authenticatedRequest(
        `/api/work-missions/workflows/${encodeURIComponent(runId)}/control`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({ action, node_id: nodeId }),
        },
      );
      if (!resp.ok) return null;
      return (await resp.json()) as WorkflowRunState;
    } catch {
      return null;
    }
  },

  async steerGate(
    gateId: string,
    payload: {
      action: 'sign' | 'request_changes';
      pack?: string;
      gate_plugin_id?: string;
      artifact_ref?: string;
      artifact_sha256?: string;
      current_artifact_sha256?: string;
      rationale?: string;
      tlp?: string;
      enclave?: CustodyEnclave;
      run_id?: string;
      line_comments?: LineSteeringComment[];
    },
  ): Promise<{ ok: boolean; status: number; data?: ServerGateSteerResult }> {
    try {
      const resp = await authenticatedRequest(
        `/api/work-missions/gates/${encodeURIComponent(gateId)}/steer`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify({
            ...payload,
            line_comments: payload.line_comments?.map((c) => ({
              file: c.file,
              line: c.line,
              comment: c.comment,
            })),
          }),
        },
      );
      if (!resp.ok) return { ok: false, status: resp.status };
      return { ok: true, status: resp.status, data: (await resp.json()) as ServerGateSteerResult };
    } catch {
      return { ok: false, status: 0 };
    }
  },
};

// ---------------------------------------------------------------------------
// Bidirectional Sync Helpers: Work & Missions <-> Hub #1 `useParaStore`
// ---------------------------------------------------------------------------

function toParaPriority(p: 1 | 2 | 3 | 4): ParaPriority {
  return `P${p}` as ParaPriority;
}

/**
 * Mirrors a Work & Missions human task into Hub #1 (`Time & Tasks` / `useParaStore`)
 * via stable `externalRefs` (`work-missions/human_task/<id>`), so creating, toggling,
 * or editing a task in `Overview` immediately updates `Time & Tasks`.
 */
export function syncHumanTaskIntoPara(para: ParaData, task: HumanTaskItem): ParaData {
  const existingIdx = para.tasks.findIndex(
    (t) =>
      t.id === task.para_task_id ||
      t.externalRefs?.some(
        (ref) => ref.pluginId === 'work-missions' && ref.entityId === task.id,
      ),
  );
  const nextStatus = task.completed ? 'Done' : task.unscheduled ? 'Next' : 'Scheduled';
  const mapped: ParaTask = {
    id: existingIdx >= 0 ? para.tasks[existingIdx].id : task.para_task_id ?? newParaId('task'),
    title: task.title,
    status: nextStatus,
    priority: toParaPriority(task.priority),
    energy: task.energy === 'Deep' ? 'High' : task.energy,
    estimatedMinutes: task.duration_min,
    doDate: isoDay(),
    tags: [task.mission_id, ENCLAVE_PROFILES[task.custody_tier].shortTag.toLowerCase()],
    externalRefs: [
      { pluginId: 'work-missions', entityType: 'human_task', entityId: task.id },
    ],
  };

  if (existingIdx >= 0) {
    const nextTasks = [...para.tasks];
    nextTasks[existingIdx] = { ...para.tasks[existingIdx], ...mapped };
    return { ...para, tasks: nextTasks };
  }
  return { ...para, tasks: [mapped, ...para.tasks] };
}

/**
 * Projects server-returned opaque foreign envelopes into `OpaqueCapacityEnvelope[]`
 * when server bootstrap is active (`UI-INV-04`, `SAB-UI-02-SERVER`).
 */
export function serverEnvelopesToCapacityBlocks(
  envelopes: ServerBootstrapPayload['opaque_envelopes'],
): OpaqueCapacityEnvelope[] {
  return envelopes
    .filter((e) => e.kind === 'foreign_timeblock')
    .map((e) => ({
      kind: 'opaque_enclave_block' as const,
      slot_hmac: e.slot_hmac,
      start_hhmm: e.start_hhmm || '14:00',
      end_hhmm: e.start_hhmm || '15:00',
      duration_min: e.duration_min || 60,
      custody_tier: e.custody_tier,
      tlp: ENCLAVE_PROFILES[e.custody_tier]?.defaultTlp ?? 'TLP:RED',
      energy_band: 'Medium',
      is_hard_commitment: e.is_hard_commitment,
    }));
}
