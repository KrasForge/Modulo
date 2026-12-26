/**
 * ADR-0021 (`LOGOS-223`, `LOGOS-226`, `LOGOS-227`, `LOGOS-238`) canonical wire contracts and
 * pure fail-closed evaluation helpers for Modulo Logos workbenches:
 * - `#059` `engineering.logos_proof_workbench` (`stateless_projector`, 0 DB writes)
 * - `#060` `engineering.glossa_lowering_diff` (`stateless_projector`, 0 DB writes)
 * - `#100` `data_science.optimization_solver_desk` (HiGHS 1.16.1 LP/MILP/QP)
 * - `#043` `inbox.unified_triage_queue` (Clingo 5.7 blocker ranker & minimal UNSAT core)
 */

export const LOGOS_PROOF_WORKBENCH_PLUGIN_ID = 'engineering.logos_proof_workbench';
export const LOGOS_PROOF_WORKBENCH_PLUGIN_NUMBER = 59;
export const GLOSSA_LOWERING_DIFF_PLUGIN_ID = 'engineering.glossa_lowering_diff';
export const GLOSSA_LOWERING_DIFF_PLUGIN_NUMBER = 60;
export const OPTIMIZATION_SOLVER_DESK_PLUGIN_ID = 'data_science.optimization_solver_desk';
export const OPTIMIZATION_SOLVER_DESK_PLUGIN_NUMBER = 100;
export const UNIFIED_TRIAGE_QUEUE_PLUGIN_ID = 'inbox.unified_triage_queue';
export const UNIFIED_TRIAGE_QUEUE_PLUGIN_NUMBER = 43;

export const STANDARD_LEAN_AXIOMS: readonly string[] = [
  'propext',
  'Classical.choice',
  'Quot.sound',
];

const STANDARD_LEAN_AXIOM_SET = new Set(STANDARD_LEAN_AXIOMS);
const VACUITY_GATED_SPECS = new Set([
  'tla+',
  'tlc',
  'apalache',
  'sva',
  'symbiyosys',
  'systemrdl',
  'logos.model-v1',
]);

export type LogosVerdict =
  | 'PROVEN_UNBOUNDED'
  | 'VERIFIED_BOUNDED'
  | 'OPTIMAL_SAT'
  | 'REFUTED'
  | 'UNSAT'
  | 'VACUOUS_SPEC_ERROR'
  | 'UNSOUND_AXIOM_ERROR'
  | 'UNKNOWN_OR_TIMEOUT';

export interface LogosReceiptV1 {
  schema: 'logos.receipt-v1';
  receipt_id: string;
  verdict: LogosVerdict;
  spec_kind?: string;
  solver_digests: Record<string, string>;
  input_sha256: string;
  lean_axioms_used: string[];
  sorry_count?: number;
  cover_obligations_satisfied: number;
  bindings_sha256: string;
  heavy_flock_wait_ms: number;
  lane?: 'fast' | 'heavy';
}

export interface LogosArchViolation {
  rule_id: string;
  severity: 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
  subject_id: string;
  plugin_number: number;
  file: string;
  line: number;
  message: string;
}

export interface LogosArchVerdictV1 {
  schema: 'logos.arch_verdict-v1';
  pack_id: string;
  pack_binary_sha256: string;
  facts_merkle_root: string;
  status: 'PASS' | 'VIOLATION';
  wall_ms: number;
  closed_world_parity_verified?: boolean;
  registered_plugin_count?: number;
  violations: LogosArchViolation[];
}

export type LogosWitnessKind =
  | 'state_trace'
  | 'waveform_coi'
  | 'input_assignment'
  | 'unsat_core';

export interface LogosWitnessV1 {
  schema: 'logos.witness-v1';
  witness_id: string;
  witness_kind: LogosWitnessKind;
  solver: string;
  source_receipt_id: string;
  summary: string;
  steps?: Array<Record<string, unknown>>;
  unsat_core_atoms?: string[];
}

export interface LogosParameterClamp {
  expr: string;
  proven: boolean;
}

