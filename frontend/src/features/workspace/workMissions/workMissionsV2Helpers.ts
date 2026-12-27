/**
 * Modulo Work & Missions v2.0 Pure Helpers:
 * - 6 Built-in Mission Blueprints (`Shift+N`, §3.3)
 * - Token-Parsed Inline Quick-Add (`n`, §4.1)
 * - Drag-and-Drop / 15m Timeblock Nudging & Auto-Slot (§4.2)
 * - 5-Lane Board Drag Guard (`UI-INV-03`, `SAB-UI-03`)
 */

import {
  ENCLAVE_PROFILES,
  addMinutesToHhmm,
  hhmmToMinutes,
  type BoardLaneId,
  type CustodyEnclave,
  type EnergyBand,
  type HumanTaskItem,
  type MissionBlueprintId,
  type MissionEntityV1,
  type MissionResourceBindings,
  type SubtaskItem,
  type SystemGateNode,
  type WorkMissionsStateV1,
} from './workMissionsModel';

export interface MissionBlueprintSpec {
  id: MissionBlueprintId;
  label: string;
  tagline: string;
  defaultWeeklyHours: number;
  defaultPinnedTools: string[];
  requiredBindings: Array<keyof MissionResourceBindings>;
  scaffoldGates: Array<{
    title: string;
    engine: SystemGateNode['engine'];
    projector_plugin_id: string;
    cockpit_view_id: string;
    required_receipt_kind: string;
  }>;
  scaffoldTasks: Array<{
    title: string;
    duration_min: number;
    energy: EnergyBand;
    workflow_hint?: string;
  }>;
  defaultPremortem: { failureMode: string; tripwireCondition: string; mitigation: string };
}

