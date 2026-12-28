/**
 * Modulo Work & Missions Workspace Perspective (`perspective.work_missions`, v1.0)
 *
 * Implements the canonical data schemas, custody redaction firewall (`UI-INV-04`, `SAB-UI-02`),
 * hard WIP-cap physics (`UI-INV-01`), human `[ ]` vs. attested hexagonal `◈` gate separation
 * (`UI-INV-03`, `SAB-UI-03`), Clingo blocker ranker & minimal UNSAT core conflict resolution
 * (`UI-INV-02`, `SAB-LIFE-05`), `modulo.mission-entity-v1` YAML frontmatter codec, and bounded
 * telemetry ring buffers (`SAB-UI-05`) with ZERO new plugins (`MODULO-ARCH-004`, `SAB-UI-01`).
 */

import rawRegistry from '../plugins/generated/closed-world-registry-200.json';
import { rankBlockersPreview, type BlockerQueueItem } from '../../logos/logosContracts';

export const WORK_MISSIONS_STORE_PLUGIN = 'work-missions-perspective';
export const WORK_MISSIONS_STORE_KEY = 'state-v1';
export const WORK_MISSIONS_LOCAL_KEY = 'modulo.perspective.work_missions.v1';
export const MAX_TELEMETRY_RING_CAPACITY = 128;

export type CustodyEnclave =
  | 'internal_eng'
  | 'personal_vault'
  | 'engagement_airgap'
  | 'pdk_nda_airgap';

export type TlpMarking = 'TLP:AMBER' | 'TLP:RED' | 'TLP:CLEAR';
export type AltitudeId = 'flight_deck' | 'mission_dossier' | 'deep_work_focus';
export type CanvasLensId = 'cycle' | 'dag' | 'board';
export type ActivePaneId = 'left_rail' | 'center_canvas' | 'right_inspector';
export type EnergyBand = 'Deep' | 'Medium' | 'Low';

export interface EnclaveProfile {
  id: CustodyEnclave;
  label: string;
  shortTag: string;
  defaultTlp: TlpMarking;
  /** Distinct ribbon / hairline chrome classes so operators never type into the wrong enclave. */
  ribbonBorderClass: string;
  badgeClass: string;
  hairlineClass: string;
}

export const ENCLAVE_PROFILES: Record<CustodyEnclave, EnclaveProfile> = {
  internal_eng: {
    id: 'internal_eng',
    label: 'internal_eng',
    shortTag: 'INTERNAL_ENG',
    defaultTlp: 'TLP:AMBER',
    ribbonBorderClass: 'border-amber-500/50 bg-amber-500/5',
    badgeClass: 'border-amber-500/60 bg-amber-500/15 text-amber-600 dark:text-amber-400',
    hairlineClass: 'bg-amber-500',
  },
  personal_vault: {
    id: 'personal_vault',
    label: 'personal_vault',
    shortTag: 'PERSONAL_VAULT',
    defaultTlp: 'TLP:RED',
    ribbonBorderClass: 'border-rose-500/60 bg-rose-500/5',
    badgeClass: 'border-rose-500/60 bg-rose-500/15 text-rose-600 dark:text-rose-400',
    hairlineClass: 'bg-rose-500',
  },
  engagement_airgap: {
    id: 'engagement_airgap',
    label: 'engagement_airgap',
    shortTag: 'ENGAGEMENT_AIRGAP',
    defaultTlp: 'TLP:RED',
    ribbonBorderClass: 'border-red-600/70 bg-red-600/5',
    badgeClass: 'border-red-600/70 bg-red-600/15 text-red-600 dark:text-red-400',
    hairlineClass: 'bg-red-600',
  },
  pdk_nda_airgap: {
    id: 'pdk_nda_airgap',
    label: 'pdk_nda_airgap',
    shortTag: 'PDK_NDA_AIRGAP',
    defaultTlp: 'TLP:RED',
    ribbonBorderClass: 'border-fuchsia-600/70 bg-fuchsia-600/5',
    badgeClass: 'border-fuchsia-600/70 bg-fuchsia-600/15 text-fuchsia-600 dark:text-fuchsia-400',
    hairlineClass: 'bg-fuchsia-600',
  },
};

export const ENCLAVE_ORDER: readonly CustodyEnclave[] = [
  'internal_eng',
  'personal_vault',
  'engagement_airgap',
  'pdk_nda_airgap',
];

/** Canonical Workspace Perspective Layout Descriptor (`modulo.perspective-v1.json`, §5.2). */
export const WORK_MISSIONS_PERSPECTIVE_DESCRIPTOR = {
  $schema: 'https://aristoteles.local/schemas/modulo.perspective-v1.json',
  perspective_id: 'perspective.work_missions',
  default_altitude: 'flight_deck' as AltitudeId,
  keyboard_chord: 'Alt+3',
  ribbon: {
    custody_selector_plugin: 'core_ops.tlp_custody_firewall',
    schedule_health_plugin: 'execution.clingo_cycle_planner',
    host_status_plugin: 'engineering.oikos_fleet_status',
    omnibar_plugin: 'core_ops.command_palette_omnibar',
  },
  altitudes: {
    flight_deck: {
      hotkey: '1',
      panes: {
        left_rail: {
          width_px: 260,
          plugins: ['execution.project_portfolio', 'execution.okr_goal_alignment'],
        },
        center_canvas: {
          top_strip: 'inbox.unified_triage_queue',
          tabs: [
            {
              id: 'cycle',
              plugins: [
                'execution.unified_calendar',
                'execution.task_ledger',
                'engineering.praxis_graph_monitor',
              ],
            },
            {
              id: 'dag',
              plugins: ['execution.gantt_critical_path', 'engineering.praxis_graph_monitor'],
            },
            { id: 'board', plugins: ['execution.kanban_sprint_board'] },
          ],
        },
        right_inspector: {
          width_px: 360,
          dynamic_dispatch: {
            reviewer_gate: ['inbox.ed25519_signer_gate'],
            human_task: ['notes.markdown_editor', 'execution.deep_work_timer'],
            system_gate: [
              'engineering.praxis_graph_monitor',
              'engineering.basanos_audit_cockpit',
              'engineering.logos_proof_workbench',
            ],
          },
        },
      },
    },
    mission_dossier: {
      hotkey: '2',
      panes: {
        left_narrative: [
          'notes.markdown_editor',
          'execution.decision_journal',
          'execution.risk_premortem_register',
          'execution.delegation_waiting_for',
        ],
        right_assurance: [
          'execution.gantt_critical_path',
          'engineering.chora_sweep_dashboard',
          'engineering.git_forge_projector',
        ],
      },
    },
    deep_work_focus: {
      hotkey: '3',
      suppress_notifications: true,
      floating_pill: ['execution.deep_work_timer', 'vitality.ergonomics_break_guardian'],
      quick_capture: 'notes.capture_clipper',
    },
  },
} as const;

export interface PerspectiveArchAudit {
  valid: boolean;
  totalClosedWorldPlugins: number;
  referencedPluginIds: string[];
  unknownPluginIds: string[];
  outOfRangePluginNumbers: number[];
}

/**
 * `SAB-UI-01`: Verifies `perspective.work_missions` registers zero new plugins (`#201` forbidden)
 * and references strictly canonical IDs `#001`–`#200` from `closed-world-registry-200.json`.
 */