export interface LogosEnvelopeV1 {
  schema: 'logos.envelope-v1';
  source_receipt_id: string;
  solver: string;
  proof_status: LogosVerdict;
  non_vacuous_covers_hit: number;
  operating_bounds: {
    max_sustained_toggle_alpha: number;
    max_burst_toggle_alpha: number;
    max_burst_window_cycles: number;
    legal_power_states: string[];
    parameter_clamps: LogosParameterClamp[];
  };
}

export interface FailClosedBanner {
  code: string;
  severity: 'CRITICAL' | 'HIGH';
  sabotage_gate: string;
  message: string;
}

export interface EvaluatedReceiptAudit {
  effectiveVerdict: LogosVerdict;
  failClosed: boolean;
  leanAxiomWhitelistPassed: boolean;
  nonStandardAxioms: string[];
  nonVacuityPassed: boolean;
  banners: FailClosedBanner[];
}

/**
 * Pure fail-closed audit implementing `LOGOS-INV-02` (`SAB-LOGOS-01` non-vacuity and
 * `SAB-LOGOS-02` Lean 4 standard-axiom whitelist with zero `sorry`).
 */
export function evaluateReceiptFailClosed(receipt: LogosReceiptV1): EvaluatedReceiptAudit {
  const banners: FailClosedBanner[] = [];
  const nonStandardAxioms = (receipt.lean_axioms_used ?? []).filter(
    (ax) => ax.trim().length > 0 && !STANDARD_LEAN_AXIOM_SET.has(ax.trim()),
  );
  const sorryCount = receipt.sorry_count ?? 0;
  const leanAxiomWhitelistPassed =
    receipt.verdict !== 'UNSOUND_AXIOM_ERROR' && sorryCount <= 0 && nonStandardAxioms.length === 0;

  const specKind = (receipt.spec_kind ?? '').trim().toLowerCase();
  const claimsProof =
    receipt.verdict === 'PROVEN_UNBOUNDED' || receipt.verdict === 'VERIFIED_BOUNDED';
  const vacuousByCover =
    claimsProof && VACUITY_GATED_SPECS.has(specKind) && receipt.cover_obligations_satisfied <= 0;
  const nonVacuityPassed = receipt.verdict !== 'VACUOUS_SPEC_ERROR' && !vacuousByCover;

  let effectiveVerdict: LogosVerdict = receipt.verdict;

  if (!nonVacuityPassed) {
    effectiveVerdict = 'VACUOUS_SPEC_ERROR';
    banners.push({
      code: 'VACUOUS_SPEC_ERROR',
      severity: 'CRITICAL',
      sabotage_gate: 'SAB-LOGOS-01',
      message: `Vacuous proof rejected fail-closed (cover_obligations_satisfied=${receipt.cover_obligations_satisfied}); antecedent never fires.`,
    });
  }

  if (!leanAxiomWhitelistPassed) {
    effectiveVerdict = 'UNSOUND_AXIOM_ERROR';
    const parts: string[] = [];
    if (sorryCount > 0) parts.push(`sorry_count=${sorryCount}`);
    if (nonStandardAxioms.length > 0) parts.push(`forbidden_axioms=[${nonStandardAxioms.join(', ')}]`);
    if (parts.length === 0) parts.push('verdict=UNSOUND_AXIOM_ERROR');
    banners.push({
      code: 'UNSOUND_AXIOM_ERROR',
      severity: 'CRITICAL',
      sabotage_gate: 'SAB-LOGOS-02',
      message: `Lean 4 axiom audit failed closed (${parts.join('; ')}); strictly {propext, Classical.choice, Quot.sound} permitted.`,
    });
  }

  return {
    effectiveVerdict,
    failClosed: !nonVacuityPassed || !leanAxiomWhitelistPassed,
    leanAxiomWhitelistPassed,
    nonStandardAxioms,
    nonVacuityPassed,
    banners,
  };
}

export type GlossaLoweringTarget =
  | 'rust'
  | 'c'
  | 'wasm'
  | 'chora'
  | 'systemverilog'
  | 'sv_csr'
  | 'rust_pac'
  | 'c_hdr';

export interface GlossaDiffLine {
  spec_line_number: number | null;
  spec_line: string;
  lowered_line_number: number | null;
  lowered_line: string;
  status: 'UNCHANGED' | 'LOWERED' | 'SPEC_ONLY' | 'EMITTED';
}