export const MISSION_BLUEPRINTS: readonly MissionBlueprintSpec[] = [
  {
    id: 'security_audit',
    label: 'Multi-Substrate Security Audit',
    tagline: 'Basanos p0–p10 phase-ledger, p4 blind lanes, 3-gate PoCs & monitors',
    defaultWeeklyHours: 14,
    defaultPinnedTools: [
      'engineering.basanos_audit_cockpit',
      'engineering.basanos_cpg_explorer',
      'inbox.basanos_severity_judge',
      'security_intel.poc_exploit_verifier',
      'security_intel.cvd_disclosure_tracker',
    ],
    requiredBindings: ['repo_path', 'substrate', 'basanos_engagement_id'],
    scaffoldGates: [
      {
        title: 'p0–p3 Unattended CPG & Triage',
        engine: 'Basanos',
        projector_plugin_id: 'engineering.basanos_cpg_explorer',
        cockpit_view_id: 'audit-core-browser',
        required_receipt_kind: 'basanos.phase-ledger.json (p0..p3 CLOSED)',
      },
      {
        title: 'p5 Harness & Safety-Assumption Challenges',
        engine: 'Basanos',
        projector_plugin_id: 'engineering.basanos_audit_cockpit',
        cockpit_view_id: 'audit-core-tests',
        required_receipt_kind: 'basanos.p5_assumption_challenge-v1',
      },
      {
        title: 'p6 3-Gate PoC Reproduction',
        engine: 'Basanos',
        projector_plugin_id: 'engineering.basanos_audit_cockpit',
        cockpit_view_id: 'audit-core-tests',
        required_receipt_kind: 'basanos.p6_poc_receipt-v1',
      },
      {
        title: 'p7–p10 Report, Fix Verification & Runtime Monitors',
        engine: 'Basanos',
        projector_plugin_id: 'engineering.basanos_audit_cockpit',
        cockpit_view_id: 'audit-reports',
        required_receipt_kind: 'basanos.p10_monitor_dryrun-v1 (tp=100%, fp=0)',
      },
    ],
    scaffoldTasks: [
      {
        title: 'p4 Blind Lane Review & Safety Assumptions',
        duration_min: 90,
        energy: 'Deep',
        workflow_hint: '/audit',
      },
    ],
    defaultPremortem: {
      failureMode: 'Unchallenged safety assumption masks cross-handler invariant break',
      tripwireCondition: 'Any p4 assumption remains Pending Challenge entering p6',
      mitigation: 'Require falsification harness or explicit signed waiver (#045).',
    },
  },
  {
    id: 'stacked_pr_wave',
    label: 'Feature / Stacked-PR Wave',
    tagline: 'Change Capsule EARS spec, parallel Praxis worktrees & Anti-Slop Funnel',
    defaultWeeklyHours: 12,
    defaultPinnedTools: [
      'engineering.praxis_graph_monitor',
      'engineering.git_forge_projector',
      'engineering.techne_session_inspector',
      'inbox.diff_arbitrator',
    ],
    requiredBindings: ['repo_path', 'git_branch'],
    scaffoldGates: [
      {
        title: 'Tier Classification & EARS Capsule (#047)',
        engine: 'Praxis',
        projector_plugin_id: 'engineering.praxis_graph_monitor',
        cockpit_view_id: 'praxis-tasks',
        required_receipt_kind: 'praxis.change_capsule-v1 + Ed25519 approval',
      },
      {
        title: 'Parallel Worktree Synthesis',
        engine: 'Praxis',
        projector_plugin_id: 'engineering.praxis_graph_monitor',
        cockpit_view_id: 'praxis-tasks',
        required_receipt_kind: 'praxis.worktree_synth-v1',
      },
      {
        title: 'Anti-Slop Funnel & Diff Mutants (#048)',
        engine: 'Praxis',
        projector_plugin_id: 'engineering.praxis_graph_monitor',
        cockpit_view_id: 'praxis-tasks',
        required_receipt_kind: 'swe_antislop_gate (kill_rate >= 90%)',
      },
    ],
    scaffoldTasks: [
      {
        title: 'Merge Stacked PRs & Verify CI',
        duration_min: 45,
        energy: 'Medium',
        workflow_hint: '/implement',
      },
    ],
    defaultPremortem: {
      failureMode: 'Stacked layers drift from main and cause silent regression',
      tripwireCondition: 'Diff-mutant kill rate drops below 85% on any layer',
      mitigation: 'Enforce 6-stage Anti-Slop Funnel before merging bottom stack layer.',
    },
  },
  {
    id: 'formal_spec_proof',
    label: 'Formal Spec & Proof',
    tagline: 'Chora boundary hunt, Logos Lean4/Soufflé proof, Glossa lowering & Laplace replay',
    defaultWeeklyHours: 10,
    defaultPinnedTools: [
      'engineering.logos_proof_workbench',
      'engineering.glossa_lowering_diff',
      'engineering.chora_sweep_dashboard',
      'engineering.laplace_trace_viewer',
    ],
    requiredBindings: ['repo_path', 'spec_path'],
    scaffoldGates: [
      {
        title: 'Chora Fast Boundary Hunt',
        engine: 'Chora',
        projector_plugin_id: 'engineering.chora_sweep_dashboard',
        cockpit_view_id: 'simulations',
        required_receipt_kind: 'chora.vp1_sweep_receipt',
      },
      {
        title: 'Logos Proof & Non-Vacuity Gate',
        engine: 'Logos',
        projector_plugin_id: 'engineering.logos_proof_workbench',
        cockpit_view_id: 'engineering.logos_proof_workbench',
        required_receipt_kind: 'logos.receipt-v1 (sorry=0, cover>0)',
      },
      {
        title: 'Glossa Skeleton Lowering',
        engine: 'Logos',
        projector_plugin_id: 'engineering.glossa_lowering_diff',
        cockpit_view_id: 'engineering.glossa_lowering_diff',
        required_receipt_kind: 'glossa.lowering_diff-v1 (drift=0)',
      },
      {
        title: 'Laplace Witness Replay',
        engine: 'Logos',
        projector_plugin_id: 'engineering.laplace_trace_viewer',
        cockpit_view_id: 'engineering.laplace_trace_viewer',
        required_receipt_kind: 'laplace.receipt-v1 (epochs_diverged=0)',
      },
    ],
    scaffoldTasks: [
      {
        title: 'Draft Formal Model & Bindings',
        duration_min: 90,
        energy: 'Deep',
        workflow_hint: '/plan-change',
      },
    ],
    defaultPremortem: {
      failureMode: 'Vacuous specification passes proofs without constraining target code',
      tripwireCondition: 'cover_obligations_satisfied == 0 or bindings_sha256 mismatch',
      mitigation: 'Gate every proof receipt on non-vacuity cover checks and Glossa hash lock.',
    },
  },
  {
    id: 'hardware_bringup',
    label: 'Hardware / PCB / FPGA Bring-Up',
    tagline: 'SystemRDL crosswalk, RTL synth + CDC Soufflé, SymbiYosys SVA & bench checklist',
    defaultWeeklyHours: 12,
    defaultPinnedTools: [
      'engineering.morphe_eda_viewport',
      'lab_bench.oscilloscope_capture_lab',
      'lab_bench.logic_analyzer_decoder',
      'lab_bench.pcb_bringup_checklist',
    ],
    requiredBindings: ['morphe_design_id', 'pcb_board_id'],
    scaffoldGates: [
      {
        title: 'RTL Synth & CDC Soufflé Check',
        engine: 'Morphe',
        projector_plugin_id: 'engineering.morphe_eda_viewport',
        cockpit_view_id: 'electronics-fpga',
        required_receipt_kind: 'morphe.rtl_synth_cdc-v1',
      },
      {
        title: 'SymbiYosys SVA & Verilator Co-Sim',
        engine: 'Morphe',
        projector_plugin_id: 'engineering.morphe_eda_viewport',
        cockpit_view_id: 'electronics-fpga',
        required_receipt_kind: 'morphe.sva_cosim_receipt-v1',
      },
      {
        title: 'Chora Thermal / PDN Sweep',
        engine: 'Chora',
        projector_plugin_id: 'engineering.chora_sweep_dashboard',
        cockpit_view_id: 'simulations',
        required_receipt_kind: 'chora.pdn_thermal_envelope-v1',
      },
    ],
    scaffoldTasks: [
      {
        title: 'SystemRDL & Datasheet Crosswalk',
        duration_min: 60,
        energy: 'Deep',
        workflow_hint: '/rtl-synth',
      },
      {
        title: 'Bench Power-Rail & Bring-Up Checklist',
        duration_min: 60,
        energy: 'Medium',
      },
    ],
    defaultPremortem: {
      failureMode: 'Power sequencing overshoot or CDC metastability on first board spin',
      tripwireCondition: 'PDN ripple > 3% or unverified CDC crossing',
      mitigation: 'Require current-limited bench power-up and Morphe signoff receipt.',
    },
  },
  {
    id: 'client_consulting',
    label: 'Client Consulting Delivery',
    tagline: 'MNDA scope check, milestone delivery, outbound comms gate & ZUGFeRD handoff',
    defaultWeeklyHours: 10,
    defaultPinnedTools: [
      'legal_gov.contract_redline_vault',
      'finance.invoicing_zugferd_engine',
      'people.client_portal_bridge',
    ],
    requiredBindings: ['client_id', 'contract_id'],
    scaffoldGates: [
      {
        title: 'Outbound Comms & Redaction Gate (#052)',
        engine: 'Praxis',
        projector_plugin_id: 'inbox.outbound_comms_gate',
        cockpit_view_id: 'approvals',
        required_receipt_kind: 'inbox.outbound_comms_gate Ed25519 clearance',
      },
    ],
    scaffoldTasks: [
      { title: 'Scope & MNDA Check', duration_min: 45, energy: 'Medium' },
      { title: 'Kickoff & Encrypted Intake Portal', duration_min: 45, energy: 'Medium' },
      { title: 'Milestone Delivery & Walkthrough', duration_min: 90, energy: 'Deep' },
      { title: 'ZUGFeRD Invoice Handoff to Finance', duration_min: 30, energy: 'Low' },
    ],
    defaultPremortem: {
      failureMode: 'Scope creep erodes retainer margin or unredacted internal artifact leaks',
      tripwireCondition: 'Retainer burn > 85% before milestone sign-off',
      mitigation: 'Enforce signed SOW deltas and #052 outbound redaction gate.',
    },
  },
  {
    id: 'epistemic_research',
    label: 'Epistemic Research & ADR',
    tagline: 'Noesis corpus ingestion, Toulmin claim mapping, contradiction audit & publish gate',
    defaultWeeklyHours: 8,
    defaultPinnedTools: [
      'knowledge.noesis_corpus_navigator',
      'knowledge.toulmin_claim_mapper',
      'knowledge.contradiction_auditor',
      'notes.adr_rfc_studio',
      'notes.typst_pdf_studio',
    ],
    requiredBindings: ['noesis_kb_id', 'vault_folder'],
    scaffoldGates: [
      {
        title: 'Contradiction & Citation Span Audit',
        engine: 'Logos',
        projector_plugin_id: 'knowledge.contradiction_auditor',
        cockpit_view_id: 'evidence-claims',
        required_receipt_kind: 'noesis.citation_span_audit-v1',
      },
      {
        title: 'Epistemic Publish Gate (#049)',
        engine: 'Praxis',
        projector_plugin_id: 'inbox.epistemic_publish_gate',
        cockpit_view_id: 'approvals',
        required_receipt_kind: 'inbox.epistemic_publish_gate (TLP:CLEAR verified)',
      },
    ],
    scaffoldTasks: [
      { title: 'Corpus Ingestion (Noesis)', duration_min: 60, energy: 'Medium' },
      { title: 'Toulmin Claim Mapping & ADR Draft', duration_min: 90, energy: 'Deep' },
    ],
    defaultPremortem: {
      failureMode: 'Unverified secondary claim enters canonical ADR without primary citation span',
      tripwireCondition: 'Citation span coverage < 100% on key claims',
      mitigation: 'Require SHA-256 document span anchors before #049 publish sign-off.',
    },
  },
];