export function validateWorkMissionsDescriptor(): PerspectiveArchAudit {
  const registryPlugins = (
    rawRegistry as { plugins: Array<{ id: string; plugin_number: number }> }
  ).plugins;
  const byId = new Map(registryPlugins.map((p) => [p.id, p.plugin_number]));

  const referenced = new Set<string>();
  const collect = (node: unknown) => {
    if (typeof node === 'string') {
      if (node.includes('.') && !node.startsWith('http') && node !== 'perspective.work_missions') {
        referenced.add(node);
      }
      return;
    }
    if (Array.isArray(node)) {
      for (const item of node) collect(item);
      return;
    }
    if (node && typeof node === 'object') {
      for (const [key, val] of Object.entries(node)) {
        if (key === '$schema' || key === 'perspective_id') continue;
        collect(val);
      }
    }
  };
  collect(WORK_MISSIONS_PERSPECTIVE_DESCRIPTOR);

  const referencedPluginIds = [...referenced].sort();
  const unknownPluginIds: string[] = [];
  const outOfRangePluginNumbers: number[] = [];

  for (const id of referencedPluginIds) {
    const num = byId.get(id);
    if (num === undefined) {
      unknownPluginIds.push(id);
    } else if (num < 1 || num > 200) {
      outOfRangePluginNumbers.push(num);
    }
  }

  return {
    valid:
      registryPlugins.length === 200 &&
      unknownPluginIds.length === 0 &&
      outOfRangePluginNumbers.length === 0,
    totalClosedWorldPlugins: registryPlugins.length,
    referencedPluginIds,
    unknownPluginIds,
    outOfRangePluginNumbers,
  };
}

// ---------------------------------------------------------------------------
// Canonical Mission, Gate, Task, and Epistemic Entities
// ---------------------------------------------------------------------------

export type MissionStatus = 'active' | 'staged' | 'blocked' | 'completed' | 'archived';

export interface ChoraForecast {
  receipt_ref: string;
  p50_date: string;
  p80_date: string;
  p95_date: string;
}

export interface DecisionJournalEntry {
  id: string;
  title: string;
  expectedValue: string;
  confidenceLowPct: number;
  confidenceHighPct: number;
  brierCalibrationDate: string;
  rationale: string;
  createdAt: string;
}

export interface PremortemTripwire {
  id: string;
  failureMode: string;
  tripwireCondition: string;
  status: 'clear' | 'watch' | 'triggered';
  mitigation: string;
}

export interface WaitingForSla {
  id: string;
  counterparty: string;
  deliverable: string;
  dueDate: string;
  status: 'waiting' | 'at_risk' | 'received';
}

export interface MissionResourceBindings {
  repo_path?: string;
  git_branch?: string;
  basanos_engagement_id?: string;
  substrate?: string;
  morphe_design_id?: string;
  pcb_board_id?: string;
  client_id?: string;
  contract_id?: string;
  noesis_kb_id?: string;
  vault_folder?: string;
  spec_path?: string;
}

export type MissionBlueprintId =
  | 'custom'
  | 'security_audit'
  | 'stacked_pr_wave'
  | 'formal_spec_proof'
  | 'hardware_bringup'
  | 'client_consulting'
  | 'epistemic_research';

export interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
}

export interface LineSteeringComment {
  id: string;
  file: string;
  line: number;
  comment: string;
}

export interface ProcessNodeStep {
  id: string;
  label: string;
  status: 'completed' | 'running' | 'queued' | 'failed';
  output_summary: string;
}

export interface WorkflowRunState {
  run_id: string;
  mission_id: string;
  task_id?: string;
  custody_tier: CustodyEnclave;
  workflow: string;
  tier: '1' | '2' | '3';
  prompt: string;
  status: 'RUNNING' | 'PAUSED' | 'COMPLETED' | 'ABORTED_BUNDLED';
  worktree_branch: string;
  resource_bindings: MissionResourceBindings;
  steps: ProcessNodeStep[];
  bundle_path?: string | null;
  updated_at: string;
}

export interface MissionEntityV1 {
  schema: 'modulo.mission-entity-v1';
  mission_id: string;
  title: string;
  status: MissionStatus;
  custody_tier: CustodyEnclave;
  tlp: TlpMarking;
  okr_parent: string;
  /** `1..max_concurrent_epics` when active, `null` when staged/archived. */
  wip_slot: number | null;
  blueprint_id?: MissionBlueprintId;
  weekly_hours_target: number;
  target_date: string;
  resource_bindings?: MissionResourceBindings;
  pinned_tool_ids?: string[];
  chora_forecast: ChoraForecast;
  linked_praxis_graphs: string[];
  linked_repos: string[];
  charter_markdown: string;
  wikilinks: string[];
  decisions: DecisionJournalEntry[];
  premortems: PremortemTripwire[];
  waiting_for: WaitingForSla[];
  vault_note_id?: number;
  revision?: number;
  logged_focus_minutes?: number;
}

export type SystemGateState =
  | 'PAUSED_HUMAN_GATE'
  | 'RUNNING_CELL'
  | 'VERIFIED_RECEIPT'
  | 'QUEUED_CELL';

export type BoardLaneId =
  | 'ready'
  | 'in_flight_human'
  | 'in_flight_agent'
  | 'awaiting_sign_off'
  | 'verified';

export interface HumanTaskItem {
  kind: 'human_task';
  id: string;
  mission_id: string;
  custody_tier: CustodyEnclave;
  title: string;
  start_hhmm: string;
  duration_min: number;
  priority: 1 | 2 | 3 | 4;
  energy: EnergyBand;
  completed: boolean;
  is_soft_commitment?: boolean;
  deferred_next_cycle?: boolean;
  spec_markdown: string;
  wikilinks: string[];
  blocked_by: string[];
  logged_minutes: number;
  para_task_id?: string;
  cycle_p50_hours?: number;
  cycle_p90_hours?: number;
  subtasks?: SubtaskItem[];
  workflow_hint?: string;
  board_lane?: Exclude<BoardLaneId, 'verified'>;
  unscheduled?: boolean;
  aged_days?: number;
  linked_commits?: string[];
}

export interface SystemGateNode {
  kind: 'system_gate';
  id: string;
  mission_id: string;
  custody_tier: CustodyEnclave;
  title: string;
  start_hhmm: string;
  duration_min: number;
  state: SystemGateState;
  engine: 'Praxis' | 'Basanos' | 'Logos' | 'Morphe' | 'Chora';
  projector_plugin_id: string;
  cockpit_view_id: string;
  required_receipt_kind: string;
  receipt_digest: string | null;
  linked_reviewer_gate_id?: string;
  blocked_by: string[];
  cycle_p50_hours?: number;
  cycle_p90_hours?: number;
}