export interface GlossaLoweringSpecInput {
  spec_id: string;
  spec_format: 'logos.model-v1' | 'SystemRDL' | string;
  target: GlossaLoweringTarget;
  spec_source: string;
  lowered_source: string;
  systemrdl_sha256: string;
  expected_systemrdl_sha256: string;
  bindings_sha256: string;
  expected_bindings_sha256: string;
  source_receipt?: LogosReceiptV1;
}

export interface EvaluatedGlossaLowering {
  driftStatus: 'IN_SYNC' | 'DRIFT_DETECTED';
  driftReasons: string[];
  preEmitProofPassed: boolean;
  emitBlocked: boolean;
  preEmitVerdict: LogosVerdict;
  banners: FailClosedBanner[];
  diffLines: GlossaDiffLine[];
}

export function evaluateGlossaLowering(input: GlossaLoweringSpecInput): EvaluatedGlossaLowering {
  const driftReasons: string[] = [];
  if (input.expected_systemrdl_sha256 !== input.systemrdl_sha256) {
    driftReasons.push(
      `systemrdl_sha256 mismatch (expected ${input.expected_systemrdl_sha256}, observed ${input.systemrdl_sha256})`,
    );
  }
  if (input.expected_bindings_sha256 !== input.bindings_sha256) {
    driftReasons.push(
      `bindings_sha256 mismatch (expected ${input.expected_bindings_sha256}, observed ${input.bindings_sha256})`,
    );
  }
  const driftStatus: 'IN_SYNC' | 'DRIFT_DETECTED' =
    driftReasons.length === 0 ? 'IN_SYNC' : 'DRIFT_DETECTED';

  const banners: FailClosedBanner[] = [];
  let preEmitProofPassed = false;
  let preEmitVerdict: LogosVerdict = 'UNKNOWN_OR_TIMEOUT';

  if (!input.source_receipt) {
    banners.push({
      code: 'PRE_EMIT_PROOF_MISSING',
      severity: 'CRITICAL',
      sabotage_gate: 'LOGOS-INV-02',
      message: 'Glossa pre-emit proof gate requires a verified Plane 3/Plane 4 logos.receipt-v1.',
    });
  } else {
    const audit = evaluateReceiptFailClosed(input.source_receipt);
    preEmitVerdict = audit.effectiveVerdict;
    banners.push(...audit.banners);
    preEmitProofPassed =
      !audit.failClosed &&
      (preEmitVerdict === 'PROVEN_UNBOUNDED' || preEmitVerdict === 'VERIFIED_BOUNDED');
    if (!preEmitProofPassed && banners.length === 0) {
      banners.push({
        code: 'PRE_EMIT_PROOF_BLOCKED',
        severity: 'CRITICAL',
        sabotage_gate: 'LOGOS-INV-02',
        message: `Glossa emit blocked: source proof verdict is ${preEmitVerdict}.`,
      });
    }
  }

  if (driftReasons.length > 0) {
    banners.push({
      code: 'BINDINGS_OR_RDL_DRIFT',
      severity: 'HIGH',
      sabotage_gate: 'SAB-HW-03',
      message: driftReasons.join('; '),
    });
  }

  const specLines = input.spec_source ? input.spec_source.split(/\r?\n/) : [];
  const loweredLines = input.lowered_source ? input.lowered_source.split(/\r?\n/) : [];
  const max = Math.max(specLines.length, loweredLines.length);
  const diffLines: GlossaDiffLine[] = [];
  for (let i = 0; i < max; i += 1) {
    const s = i < specLines.length ? specLines[i] : null;
    const l = i < loweredLines.length ? loweredLines[i] : null;
    let status: GlossaDiffLine['status'];
    if (s !== null && l !== null) {
      status = s.trim() === l.trim() ? 'UNCHANGED' : 'LOWERED';
    } else if (s !== null) {
      status = 'SPEC_ONLY';
    } else {
      status = 'EMITTED';
    }
    diffLines.push({
      spec_line_number: s === null ? null : i + 1,
      spec_line: s ?? '',
      lowered_line_number: l === null ? null : i + 1,
      lowered_line: l ?? '',
      status,
    });
  }

  return {
    driftStatus,
    driftReasons,
    preEmitProofPassed,
    emitBlocked: !preEmitProofPassed,
    preEmitVerdict,
    banners,
    diffLines,
  };
}