// ---------------------------------------------------------------------------
// Token-Parsed Inline Quick-Add (`n`, §4.1)
// ---------------------------------------------------------------------------

export interface ParsedQuickAddTask {
  title: string;
  missionId: string;
  startHhmm: string;
  durationMin: number;
  unscheduled: boolean;
  priority: 1 | 2 | 3 | 4;
  energy: EnergyBand;
  blockedBy: string[];
  workflowHint?: string;
  subtasks: SubtaskItem[];
}

export function parseQuickAddTokens(
  rawInput: string,
  defaultMissionId: string,
  suggestedSlotHhmm: string,
): ParsedQuickAddTask {
  let working = rawInput.trim();
  let missionId = defaultMissionId;
  let durationMin = 45;
  let startHhmm = suggestedSlotHhmm;
  let unscheduled = true;
  let priority: 1 | 2 | 3 | 4 = 2;
  let energy: EnergyBand = 'Medium';
  const blockedBy: string[] = [];
  let workflowHint: string | undefined;
  const subtasks: SubtaskItem[] = [];

  // Extract trailing `sub: A; B; C` first so semicolons don't collide with other tokens
  const subMatch = /\bsub:\s*(.+)$/i.exec(working);
  if (subMatch) {
    const rawSubs = subMatch[1]
      .split(';')
      .map((s) => s.trim())
      .filter(Boolean);
    rawSubs.forEach((title, idx) => {
      subtasks.push({ id: `sub-${Date.now()}-${idx}`, title, done: false });
    });
    working = working.slice(0, subMatch.index).trim();
  }

  // @M-14 mission binding
  working = working.replace(/@([A-Za-z0-9_-]+)/g, (_m, id: string) => {
    missionId = id.toUpperCase();
    return '';
  });

  // Explicit range `09:30-10:30`
  working = working.replace(
    /\b(\d{1,2}:\d{2})-(\d{1,2}:\d{2})\b/g,
    (_m, startRaw: string, endRaw: string) => {
      const sPad = startRaw.length === 4 ? `0${startRaw}` : startRaw;
      const ePad = endRaw.length === 4 ? `0${endRaw}` : endRaw;
      const diff = hhmmToMinutes(ePad) - hhmmToMinutes(sPad);
      startHhmm = sPad;
      if (diff >= 15) durationMin = diff;
      unscheduled = false;
      return '';
    },
  );

  // Duration `~45m` or `~2h`
  working = working.replace(/~(\d+(?:\.\d+)?)(m|h)\b/gi, (_m, val: string, unit: string) => {
    const n = Number(val);
    if (Number.isFinite(n) && n > 0) {
      durationMin = unit.toLowerCase() === 'h' ? Math.round(n * 60) : Math.round(n);
    }
    return '';
  });

  // Priority `!crit` | `!high` | `!med` | `!low`
  working = working.replace(/!(crit|high|med|low)\b/gi, (_m, p: string) => {
    const lower = p.toLowerCase();
    if (lower === 'crit') {
      priority = 1;
      energy = 'Deep';
    } else if (lower === 'high') {
      priority = 2;
      energy = 'Deep';
    } else if (lower === 'med') {
      priority = 3;
      energy = 'Medium';
    } else {
      priority = 4;
      energy = 'Low';
    }
    return '';
  });

  // Dependencies `dep:T-104`
  working = working.replace(/\bdep:([A-Za-z0-9_-]+)\b/gi, (_m, depId: string) => {
    blockedBy.push(depId);
    return '';
  });

  // Slash workflow `/implement`, `/audit`, `/rtl-synth`, etc.
  working = working.replace(/(?:^|\s)(\/[a-z][a-z0-9-]*)\b/gi, (_m, wf: string) => {
    workflowHint = wf.toLowerCase();
    return ' ';
  });

  const cleanTitle = working.replace(/\s+/g, ' ').trim();
  return {
    title: cleanTitle || 'Untitled task',
    missionId,
    startHhmm,
    durationMin: Math.max(15, Math.round(durationMin / 15) * 15),
    unscheduled,
    priority,
    energy,
    blockedBy,
    workflowHint,
    subtasks,
  };
}