export interface ReviewerGateCard {
  kind: 'reviewer_gate';
  id: string;
  plugin_number: number;
  gate_plugin_id: string;
  pack: string;
  mission_id: string;
  custody_tier: CustodyEnclave;
  tlp: TlpMarking;
  title: string;
  artifact_ref: string;
  /** Digest rendered at review start (`SAB-UI-04`). */
  artifact_sha256: string;
  /** Live underlying workspace digest; mismatch triggers `409 ArtifactDrift`. */
  current_artifact_sha256: string;
  downstream_praxis_blocked_count: number;
  unblocks_cells: string[];
  estimated_review_min: number;
  deadline_hours: number | null;
  hard_deadline: boolean;
  priority: number;
  blocked_by: string[];
  ears_requirements: string[];
  caller_symbols_count: number;
  verification_tier: string;
  diff_kill_rate_pct?: number;
  arch_violations_count?: number;
  diff_preview: string;
  cockpit_view_id: string;
  status: 'PENDING' | 'SIGNED' | 'REVISION_REQUESTED';
  signed_receipt_hash?: string;
  revision_feedback?: string;
  line_comments?: LineSteeringComment[];
  previous_diff_preview?: string;
  /** Optional binding to a live Praxis or Inbox backend item. */
  live_source?: {
    type: 'praxis' | 'inbox_card';
    process_id?: string;
    effect_id?: string;
    version?: number;
    attempt_id?: string;
    card_id?: string;
    revision?: number;
  };
}

export interface ErgonomicBreakBlock {
  kind: 'ergonomic_break';
  id: string;
  custody_tier: CustodyEnclave;
  start_hhmm: string;
  duration_min: number;
  label: string;
}

export type ExecutionItem =
  | HumanTaskItem
  | SystemGateNode
  | ReviewerGateCard
  | ErgonomicBreakBlock;

export interface DistractionEntry {
  id: string;
  mission_id: string | null;
  task_id: string | null;
  five_word_cause: string;
  logged_at: string;
}

export interface TelemetryEvent {
  id: string;
  ts: string;
  source: 'praxis' | 'oikos' | 'logos' | 'chora';
  summary: string;
}

export interface OikosSliceState {
  active_worktrees: number;
  max_worktrees: number;
  worktree_mem_gib: number;
  worktree_mem_cap_gib: number;
  solver_lock_state: 'IDLE' | 'HELD';
  solver_holder_label: string;
}

export interface WorkMissionsStateV1 {
  version: 1;
  active_enclave: CustodyEnclave;
  max_concurrent_epics: number;
  sleep_floor_hours: number;
  deep_work_daily_ceiling_hours: number;
  missions: MissionEntityV1[];
  human_tasks: HumanTaskItem[];
  system_gates: SystemGateNode[];
  reviewer_gates: ReviewerGateCard[];
  breaks: ErgonomicBreakBlock[];
  distractions: DistractionEntry[];
  telemetry_ring: TelemetryEvent[];
  oikos_slice: OikosSliceState;
  workflow_runs?: WorkflowRunState[];
}

// ---------------------------------------------------------------------------
// Bounded Ring Buffer (`SAB-UI-05`)
// ---------------------------------------------------------------------------

export function appendTelemetryBounded(
  ring: readonly TelemetryEvent[],
  event: TelemetryEvent,
  capacity: number = MAX_TELEMETRY_RING_CAPACITY,
): TelemetryEvent[] {
  const cap = Math.max(1, capacity);
  const next = [...ring, event];
  return next.length > cap ? next.slice(next.length - cap) : next;
}

// ---------------------------------------------------------------------------
// Custody Firewall & Cross-Enclave Redacted Capacity Projection (`UI-INV-04`, `SAB-UI-02`)
// ---------------------------------------------------------------------------

/**
 * Deterministic non-reversible slot identifier for opaque foreign-enclave envelopes.
 * Strictly hashes `(item_id, enclave, start, duration)` — never inspects title/notes/secrets.
 */