export interface OptVariableSpec {
  name: string;
  lower_bound: number;
  upper_bound?: number | null;
  integer?: boolean;
  objective_coeff: number;
  quadratic_coeff?: number;
}

export interface OptConstraintSpec {
  name: string;
  coefficients: Record<string, number>;
  relation: '<=' | '>=' | '=';
  rhs: number;
}

export interface OptimizationModelSpec {
  model_id: string;
  problem_type: 'LP' | 'MILP' | 'QP';
  sense: 'MIN' | 'MAX';
  variables: OptVariableSpec[];
  constraints: OptConstraintSpec[];
  requested_threads: number;
  cgroup_cpu_quota: number;
}

export interface OptimizationSolutionReceipt {
  model_id: string;
  problem_type: 'LP' | 'MILP' | 'QP';
  sense: 'MIN' | 'MAX';
  solver: string;
  effective_threads: number;
  cgroup_cpu_quota: number;
  thread_bound_clamped: boolean;
  verdict: 'OPTIMAL_SAT' | 'UNSAT' | 'UNKNOWN_OR_TIMEOUT';
  objective_value: number | null;
  primal_variables: Record<string, number>;
  shadow_prices: Record<string, number>;
  unsat_core_atoms?: string[];
}

export interface BlockerQueueItem {
  item_id: string;
  title: string;
  domain: string;
  priority: number;
  deadline_hours: number | null;
  estimated_hours: number;
  downstream_praxis_blocked_count: number;
  blocked_by: string[];
  hard_deadline: boolean;
}

export interface RankedBlockerItem {
  rank: number;
  item_id: string;
  title: string;
  domain: string;
  priority: number;
  deadline_hours: number | null;
  estimated_hours: number;
  downstream_praxis_blocked_count: number;
  transitive_unblocks_count: number;
  effective_priority_score: number;
  blocked_by: string[];
}

export interface BlockerRankingResult {
  status: 'OPTIMAL_SAT' | 'UNSAT';
  solver: string;
  ordered_queue: RankedBlockerItem[];
  unsat_core_atoms: string[];
  summary?: string;
}

/**
 * Deterministic client-side Clingo `#043` blocker ranker mirror so UI previews match
 * `/api/logos/inbox/rank-blockers` even offline or before backend submission.
 */