// ---------------------------------------------------------------------------
// 15-Minute Schedule Grid Snap, Free Gap Finder & Auto-Slot (§4.2)
// ---------------------------------------------------------------------------

export function minutesToHhmm(totalMin: number): string {
  const clamped = Math.max(6 * 60, Math.min(22 * 60, Math.round(totalMin / 15) * 15));
  const hh = String(Math.floor(clamped / 60)).padStart(2, '0');
  const mm = String(clamped % 60).padStart(2, '0');
  return `${hh}:${mm}`;
}

export function findNextFreeSlot(
  state: WorkMissionsStateV1,
  enclave: CustodyEnclave,
  durationMin: number,
  extraBusyIntervals: Array<{ startMin: number; endMin: number }> = [],
): string {
  const busy: Array<{ startMin: number; endMin: number }> = [
    ...extraBusyIntervals,
    ...state.human_tasks
      .filter((t) => !t.completed && !t.deferred_next_cycle && !t.unscheduled)
      .map((t) => {
        const s = hhmmToMinutes(t.start_hhmm);
        return { startMin: s, endMin: s + t.duration_min };
      }),
    ...state.breaks
      .filter((b) => b.custody_tier === enclave)
      .map((b) => {
        const s = hhmmToMinutes(b.start_hhmm);
        return { startMin: s, endMin: s + b.duration_min };
      }),
  ].sort((a, b) => a.startMin - b.startMin);

  const dayStart = 8 * 60;
  const dayEnd = 19 * 60;
  for (let candidate = dayStart; candidate + durationMin <= dayEnd; candidate += 15) {
    const cEnd = candidate + durationMin;
    const conflict = busy.some((b) => candidate < b.endMin && cEnd > b.startMin);
    if (!conflict) return minutesToHhmm(candidate);
  }
  return '17:00';
}