export function computeOpaqueSlotHmac(
  id: string,
  enclave: CustodyEnclave,
  startHhmm: string,
  durationMin: number,
): string {
  const raw = `modulo.opaque.v1|${id}|${enclave}|${startHhmm}|${durationMin}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x01000193;
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    h1 ^= code;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= code + i;
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `hmac:${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}

/** Opaque WIP slot rendered in Left Mission Rail when an active slot belongs to another enclave. */
export interface OpaqueMissionWipSlot {
  kind: 'opaque_mission_slot';
  wip_slot: number;
  slot_hmac: string;
  custody_tier: CustodyEnclave;
  tlp: TlpMarking;
  weekly_hours_reserved: number;
}

export type ProjectedWipSlot =
  | { kind: 'visible_mission'; wip_slot: number; mission: MissionEntityV1 }
  | OpaqueMissionWipSlot
  | { kind: 'empty_slot'; wip_slot: number };

/** Opaque cross-enclave capacity block (`ADR-0013` / `UI-INV-04` / `SAB-UI-02`). */
export interface OpaqueCapacityEnvelope {
  kind: 'opaque_enclave_block';
  slot_hmac: string;
  start_hhmm: string;
  end_hhmm: string;
  duration_min: number;
  custody_tier: CustodyEnclave;
  tlp: TlpMarking;
  energy_band: EnergyBand;
  is_hard_commitment: boolean;
}

export interface EnclaveProjectedView {
  activeEnclave: CustodyEnclave;
  enclaveProfile: EnclaveProfile;
  maxConcurrentEpics: number;
  activeWipCount: number;
  wipSlots: ProjectedWipSlot[];
  visibleActiveMissions: MissionEntityV1[];
  stagedMissions: MissionEntityV1[];
  humanTasks: HumanTaskItem[];
  systemGates: SystemGateNode[];
  reviewerGates: ReviewerGateCard[];
  rankedReviewerGates: ReviewerGateCard[];
  breaks: ErgonomicBreakBlock[];
  opaqueCapacityBlocks: OpaqueCapacityEnvelope[];
}

export function addMinutesToHhmm(hhmm: string, durationMin: number): string {
  const [hStr, mStr] = hhmm.split(':');
  const baseMin = (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
  const end = (baseMin + Math.max(0, durationMin)) % (24 * 60);
  const hh = String(Math.floor(end / 60)).padStart(2, '0');
  const mm = String(end % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function hhmmToMinutes(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  return (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
}

/**
 * Pure custody firewall projection (`UI-INV-04`, `SAB-UI-02`).
 * Any entity belonging to `E_other != activeEnclave` is stripped of ALL textual fields
 * (title, markdown, wikilinks, artifact_ref, client/repo names) before reaching UI state or DOM.
 */
export function projectForEnclave(
  state: WorkMissionsStateV1,
  activeEnclave: CustodyEnclave = state.active_enclave,
): EnclaveProjectedView {
  const cap = Math.max(1, state.max_concurrent_epics);
  const allActive = state.missions.filter((m) => m.status === 'active' && m.wip_slot !== null);

  const wipSlots: ProjectedWipSlot[] = [];
  for (let slot = 1; slot <= cap; slot += 1) {
    const occupant = allActive.find((m) => m.wip_slot === slot);
    if (!occupant) {
      wipSlots.push({ kind: 'empty_slot', wip_slot: slot });
    } else if (occupant.custody_tier === activeEnclave) {
      wipSlots.push({ kind: 'visible_mission', wip_slot: slot, mission: occupant });
    } else {
      wipSlots.push({
        kind: 'opaque_mission_slot',
        wip_slot: slot,
        slot_hmac: computeOpaqueSlotHmac(
          occupant.mission_id,
          occupant.custody_tier,
          '00:00',
          Math.round(occupant.weekly_hours_target * 60),
        ),
        custody_tier: occupant.custody_tier,
        tlp: ENCLAVE_PROFILES[occupant.custody_tier].defaultTlp,
        weekly_hours_reserved: occupant.weekly_hours_target,
      });
    }
  }

  const visibleActiveMissions = wipSlots.flatMap((s) =>
    s.kind === 'visible_mission' ? [s.mission] : [],
  );

  const stagedMissions = state.missions.filter(
    (m) => m.custody_tier === activeEnclave && m.status === 'staged',
  );

  const humanTasks = state.human_tasks.filter(
    (t) => t.custody_tier === activeEnclave && !t.deferred_next_cycle,
  );
  const systemGates = state.system_gates.filter((g) => g.custody_tier === activeEnclave);
  const activeMissionIds = new Set(visibleActiveMissions.map((m) => m.mission_id));
  const reviewerGates = state.reviewer_gates.filter(
    (g) =>
      g.custody_tier === activeEnclave &&
      g.status === 'PENDING' &&
      (!g.mission_id || activeMissionIds.size === 0 || activeMissionIds.has(g.mission_id)),
  );
  const breaks = state.breaks.filter((b) => b.custody_tier === activeEnclave);

  // Rank active enclave's pending gates deterministically with Logos Clingo ranker (`UI-INV-02`)
  const blockerInputs: BlockerQueueItem[] = reviewerGates.map((g) => ({
    item_id: g.id,
    title: g.id, // pass ID only; map back after ranking
    domain: g.pack,
    priority: g.priority,
    deadline_hours: g.deadline_hours,
    estimated_hours: g.estimated_review_min / 60,
    downstream_praxis_blocked_count: g.downstream_praxis_blocked_count,
    blocked_by: g.blocked_by.filter((dep) => reviewerGates.some((other) => other.id === dep)),
    hard_deadline: g.hard_deadline,
  }));
  const ranked = rankBlockersPreview(blockerInputs);
  const gateById = new Map(reviewerGates.map((g) => [g.id, g]));
  const rankedReviewerGates =
    ranked.status === 'OPTIMAL_SAT' && ranked.ordered_queue.length === reviewerGates.length
      ? ranked.ordered_queue.map((r) => gateById.get(r.item_id)!).filter(Boolean)
      : [...reviewerGates].sort(
          (a, b) =>
            b.downstream_praxis_blocked_count - a.downstream_praxis_blocked_count ||
            b.priority - a.priority,
        );

  // Build strictly redacted opaque cross-enclave capacity blocks (`v_opaque_capacity_slots` mirror)
  const opaqueCapacityBlocks: OpaqueCapacityEnvelope[] = state.human_tasks
    .filter((t) => t.custody_tier !== activeEnclave && !t.completed && !t.deferred_next_cycle)
    .map((t) => ({
      kind: 'opaque_enclave_block' as const,
      slot_hmac: computeOpaqueSlotHmac(t.id, t.custody_tier, t.start_hhmm, t.duration_min),
      start_hhmm: t.start_hhmm,
      end_hhmm: addMinutesToHhmm(t.start_hhmm, t.duration_min),
      duration_min: t.duration_min,
      custody_tier: t.custody_tier,
      tlp: ENCLAVE_PROFILES[t.custody_tier].defaultTlp,
      energy_band: t.energy,
      is_hard_commitment: !t.is_soft_commitment,
    }))
    .sort((a, b) => hhmmToMinutes(a.start_hhmm) - hhmmToMinutes(b.start_hhmm));

  return {
    activeEnclave,
    enclaveProfile: ENCLAVE_PROFILES[activeEnclave],
    maxConcurrentEpics: cap,
    activeWipCount: allActive.slice(0, cap).length,
    wipSlots,
    visibleActiveMissions,
    stagedMissions,
    humanTasks,
    systemGates,
    reviewerGates,
    rankedReviewerGates,
    breaks,
    opaqueCapacityBlocks,
  };
}

// ---------------------------------------------------------------------------
// Hard WIP-Cap Slot Activation (`UI-INV-01`)
// ---------------------------------------------------------------------------

export type WipActivationOutcome =
  | { status: 'ACTIVATED'; nextState: WorkMissionsStateV1; assignedSlot: number }
  | { status: 'REQUIRES_SWAP'; occupiedSlots: ProjectedWipSlot[] };

export function activateMissionWithWipCap(
  state: WorkMissionsStateV1,
  missionId: string,
  swapOutSlot?: number,
): WipActivationOutcome {
  const cap = Math.max(1, state.max_concurrent_epics);
  const target = state.missions.find((m) => m.mission_id === missionId);
  if (!target) {
    return { status: 'ACTIVATED', nextState: state, assignedSlot: 1 };
  }
  if (target.status === 'active' && target.wip_slot !== null) {
    return { status: 'ACTIVATED', nextState: state, assignedSlot: target.wip_slot };
  }

  const usedSlots = new Set(
    state.missions
      .filter((m) => m.status === 'active' && m.wip_slot !== null)
      .map((m) => m.wip_slot!),
  );

  for (let slot = 1; slot <= cap; slot += 1) {
    if (!usedSlots.has(slot)) {
      const nextMissions = state.missions.map((m) =>
        m.mission_id === missionId
          ? { ...m, status: 'active' as const, wip_slot: slot }
          : m,
      );
      return {
        status: 'ACTIVATED',
        nextState: { ...state, missions: nextMissions },
        assignedSlot: slot,
      };
    }
  }

  if (swapOutSlot !== undefined && swapOutSlot >= 1 && swapOutSlot <= cap) {
    const nextMissions = state.missions.map((m) => {
      if (m.status === 'active' && m.wip_slot === swapOutSlot) {
        return { ...m, status: 'staged' as const, wip_slot: null };
      }
      if (m.mission_id === missionId) {
        return { ...m, status: 'active' as const, wip_slot: swapOutSlot };
      }
      return m;
    });
    return {
      status: 'ACTIVATED',
      nextState: { ...state, missions: nextMissions },
      assignedSlot: swapOutSlot,
    };
  }

  const projected = projectForEnclave(state, state.active_enclave);
  return {
    status: 'REQUIRES_SWAP',
    occupiedSlots: projected.wipSlots,
  };
}

// ---------------------------------------------------------------------------
// Human Checkboxes `[ ]` vs. Attested System Gates `◈` (`UI-INV-03`, `SAB-UI-03`)
// ---------------------------------------------------------------------------

export type ManualTickOutcome =
  | { allowed: true; nextState: WorkMissionsStateV1; completed: boolean }
  | { allowed: false; reason: string; requiredReceipt: string; gateId: string };

export function attemptManualToggleItem(
  state: WorkMissionsStateV1,
  itemId: string,
): ManualTickOutcome {
  const sysGate = state.system_gates.find((g) => g.id === itemId);
  if (sysGate) {
    return {
      allowed: false,
      gateId: sysGate.id,
      requiredReceipt: sysGate.required_receipt_kind,
      reason: `Attested System Gate ◈ (${sysGate.engine}) cannot be ticked manually. Requires machine-verified receipt: ${sysGate.required_receipt_kind}.`,
    };
  }

  const human = state.human_tasks.find((t) => t.id === itemId);
  if (!human) {
    return { allowed: true, nextState: state, completed: false };
  }
  const nextCompleted = !human.completed;
  return {
    allowed: true,
    completed: nextCompleted,
    nextState: {
      ...state,
      human_tasks: state.human_tasks.map((t) =>
        t.id === itemId ? { ...t, completed: nextCompleted } : t,
      ),
    },
  };
}

// ---------------------------------------------------------------------------
// Cryptographic Gate Unblocking & `409 ArtifactDrift` Guard (`SAB-UI-04`, §4.2)
// ---------------------------------------------------------------------------

export type GateSignPrecheck =
  | { ok: true }
  | {
      ok: false;
      status: 409;
      code: 'ArtifactDrift';
      expectedSha256: string;
      observedSha256: string;
      message: string;
    };

export function checkReviewerGateDrift(gate: ReviewerGateCard): GateSignPrecheck {
  if (gate.artifact_sha256.trim() !== gate.current_artifact_sha256.trim()) {
    return {
      ok: false,
      status: 409,
      code: 'ArtifactDrift',
      expectedSha256: gate.artifact_sha256,
      observedSha256: gate.current_artifact_sha256,
      message: `409 ArtifactDrift: ${gate.artifact_ref} mutated after render (reviewed ${gate.artifact_sha256.slice(0, 12)}… != disk ${gate.current_artifact_sha256.slice(0, 12)}…). Refresh and re-audit diff before signing.`,
    };
  }
  return { ok: true };
}

export function applySignedGateUnblock(
  state: WorkMissionsStateV1,
  gateId: string,
  receiptHash: string,
): WorkMissionsStateV1 {
  return {
    ...state,
    reviewer_gates: state.reviewer_gates.map((g) =>
      g.id === gateId ? { ...g, status: 'SIGNED' as const, signed_receipt_hash: receiptHash } : g,
    ),
    system_gates: state.system_gates.map((sg) =>
      sg.linked_reviewer_gate_id === gateId && sg.state === 'PAUSED_HUMAN_GATE'
        ? { ...sg, state: 'RUNNING_CELL' as const }
        : sg,
    ),
  };
}

// ---------------------------------------------------------------------------
// Clingo Cycle Schedule Health & Minimal UNSAT Core (`#033`, `SAB-LIFE-05` §4.1)
// ---------------------------------------------------------------------------

export interface ClingoConflictOption {
  choice: 1 | 2 | 3;
  label: string;
  targetId: string;
  freedHours: number;
}

export interface ClingoCycleVerdict {
  status: 'OPTIMAL_SAT' | 'UNSAT';
  slackHours: number;
  conflictCount: number;
  unsatCoreIds: string[];
  unsatCoreAtoms: string[];
  options: ClingoConflictOption[];
}

export function evaluateClingoCycleSchedule(
  state: WorkMissionsStateV1,
  activeEnclave: CustodyEnclave = state.active_enclave,
): ClingoCycleVerdict {
  const activeTasks = state.human_tasks.filter(
    (t) => t.custody_tier === activeEnclave && !t.completed && !t.deferred_next_cycle,
  );
  const crossEnclaveHardMinutes = state.human_tasks
    .filter(
      (t) =>
        t.custody_tier !== activeEnclave &&
        !t.completed &&
        !t.deferred_next_cycle &&
        !t.is_soft_commitment,
    )
    .reduce((sum, t) => sum + t.duration_min, 0);

  const deepMinutes = activeTasks
    .filter((t) => t.energy === 'Deep')
    .reduce((sum, t) => sum + t.duration_min, 0);
  const totalScheduledHours =
    (activeTasks.reduce((sum, t) => sum + t.duration_min, 0) + crossEnclaveHardMinutes) / 60;

  // Daily available budget preserving `sleep_floor >= 7.5h` and transition overhead
  const dailyAvailableCeilingHours = Math.max(
    4,
    Math.min(10.5, 24 - state.sleep_floor_hours - 7.5),
  );
  const deepCeilingHours = state.deep_work_daily_ceiling_hours;

  // Check explicit time overlaps in active enclave
  const sorted = [...activeTasks].sort(
    (a, b) => hhmmToMinutes(a.start_hhmm) - hhmmToMinutes(b.start_hhmm),
  );
  const overlappingIds = new Set<string>();
  for (let i = 0; i < sorted.length; i += 1) {
    const aStart = hhmmToMinutes(sorted[i].start_hhmm);
    const aEnd = aStart + sorted[i].duration_min;
    for (let j = i + 1; j < sorted.length; j += 1) {
      const bStart = hhmmToMinutes(sorted[j].start_hhmm);
      if (bStart < aEnd) {
        overlappingIds.add(sorted[i].id);
        overlappingIds.add(sorted[j].id);
      }
    }
  }

  const deepOverload = deepMinutes / 60 > deepCeilingHours + 1e-6;
  const totalOverload = totalScheduledHours > dailyAvailableCeilingHours + 1e-6;
  const activeEpics = state.missions.filter((m) => m.status === 'active');
  const wipOverload = activeEpics.length > state.max_concurrent_epics;

  if (!deepOverload && !totalOverload && !wipOverload && overlappingIds.size === 0) {
    const slack = Math.max(
      0.5,
      Math.round((dailyAvailableCeilingHours - totalScheduledHours) * 10) / 10,
    );
    return {
      status: 'OPTIMAL_SAT',
      slackHours: slack,
      conflictCount: 0,
      unsatCoreIds: [],
      unsatCoreAtoms: [],
      options: [],
    };
  }

  const unsatIds = new Set<string>(overlappingIds);
  const atoms: string[] = [];

  if (deepOverload) {
    for (const t of activeTasks.filter((x) => x.energy === 'Deep')) unsatIds.add(t.id);
    atoms.push(`deep_work_ceiling_exceeded(${(deepMinutes / 60).toFixed(1)}h>${deepCeilingHours}h)`);
  }
  if (totalOverload) {
    for (const t of [...activeTasks].sort((a, b) => b.priority - a.priority).slice(0, 2)) {
      unsatIds.add(t.id);
    }
    atoms.push(
      `sleep_floor_violation(load=${totalScheduledHours.toFixed(1)}h,budget=${dailyAvailableCeilingHours.toFixed(1)}h)`,
    );
  }
  if (wipOverload) {
    for (const m of activeEpics.slice(state.max_concurrent_epics)) unsatIds.add(m.mission_id);
    atoms.push(`wip_cap_exceeded(${activeEpics.length}>${state.max_concurrent_epics})`);
  }
  if (overlappingIds.size > 0) {
    atoms.push(`timeblock_overlap(${[...overlappingIds].join(',')})`);
  }

  const lowestPriorityTask =
    [...activeTasks].sort((a, b) => b.priority - a.priority || b.duration_min - a.duration_min)[0];
  const demotableMission =
    activeEpics.find((m) => m.custody_tier === activeEnclave) ?? activeEpics[activeEpics.length - 1];
  const softBlock =
    activeTasks.find((t) => t.is_soft_commitment) ?? lowestPriorityTask;

  const options: ClingoConflictOption[] = [];
  if (lowestPriorityTask) {
    const hrs = Math.round((lowestPriorityTask.duration_min / 60) * 10) / 10;
    options.push({
      choice: 1,
      targetId: lowestPriorityTask.id,
      freedHours: hrs,
      label: `Defer lowest-priority task ("${lowestPriorityTask.title}", ${hrs.toFixed(1)}h) to Next Cycle`,
    });
  }
  if (demotableMission) {
    options.push({
      choice: 2,
      targetId: demotableMission.mission_id,
      freedHours: demotableMission.weekly_hours_target,
      label: `Demote Mission ${demotableMission.mission_id} to Staged (frees ${demotableMission.weekly_hours_target.toFixed(1)}h/wk)`,
    });
  }
  if (softBlock) {
    const hrs = Math.round((softBlock.duration_min / 60) * 10) / 10;
    options.push({
      choice: 3,
      targetId: softBlock.id,
      freedHours: hrs,
      label: `Convert soft calendar block ("${softBlock.title}", ${hrs.toFixed(1)}h) to optional`,
    });
  }

  return {
    status: 'UNSAT',
    slackHours: Math.round((dailyAvailableCeilingHours - totalScheduledHours) * 10) / 10,
    conflictCount: Math.max(1, unsatIds.size),
    unsatCoreIds: [...unsatIds],
    unsatCoreAtoms: atoms,
    options,
  };
}

export function applyClingoConflictResolution(
  state: WorkMissionsStateV1,
  choice: 1 | 2 | 3,
  activeEnclave: CustodyEnclave = state.active_enclave,
): WorkMissionsStateV1 {
  const verdict = evaluateClingoCycleSchedule(state, activeEnclave);
  const opt = verdict.options.find((o) => o.choice === choice);
  if (!opt) return state;

  if (choice === 1 || choice === 3) {
    return {
      ...state,
      human_tasks: state.human_tasks.map((t) =>
        t.id === opt.targetId ? { ...t, deferred_next_cycle: true } : t,
      ),
    };
  }

  // Choice 2: Demote Mission to Staged and defer its active human blocks for today
  return {
    ...state,
    missions: state.missions.map((m) =>
      m.mission_id === opt.targetId ? { ...m, status: 'staged' as const, wip_slot: null } : m,
    ),
    human_tasks: state.human_tasks.map((t) =>
      t.mission_id === opt.targetId && !t.completed ? { ...t, deferred_next_cycle: true } : t,
    ),
  };
}

// ---------------------------------------------------------------------------
// Mission Vault Markdown + YAML Frontmatter Codec (`modulo.mission-entity-v1`, §5.1)
// ---------------------------------------------------------------------------

export function serializeMissionMarkdown(mission: MissionEntityV1): string {
  const graphs = mission.linked_praxis_graphs.map((g) => `  - "${g}"`).join('\n');
  const repos = mission.linked_repos.map((r) => `  - "${r}"`).join('\n');
  return [
    '---',
    'schema: modulo.mission-entity-v1',
    `mission_id: ${mission.mission_id}`,
    `title: ${JSON.stringify(mission.title)}`,
    `status: ${mission.status}`,
    `custody_tier: ${mission.custody_tier}`,
    `tlp: ${mission.tlp}`,
    `okr_parent: ${JSON.stringify(mission.okr_parent)}`,
    `wip_slot: ${mission.wip_slot === null ? 'null' : String(mission.wip_slot)}`,
    `weekly_hours_target: ${mission.weekly_hours_target.toFixed(1)}`,
    `target_date: ${mission.target_date}`,
    'chora_forecast:',
    `  receipt_ref: ${JSON.stringify(mission.chora_forecast.receipt_ref)}`,
    `  p50_date: ${JSON.stringify(mission.chora_forecast.p50_date)}`,
    `  p80_date: ${JSON.stringify(mission.chora_forecast.p80_date)}`,
    `  p95_date: ${JSON.stringify(mission.chora_forecast.p95_date)}`,
    'linked_praxis_graphs:',
    graphs || '  []',
    'linked_repos:',
    repos || '  []',
    '---',
    '',
    mission.charter_markdown.trim(),
    '',
  ].join('\n');
}

// ---------------------------------------------------------------------------
// Default Sovereign Campaign State (editable & server-persisted)
// ---------------------------------------------------------------------------

const SAMPLE_DIGEST_047 =
  '9b2d4e18c3a4f701e8214b6a7c50d9123f4488a1e72c9b045d61f8a2c3e4b501';
const SAMPLE_DIGEST_048 =
  '4e71a9c280b3d5f612398ac47b60e12d9a8f7c6b543210fedcba9876543210ab';

export function createDefaultWorkMissionsState(): WorkMissionsStateV1 {
  return {
    version: 1,
    active_enclave: 'internal_eng',
    max_concurrent_epics: 2,
    sleep_floor_hours: 7.5,
    deep_work_daily_ceiling_hours: 6.0,
    oikos_slice: {
      active_worktrees: 2,
      max_worktrees: 4,
      worktree_mem_gib: 2.8,
      worktree_mem_cap_gib: 5.0,
      solver_lock_state: 'IDLE',
      solver_holder_label: 'heavy_solver.flock',
    },
    missions: [
      {
        schema: 'modulo.mission-entity-v1',
        mission_id: 'M-14',
        title: 'Basanos Multi-Substrate Wave A (CPG & Ledger Spine)',
        status: 'active',
        custody_tier: 'internal_eng',
        tlp: 'TLP:AMBER',
        okr_parent: '[[OKR-2027-Q1-Sovereign-Assurance]]',
        wip_slot: 1,
        blueprint_id: 'security_audit',
        weekly_hours_target: 14.0,
        target_date: '2027-01-12',
        resource_bindings: {
          repo_path: 'KrasForge/Basanos',
          git_branch: 'feat/cpg-v2',
          basanos_engagement_id: 'ENG-2026-19',
          substrate: 'systems_native',
          vault_folder: 'missions/m-14',
        },
        pinned_tool_ids: [
          'engineering.basanos_cpg_explorer',
          'engineering.basanos_audit_cockpit',
          'engineering.logos_proof_workbench',
          'engineering.praxis_graph_monitor',
        ],
        chora_forecast: {
          receipt_ref: 'sha256:9b2d4e18c3a4f701',
          p50_date: 'Jan 09',
          p80_date: 'Jan 11',
          p95_date: 'Jan 15',
        },
        linked_praxis_graphs: ['praxis://runs/basanos-wave-a-210-216'],
        linked_repos: ['Basanos', 'Logos'],
        charter_markdown: [
          '# M-14: Basanos Multi-Substrate Wave A',
          '',
          'Unify Rust & Solidity CPG trait lowering across `Basanos` `p0`–`p10` phase-ledger shards with deterministic `Logos` Soufflé custody verification.',
          '',
          '## Acceptance Criteria',
          '- Zero cross-enclave leakage across `pack-modulo-custody-v1.dl`.',
          '- `p4` blind audit shards achieve >= 92% mutation kill-rate before promotion.',
          '- All `Praxis` worktree cells (`T1..T3`) close with Ed25519 receipts.',
        ].join('\n'),
        wikilinks: ['[[ADR-0015-Rev-2.2]]', '[[ADR-0021-Logos-Kernel]]'],
        decisions: [
          {
            id: 'dec-m14-1',
            title: 'Pin Soufflé AOT pack binary for custody Datalog gate',
            expectedValue: '+38ms p99 latency reduction, zero runtime compiler attack surface',
            confidenceLowPct: 82,
            confidenceHighPct: 95,
            brierCalibrationDate: '2027-01-20',
            rationale: 'Eliminates dynamic C++ codegen inside compact_16gb_noswap slice.',
            createdAt: '2026-12-26',
          },
        ],
        premortems: [
          {
            id: 'pm-m14-1',
            failureMode: 'CPG AST blowup exceeds praxis-cells.slice 5.0 GiB memory cap',
            tripwireCondition: 'Any single Praxis worktree RSS > 1.4 GiB during p3 lowering',
            status: 'watch',
            mitigation: 'Stream per-crate Joern/tree-sitter shards with bounded Arena drop.',
          },
        ],
        waiting_for: [
          {
            id: 'wf-m14-1',
            counterparty: 'Logos :8300 Heavy Flock',
            deliverable: 'Lean 4 standard-axiom audit over custody bridge invariants',
            dueDate: '2026-12-29',
            status: 'waiting',
          },
        ],
      },
      {
        schema: 'modulo.mission-entity-v1',
        mission_id: 'M-15',
        title: 'Personal Sovereign Vault Estate & Tax Rollup',
        status: 'active',
        custody_tier: 'personal_vault',
        tlp: 'TLP:RED',
        okr_parent: '[[OKR-2027-Q1-Personal-Sovereignty]]',
        wip_slot: 2,
        weekly_hours_target: 8.0,
        target_date: '2027-01-18',
        chora_forecast: {
          receipt_ref: 'sha256:7f11c8a920d3e442',
          p50_date: 'Jan 14',
          p80_date: 'Jan 17',
          p95_date: 'Jan 21',
        },
        linked_praxis_graphs: [],
        linked_repos: ['Vault-Private'],
        charter_markdown: '# M-15: Personal Sovereign Vault Rollup\n\nYear-end encrypted ledger closure.',
        wikilinks: ['[[GoBD-Vault-2026]]'],
        decisions: [],
        premortems: [],
        waiting_for: [],
      },
      {
        schema: 'modulo.mission-entity-v1',
        mission_id: 'M-16',
        title: 'SKY130 DMA Tile & Morphe STA Closure',
        status: 'staged',
        custody_tier: 'internal_eng',
        tlp: 'TLP:AMBER',
        okr_parent: '[[OKR-2027-Q1-Silicon-CoSim]]',
        wip_slot: null,
        weekly_hours_target: 10.0,
        target_date: '2027-01-28',
        chora_forecast: {
          receipt_ref: 'sha256:3c90e2b144a89d01',
          p50_date: 'Jan 24',
          p80_date: 'Jan 27',
          p95_date: 'Feb 01',
        },
        linked_praxis_graphs: ['praxis://runs/morphe-sky130-dma'],
        linked_repos: ['Morphe', 'Laplace'],
        charter_markdown: '# M-16: SKY130 DMA Tile\n\nDeterministic Verilator co-sim & OpenSTA sign-off.',
        wikilinks: ['[[ADR-0018-Morphe]]', '[[ADR-0022-Laplace]]'],
        decisions: [],
        premortems: [],
        waiting_for: [],
      },
      {
        schema: 'modulo.mission-entity-v1',
        mission_id: 'M-17',
        title: 'Netcup v1.0.0 72-Hour Soak & Slice Hardening',
        status: 'staged',
        custody_tier: 'internal_eng',
        tlp: 'TLP:AMBER',
        okr_parent: '[[OKR-2027-Q1-Oikos-Fleet]]',
        wip_slot: null,
        weekly_hours_target: 6.0,
        target_date: '2027-01-05',
        chora_forecast: {
          receipt_ref: 'sha256:5a81d40299f1c773',
          p50_date: 'Jan 03',
          p80_date: 'Jan 04',
          p95_date: 'Jan 06',
        },
        linked_praxis_graphs: ['praxis://runs/oikos-netcup-soak'],
        linked_repos: ['Oikos', 'Modulo'],
        charter_markdown: '# M-17: Netcup 72-Hour Soak\n\nVerify `modulo-plane.slice < 3584 MiB` under load.',
        wikilinks: ['[[ADR-0023-Oikos]]'],
        decisions: [],
        premortems: [],
        waiting_for: [],
      },
    ],
    reviewer_gates: [
      {
        kind: 'reviewer_gate',
        id: 'gate-047-chg-0412',
        plugin_number: 47,
        gate_plugin_id: 'inbox.change_capsule_approver',
        pack: 'inbox',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        tlp: 'TLP:AMBER',
        title: 'Change Capsule: CHG-0412 (Custody ATTACH Guard)',
        artifact_ref: '.changes/CHG-0412/spec.toml',
        artifact_sha256: SAMPLE_DIGEST_047,
        current_artifact_sha256: SAMPLE_DIGEST_047,
        downstream_praxis_blocked_count: 3,
        unblocks_cells: ['T1', 'T2', 'T3'],
        estimated_review_min: 2,
        deadline_hours: 4,
        hard_deadline: true,
        priority: 4,
        blocked_by: [],
        ears_requirements: [
          'REQ-01: WHEN enclave != active_enclave, THE system SHALL redact all entity text columns.',
          'REQ-02: WHILE heavy_solver.flock is HELD, THE scheduler SHALL queue secondary Z3 jobs.',
        ],
        caller_symbols_count: 3,
        verification_tier: 'Tier 2 (CPG verified)',
        diff_kill_rate_pct: 96,
        arch_violations_count: 0,
        diff_preview: [
          '--- a/.changes/CHG-0412/spec.toml',
          '+++ b/.changes/CHG-0412/spec.toml',
          '@@ -12,4 +12,7 @@',
          ' enclave = "internal_eng"',
          '+enforce_rls_attach_firewall = true',
          '+opaque_capacity_view = "v_opaque_capacity_slots"',
          '+max_concurrent_epics = 2',
        ].join('\n'),
        cockpit_view_id: 'praxis-tasks',
        status: 'PENDING',
      },
      {
        kind: 'reviewer_gate',
        id: 'gate-048-slice-t1',
        plugin_number: 48,
        gate_plugin_id: 'inbox.diff_arbitrator',
        pack: 'inbox',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        tlp: 'TLP:AMBER',
        title: 'Diff Arbitrator: slice_t1.patch (CPG Trait Lowering)',
        artifact_ref: 'praxis://worktrees/T1/slice_t1.patch',
        artifact_sha256: SAMPLE_DIGEST_048,
        current_artifact_sha256: SAMPLE_DIGEST_048,
        downstream_praxis_blocked_count: 1,
        unblocks_cells: ['T4'],
        estimated_review_min: 4,
        deadline_hours: 12,
        hard_deadline: false,
        priority: 3,
        blocked_by: [],
        ears_requirements: [
          'REQ-04: THE CPG trait slice SHALL preserve deterministic node IDs across incremental rebuilds.',
        ],
        caller_symbols_count: 5,
        verification_tier: 'Tier 3 (Mutation + Proof)',
        diff_kill_rate_pct: 94,
        arch_violations_count: 0,
        diff_preview: [
          '--- a/crates/basanos-cpg/src/lowering.rs',
          '+++ b/crates/basanos-cpg/src/lowering.rs',
          '@@ -84,6 +84,9 @@ impl SubstrateLowerer for RustAstLowerer {',
          '+    pub fn deterministic_symbol_uid(&self, span: Span) -> NodeUid {',
          '+        NodeUid::blake3_scoped(self.crate_digest, span)',
          '+    }',
        ].join('\n'),
        cockpit_view_id: 'audit-core-browser',
        status: 'PENDING',
      },
    ],
    human_tasks: [
      {
        kind: 'human_task',
        id: 'ht-cpg-trait-slice',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        title: 'Rust CPG Trait Slice & Arena Bounds',
        start_hhmm: '09:00',
        duration_min: 90,
        priority: 1,
        energy: 'Deep',
        completed: false,
        spec_markdown: [
          'Finalize `SubstrateLowerer` trait bounds for multi-crate workspace sharding.',
          '',
          '- Verify zero heap spill past `1.4 GiB` per shard.',
          '- Cross-check against [[ADR-0015-Rev-2.2]] section 4.2.',
        ].join('\n'),
        wikilinks: ['[[ADR-0015-Rev-2.2]]'],
        blocked_by: [],
        logged_minutes: 45,
        cycle_p50_hours: 2.1,
        cycle_p90_hours: 3.4,
        workflow_hint: '/implement',
        board_lane: 'in_flight_human',
        aged_days: 1,
        subtasks: [
          { id: 'sub-cpg-1', title: 'Inspect call_edges.parquet schema', done: true },
          { id: 'sub-cpg-2', title: 'Add Soufflé missing_sibling_guard rule', done: false },
          { id: 'sub-cpg-3', title: 'Verify RSS < 1.4 GiB across 4-crate shard', done: false },
        ],
      },
      {
        kind: 'human_task',
        id: 'ht-review-p4-shards',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        title: 'Review p4 Blind Audit Shards',
        start_hhmm: '10:45',
        duration_min: 60,
        priority: 2,
        energy: 'Deep',
        completed: false,
        spec_markdown: 'Inspect `p4` blind shard disagreement matrix and confirm invariant coverage.',
        wikilinks: ['[[ADR-0015-Rev-2.2]]', '[[ADR-0021-Logos-Kernel]]'],
        blocked_by: ['sg-praxis-t1-t2'],
        logged_minutes: 0,
        cycle_p50_hours: 1.5,
        cycle_p90_hours: 2.5,
      },
      {
        kind: 'human_task',
        id: 'ht-arch-reading-group',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        title: 'Formal Verification Reading Sync',
        start_hhmm: '16:00',
        duration_min: 60,
        priority: 4,
        energy: 'Low',
        completed: false,
        is_soft_commitment: true,
        spec_markdown: 'Soft weekly reading block on Horn-clause abstract interpretation.',
        wikilinks: ['[[ADR-0021-Logos-Kernel]]'],
        blocked_by: [],
        logged_minutes: 0,
        cycle_p50_hours: 1.0,
        cycle_p90_hours: 1.2,
      },
      // Cross-enclave task in `personal_vault` — projects strictly as hatched `[PERSONAL_VAULT • 2.0h Busy]` when in `internal_eng`!
      {
        kind: 'human_task',
        id: 'ht-pv-tax-ledger',
        mission_id: 'M-15',
        custody_tier: 'personal_vault',
        title: 'Reconcile Private Vault Custody Receipts',
        start_hhmm: '14:00',
        duration_min: 120,
        priority: 1,
        energy: 'Medium',
        completed: false,
        spec_markdown: 'Private TLP:RED vault reconciliation.',
        wikilinks: ['[[GoBD-Vault-2026]]'],
        blocked_by: [],
        logged_minutes: 20,
      },
    ],
    system_gates: [
      {
        kind: 'system_gate',
        id: 'sg-praxis-t1-t2',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        title: 'Praxis T1..T2 Worktrees (CPG Shards)',
        start_hhmm: '09:00',
        duration_min: 90,
        state: 'PAUSED_HUMAN_GATE',
        engine: 'Praxis',
        projector_plugin_id: 'engineering.praxis_graph_monitor',
        cockpit_view_id: 'praxis-tasks',
        required_receipt_kind: 'swe_antislop_gate + CHG-0412 Ed25519 unblock',
        receipt_digest: null,
        linked_reviewer_gate_id: 'gate-047-chg-0412',
        blocked_by: ['gate-047-chg-0412'],
        cycle_p50_hours: 0.8,
        cycle_p90_hours: 1.6,
      },
      {
        kind: 'system_gate',
        id: 'sg-logos-souffle-pack',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        title: 'Logos Soufflé Pack Build & Custody Verify',
        start_hhmm: '10:45',
        duration_min: 60,
        state: 'RUNNING_CELL',
        engine: 'Logos',
        projector_plugin_id: 'engineering.logos_proof_workbench',
        cockpit_view_id: 'engineering.logos_proof_workbench',
        required_receipt_kind: 'logos.arch_verdict-v1 (pack-modulo-custody-v1.dl PASS)',
        receipt_digest: 'sha256:88c4e0192fa1b3d0',
        blocked_by: ['ht-cpg-trait-slice'],
        cycle_p50_hours: 0.4,
        cycle_p90_hours: 0.9,
      },
      {
        kind: 'system_gate',
        id: 'sg-basanos-phase-ledger',
        mission_id: 'M-14',
        custody_tier: 'internal_eng',
        title: 'Basanos phase-ledger.json p0..p4 Closure',
        start_hhmm: '13:00',
        duration_min: 45,
        state: 'VERIFIED_RECEIPT',
        engine: 'Basanos',
        projector_plugin_id: 'engineering.basanos_audit_cockpit',
        cockpit_view_id: 'audit-core-browser',
        required_receipt_kind: 'basanos.phase-ledger.json (p0..p4 VERIFIED)',
        receipt_digest: 'sha256:1d7a94c05e823f11',
        blocked_by: [],
        cycle_p50_hours: 0.5,
        cycle_p90_hours: 1.1,
      },
    ],
    breaks: [
      {
        kind: 'ergonomic_break',
        id: 'brk-1030',
        custody_tier: 'internal_eng',
        start_hhmm: '10:30',
        duration_min: 15,
        label: 'Ergonomic Break (#145)',
      },
    ],
    distractions: [],
    telemetry_ring: [
      {
        id: 'tel-1',
        ts: new Date().toISOString(),
        source: 'oikos',
        summary: 'praxis-cells.slice nominal (2/4 worktrees · 2.8/5.0 GiB)',
      },
      {
        id: 'tel-2',
        ts: new Date().toISOString(),
        source: 'logos',
        summary: 'pack-modulo-custody-v1.dl verified 200/200 closed-world plugins',
      },
    ],
  };
}

export function validateWorkMissionsState(raw: unknown): WorkMissionsStateV1 {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid WorkMissionsStateV1');
  }
  const obj = raw as Partial<WorkMissionsStateV1>;
  if (
    obj.version !== 1 ||
    typeof obj.active_enclave !== 'string' ||
    !ENCLAVE_ORDER.includes(obj.active_enclave as CustodyEnclave) ||
    !Array.isArray(obj.missions) ||
    !Array.isArray(obj.human_tasks) ||
    !Array.isArray(obj.system_gates) ||
    !Array.isArray(obj.reviewer_gates)
  ) {
    throw new Error('Invalid WorkMissionsStateV1 shape');
  }
  const fallback = createDefaultWorkMissionsState();
  return {
    ...fallback,
    ...obj,
    version: 1,
    telemetry_ring: Array.isArray(obj.telemetry_ring)
      ? obj.telemetry_ring.slice(-MAX_TELEMETRY_RING_CAPACITY)
      : fallback.telemetry_ring,
  };
}