export function rankBlockersPreview(
  items: BlockerQueueItem[],
  availableTriageHours?: number | null,
): BlockerRankingResult {
  const byId = new Map<string, BlockerQueueItem>();
  for (const item of items) {
    byId.set(item.item_id, item);
  }
  const depsOf = new Map<string, string[]>();
  const dependentsOf = new Map<string, string[]>();
  for (const item of items) {
    depsOf.set(item.item_id, [...item.blocked_by]);
    dependentsOf.set(item.item_id, []);
  }
  for (const item of items) {
    for (const dep of item.blocked_by) {
      if (dependentsOf.has(dep)) {
        dependentsOf.get(dep)!.push(item.item_id);
      }
    }
  }

  // Shortest cycle check (BFS from each node)
  let bestCycle: string[] = [];
  for (const start of byId.keys()) {
    const parent = new Map<string, string>();
    const queue: string[] = [];
    for (const next of depsOf.get(start) ?? []) {
      if (next === start) {
        bestCycle = [start];
        break;
      }
      if (!parent.has(next)) {
        parent.set(next, start);
        queue.push(next);
      }
    }
    if (bestCycle.length === 1) break;
    while (queue.length > 0) {
      const cur = queue.shift()!;
      for (const next of depsOf.get(cur) ?? []) {
        if (next === start) {
          const cycle: string[] = [start];
          let step = cur;
          while (step !== start) {
            cycle.push(step);
            step = parent.get(step)!;
          }
          cycle.reverse();
          if (bestCycle.length === 0 || cycle.length < bestCycle.length) {
            bestCycle = cycle;
          }
          queue.length = 0;
          break;
        }
        if (!parent.has(next)) {
          parent.set(next, cur);
          queue.push(next);
        }
      }
    }
  }

  if (bestCycle.length > 0) {
    const atoms: string[] = [];
    for (let i = 0; i < bestCycle.length; i += 1) {
      const a = bestCycle[i];
      const b = bestCycle[(i + 1) % bestCycle.length];
      atoms.push(`cycle_dep(${a},${b})`);
    }
    for (const n of bestCycle) {
      atoms.push(`circular_blocker(${n})`);
    }
    return {
      status: 'UNSAT',
      solver: 'clingo-5.7',
      ordered_queue: [],
      unsat_core_atoms: atoms,
      summary: `Circular blocker dependency detected across ${bestCycle.length} item(s).`,
    };
  }

  // Hard deadline budget check
  const hardItems = items.filter((i) => i.hard_deadline);
  const hardHours = hardItems.reduce((sum, i) => sum + Math.max(0, i.estimated_hours), 0);
  if (
    availableTriageHours !== undefined &&
    availableTriageHours !== null &&
    hardHours > availableTriageHours + 1e-9
  ) {
    const atoms = hardItems.map(
      (i) =>
        `deadline_conflict(${i.item_id},deadline=${i.deadline_hours ?? 'none'}h,est=${i.estimated_hours}h)`,
    );
    atoms.push(`triage_budget_hours(${availableTriageHours})`);
    return {
      status: 'UNSAT',
      solver: 'clingo-5.7',
      ordered_queue: [],
      unsat_core_atoms: atoms,
      summary: 'Hard blocker deadlines exceed available triage capacity.',
    };
  }

  // Kahn topological sort ordered by transitive unblocks + deadline + priority
  const transitiveUnblocks = new Map<string, number>();
  for (const id of byId.keys()) {
    const visited = new Set<string>();
    const stack = [...(dependentsOf.get(id) ?? [])];
    while (stack.length > 0) {
      const next = stack.pop()!;
      if (!visited.has(next)) {
        visited.add(next);
        stack.push(...(dependentsOf.get(next) ?? []));
      }
    }
    let total = byId.get(id)!.downstream_praxis_blocked_count;
    for (const d of visited) {
      total += Math.max(1, byId.get(d)!.downstream_praxis_blocked_count);
    }
    transitiveUnblocks.set(id, total);
  }

  const scoreOf = (id: string): number => {
    const item = byId.get(id)!;
    const unblocks = transitiveUnblocks.get(id) ?? 0;
    const urgency =
      item.deadline_hours !== null && Number.isFinite(item.deadline_hours)
        ? 100 / Math.max(1, item.deadline_hours)
        : 0;
    return Math.round((unblocks * 15 + item.priority * 5 + urgency + (item.hard_deadline ? 25 : 0)) * 100) / 100;
  };

  const inDeg = new Map<string, number>();
  for (const id of byId.keys()) {
    inDeg.set(id, (depsOf.get(id) ?? []).length);
  }

  const ready = [...byId.keys()].filter((id) => (inDeg.get(id) ?? 0) === 0);
  const ordered: RankedBlockerItem[] = [];
  let rank = 1;
  while (ready.length > 0) {
    ready.sort((a, b) => scoreOf(b) - scoreOf(a) || a.localeCompare(b));
    const id = ready.shift()!;
    const item = byId.get(id)!;
    ordered.push({
      rank: rank++,
      item_id: id,
      title: item.title,
      domain: item.domain,
      priority: item.priority,
      deadline_hours: item.deadline_hours,
      estimated_hours: item.estimated_hours,
      downstream_praxis_blocked_count: item.downstream_praxis_blocked_count,
      transitive_unblocks_count: transitiveUnblocks.get(id) ?? 0,
      effective_priority_score: scoreOf(id),
      blocked_by: item.blocked_by,
    });
    for (const dep of dependentsOf.get(id) ?? []) {
      const nextDeg = (inDeg.get(dep) ?? 1) - 1;
      inDeg.set(dep, nextDeg);
      if (nextDeg === 0) {
        ready.push(dep);
      }
    }
  }

  return {
    status: 'OPTIMAL_SAT',
    solver: 'clingo-5.7',
    ordered_queue: ordered,
    unsat_core_atoms: [],
  };
}