export function autoSlotUnscheduledTasks(
  state: WorkMissionsStateV1,
  enclave: CustodyEnclave = state.active_enclave,
  extraBusyIntervals: Array<{ startMin: number; endMin: number }> = [],
): WorkMissionsStateV1 {
  let working = state;
  const unscheduledIds = state.human_tasks
    .filter((t) => t.custody_tier === enclave && !t.completed && !t.deferred_next_cycle && t.unscheduled)
    .sort((a, b) => a.priority - b.priority)
    .map((t) => t.id);

  for (const id of unscheduledIds) {
    const task = working.human_tasks.find((t) => t.id === id);
    if (!task) continue;
    const slot = findNextFreeSlot(working, enclave, task.duration_min, extraBusyIntervals);
    working = {
      ...working,
      human_tasks: working.human_tasks.map((t) =>
        t.id === id ? { ...t, start_hhmm: slot, unscheduled: false } : t,
      ),
    };
  }
  return working;
}

export function nudgeTaskTimeblock(
  state: WorkMissionsStateV1,
  taskId: string,
  deltaStartMin: number,
  deltaDurationMin: number,
): WorkMissionsStateV1 {
  return {
    ...state,
    human_tasks: state.human_tasks.map((t) => {
      if (t.id !== taskId) return t;
      const nextStart = minutesToHhmm(hhmmToMinutes(t.start_hhmm) + deltaStartMin);
      const nextDuration = Math.max(15, Math.min(240, t.duration_min + deltaDurationMin));
      return { ...t, start_hhmm: nextStart, duration_min: nextDuration, unscheduled: false };
    }),
  };
}

// ---------------------------------------------------------------------------
// 5-Lane Board Drag-and-Drop with `UI-INV-03` / `SAB-UI-03` Guard
// ---------------------------------------------------------------------------

export type BoardDropOutcome =
  | { allowed: true; nextState: WorkMissionsStateV1 }
  | { allowed: false; reason: string };

export function moveItemToBoardLane(
  state: WorkMissionsStateV1,
  itemId: string,
  targetLane: BoardLaneId,
): BoardDropOutcome {
  // System gate nodes (`◈`) NEVER move manually on drag-and-drop (UI-INV-03 / SAB-UI-03)
  const sysGate = state.system_gates.find((g) => g.id === itemId);
  if (sysGate) {
    return {
      allowed: false,
      reason: `Attested System Gate ◈ (${sysGate.engine}) cannot be moved manually to "${targetLane}". Pending machine receipt: ${sysGate.required_receipt_kind}.`,
    };
  }

  const task = state.human_tasks.find((t) => t.id === itemId);
  if (!task) {
    return { allowed: true, nextState: state };
  }

  if (targetLane === 'in_flight_agent') {
    return {
      allowed: false,
      reason: 'Launch a Praxis workflow (r) to assign a task to an automated agent lane.',
    };
  }

  const completed = targetLane === 'verified';
  const boardLane = targetLane === 'verified' ? undefined : targetLane;
  return {
    allowed: true,
    nextState: {
      ...state,
      human_tasks: state.human_tasks.map((t) =>
        t.id === itemId ? { ...t, completed, board_lane: boardLane } : t,
      ),
    },
  };
}

// ---------------------------------------------------------------------------
// Mission Creation From Blueprint (`Shift+N`, §3.3)
// ---------------------------------------------------------------------------

export function buildMissionFromBlueprint(
  state: WorkMissionsStateV1,
  opts: {
    blueprintId: MissionBlueprintId;
    title: string;
    weeklyHoursTarget: number;
    bindings: MissionResourceBindings;
    activateImmediately?: boolean;
  },
): { mission: MissionEntityV1; tasks: HumanTaskItem[]; gates: SystemGateNode[] } {
  const bp = MISSION_BLUEPRINTS.find((b) => b.id === opts.blueprintId);
  const nextNum = state.missions.length + 14;
  const missionId = `M-${nextNum}`;
  const enclave = state.active_enclave;
  const tlp = ENCLAVE_PROFILES[enclave].defaultTlp;
  const today = new Date();
  const target = new Date(today.getTime() + 21 * 86400 * 1000).toISOString().slice(0, 10);

  const mission: MissionEntityV1 = {
    schema: 'modulo.mission-entity-v1',
    mission_id: missionId,
    title: opts.title.trim(),
    status: 'staged',
    custody_tier: enclave,
    tlp,
    okr_parent: '[[OKR-2027-Q1-Sovereign-Assurance]]',
    wip_slot: null,
    blueprint_id: opts.blueprintId,
    weekly_hours_target: opts.weeklyHoursTarget,
    target_date: target,
    resource_bindings: opts.bindings,
    pinned_tool_ids: bp ? [...bp.defaultPinnedTools] : [],
    chora_forecast: {
      receipt_ref: `chora:vp1:${missionId.toLowerCase()}`,
      p50_date: 'In 14d',
      p80_date: 'In 19d',
      p95_date: 'In 25d',
    },
    linked_praxis_graphs: [],
    linked_repos: opts.bindings.repo_path ? [opts.bindings.repo_path] : [],
    charter_markdown: [
      `# ${missionId}: ${opts.title.trim()}`,
      '',
      bp ? `Blueprint: **${bp.label}** — ${bp.tagline}.` : 'Custom sovereign mission.',
      '',
      '## Bound Context',
      ...Object.entries(opts.bindings)
        .filter(([, v]) => Boolean(v))
        .map(([k, v]) => `- \`${k}\`: \`${v}\``),
    ].join('\n'),
    wikilinks: [],
    decisions: [],
    premortems: bp
      ? [
          {
            id: `pm-${missionId.toLowerCase()}-1`,
            failureMode: bp.defaultPremortem.failureMode,
            tripwireCondition: bp.defaultPremortem.tripwireCondition,
            status: 'clear',
            mitigation: bp.defaultPremortem.mitigation,
          },
        ]
      : [],
    waiting_for: [],
    revision: 1,
    logged_focus_minutes: 0,
  };

  let slotCursor = '10:00';
  const tasks: HumanTaskItem[] = (bp?.scaffoldTasks ?? []).map((t, idx) => {
    const start = slotCursor;
    slotCursor = addMinutesToHhmm(slotCursor, t.duration_min + 15);
    return {
      kind: 'human_task',
      id: `ht-${missionId.toLowerCase()}-${idx + 1}`,
      mission_id: missionId,
      custody_tier: enclave,
      title: t.title,
      start_hhmm: start,
      duration_min: t.duration_min,
      priority: idx === 0 ? 1 : 2,
      energy: t.energy,
      completed: false,
      unscheduled: true,
      spec_markdown: `Scaffolded from ${bp?.label ?? 'Custom'} blueprint for ${missionId}.`,
      wikilinks: [],
      blocked_by: [],
      logged_minutes: 0,
      workflow_hint: t.workflow_hint,
      board_lane: 'ready',
    };
  });

  const gates: SystemGateNode[] = (bp?.scaffoldGates ?? []).map((g, idx) => ({
    kind: 'system_gate',
    id: `sg-${missionId.toLowerCase()}-${idx + 1}`,
    mission_id: missionId,
    custody_tier: enclave,
    title: g.title,
    start_hhmm: addMinutesToHhmm('09:00', idx * 45),
    duration_min: 45,
    state: idx === 0 ? 'QUEUED_CELL' : 'PAUSED_HUMAN_GATE',
    engine: g.engine,
    projector_plugin_id: g.projector_plugin_id,
    cockpit_view_id: g.cockpit_view_id,
    required_receipt_kind: g.required_receipt_kind,
    receipt_digest: null,
    blocked_by: idx > 0 ? [`sg-${missionId.toLowerCase()}-${idx}`] : [],
  }));

  return { mission, tasks, gates };
}
