import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GlossaLoweringDiff } from '../GlossaLoweringDiff';
import { LogosProofWorkbench } from '../LogosProofWorkbench';
import { OptimizationSolverDesk } from '../OptimizationSolverDesk';
import type {
  BlockerQueueItem,
  GlossaLoweringSpecInput,
  LogosArchVerdictV1,
  LogosEnvelopeV1,
  LogosReceiptV1,
  LogosWitnessV1,
  OptimizationModelSpec,
  OptimizationSolutionReceipt,
} from '../logosContracts';

const CLEAN_RECEIPT: LogosReceiptV1 = {
  schema: 'logos.receipt-v1',
  receipt_id: 'rcpt_logos_01JG9_clean',
  verdict: 'PROVEN_UNBOUNDED',
  spec_kind: 'lean4',
  solver_digests: {
    'lean-4.36.0': 'sha256:1111222233334444',
    'souffle-2.5': 'sha256:5555666677778888',
  },
  input_sha256: 'sha256:aaaa1111',
  lean_axioms_used: ['propext', 'Classical.choice', 'Quot.sound'],
  sorry_count: 0,
  cover_obligations_satisfied: 14,
  bindings_sha256: 'sha256:bbbb2222',
  heavy_flock_wait_ms: 0,
  lane: 'fast',
};

const CLEAN_ARCH_VERDICT: LogosArchVerdictV1 = {
  schema: 'logos.arch_verdict-v1',
  pack_id: 'pack-modulo-custody-v1',
  pack_binary_sha256: 'sha256:pack1234',
  facts_merkle_root: 'sha256:merkle5678',
  status: 'PASS',
  wall_ms: 42,
  closed_world_parity_verified: true,
  registered_plugin_count: 200,
  violations: [],
};

const STATE_TRACE_WITNESS: LogosWitnessV1 = {
  schema: 'logos.witness-v1',
  witness_id: 'wit_trace_01',
  witness_kind: 'state_trace',
  solver: 'tlc',
  source_receipt_id: 'rcpt_logos_01JG9_clean',
  summary: 'Cover witness reaching COMMITTED state in 2 transitions.',
  steps: [
    { step: 0, state: 'INIT' },
    { step: 1, state: 'COMMITTED' },
  ],
};

const SAMPLE_ENVELOPE: LogosEnvelopeV1 = {
  schema: 'logos.envelope-v1',
  source_receipt_id: 'rcpt_logos_01JG9_clean',
  solver: 'bitwuzla-0.11.1+sby',
  proof_status: 'PROVEN_UNBOUNDED',
  non_vacuous_covers_hit: 14,
  operating_bounds: {
    max_sustained_toggle_alpha: 0.27,
    max_burst_toggle_alpha: 0.42,
    max_burst_window_cycles: 64,
    legal_power_states: ['RETENTION', 'NOMINAL_1V8', 'TURBO_1V95'],
    parameter_clamps: [{ expr: 'lease_timeout_ms >= 3 * max_fsync_stall_ms', proven: true }],
  },
};

describe('ADR-0021 Modulo Logos workbenches (#059, #060, #100, #043)', () => {
  it('LogosProofWorkbench (#059) projects receipts, Lean axiom whitelist, cover count, witnesses, and envelopes with 0 DB writes', () => {
    render(
      <LogosProofWorkbench
        receipt={CLEAN_RECEIPT}
        archVerdict={CLEAN_ARCH_VERDICT}
        witness={STATE_TRACE_WITNESS}
        envelope={SAMPLE_ENVELOPE}
      />,
    );

    const wb = screen.getByTestId('logos-proof-workbench');
    expect(wb).toHaveAttribute('data-plugin-id', 'engineering.logos_proof_workbench');
    expect(wb).toHaveAttribute('data-plugin-number', '59');
    expect(wb).toHaveAttribute('data-storage', 'stateless_projector');
    expect(wb).toHaveAttribute('data-db-writes', '0');
    expect(wb).toHaveAttribute('data-fail-closed', 'false');

    expect(screen.getByTestId('logos-verdict-badge')).toHaveTextContent('PROVEN_UNBOUNDED');
    expect(screen.getByTestId('logos-lean-axiom-badge')).toHaveTextContent('WHITELIST PASS (3/3)');
    expect(screen.getByTestId('logos-cover-count-badge')).toHaveTextContent('14 covers satisfied');
    expect(screen.getByTestId('logos-solver-digests')).toHaveTextContent('lean-4.36.0');
    expect(screen.getByTestId('logos-arch-status-badge')).toHaveTextContent('PASS · 42ms');
    expect(screen.getByTestId('logos-witness-trace')).toHaveTextContent('wit_trace_01');
    expect(screen.getByTestId('logos-envelope-panel')).toHaveTextContent('max_sustained_alpha=0.27');
  });

  it('LogosProofWorkbench fails closed with VACUOUS_SPEC_ERROR and UNSOUND_AXIOM_ERROR banners', () => {
    const vacuousReceipt: LogosReceiptV1 = {
      ...CLEAN_RECEIPT,
      receipt_id: 'rcpt_vacuous_sva',
      spec_kind: 'sva',
      verdict: 'PROVEN_UNBOUNDED',
      cover_obligations_satisfied: 0,
      lean_axioms_used: [],
    };
    const { rerender } = render(<LogosProofWorkbench receipt={vacuousReceipt} />);
    expect(screen.getByTestId('logos-proof-workbench')).toHaveAttribute('data-fail-closed', 'true');
    expect(screen.getByTestId('logos-verdict-badge')).toHaveTextContent('VACUOUS_SPEC_ERROR');
    expect(screen.getByTestId('logos-banner-VACUOUS_SPEC_ERROR')).toHaveTextContent('SAB-LOGOS-01');

    const unsoundReceipt: LogosReceiptV1 = {
      ...CLEAN_RECEIPT,
      receipt_id: 'rcpt_unsound_lean',
      spec_kind: 'lean4',
      verdict: 'PROVEN_UNBOUNDED',
      lean_axioms_used: ['propext', 'fast_arith'],
      sorry_count: 1,
    };
    const violationArch: LogosArchVerdictV1 = {
      ...CLEAN_ARCH_VERDICT,
      status: 'VIOLATION',
      violations: [
        {
          rule_id: 'MODULO-ARCH-001',
          severity: 'CRITICAL',
          subject_id: 'engineering.chora_sweep_dashboard',
          plugin_number: 61,
          file: 'src/repo.ts',
          line: 18,
          message: "Stateless projector (#061) imports 'pg' directly.",
        },
      ],
    };
    rerender(<LogosProofWorkbench receipt={unsoundReceipt} archVerdict={violationArch} />);
    expect(screen.getByTestId('logos-verdict-badge')).toHaveTextContent('UNSOUND_AXIOM_ERROR');
    expect(screen.getByTestId('logos-banner-UNSOUND_AXIOM_ERROR')).toHaveTextContent('fast_arith');
    expect(screen.getByTestId('logos-arch-violations')).toHaveTextContent('MODULO-ARCH-001');
  });

  it('GlossaLoweringDiff (#060) projects side-by-side spec vs lowered code, drift status, and pre-emit proof gate with 0 DB writes', () => {
    const inSyncSpec: GlossaLoweringSpecInput = {
      spec_id: 'csr_ctrl',
      spec_format: 'SystemRDL',
      target: 'systemverilog',
      spec_source: 'addrmap csr_ctrl {\n  reg { field {} enable[0:0]; } CTRL @ 0x00;\n};',
      lowered_source: 'module csr_ctrl_sv (\n  output logic enable_q\n);\nendmodule',
      systemrdl_sha256: 'sha256:rdl_001',
      expected_systemrdl_sha256: 'sha256:rdl_001',
      bindings_sha256: 'sha256:bind_001',
      expected_bindings_sha256: 'sha256:bind_001',
      source_receipt: CLEAN_RECEIPT,
    };

    const { rerender } = render(<GlossaLoweringDiff spec={inSyncSpec} />);
    const root = screen.getByTestId('glossa-lowering-diff');
    expect(root).toHaveAttribute('data-plugin-id', 'engineering.glossa_lowering_diff');
    expect(root).toHaveAttribute('data-plugin-number', '60');
    expect(root).toHaveAttribute('data-storage', 'stateless_projector');
    expect(root).toHaveAttribute('data-db-writes', '0');
    expect(root).toHaveAttribute('data-drift-status', 'IN_SYNC');
    expect(root).toHaveAttribute('data-emit-blocked', 'false');
    expect(screen.getByTestId('glossa-drift-badge')).toHaveTextContent('Drift: IN_SYNC');
    expect(screen.getByTestId('glossa-preemit-badge')).toHaveTextContent('Pre-Emit Proof: PASSED');
    expect(screen.getByTestId('glossa-diff-table')).toHaveTextContent('addrmap csr_ctrl');
    expect(screen.getByTestId('glossa-diff-table')).toHaveTextContent('module csr_ctrl_sv');

    // Drift + vacuous pre-emit proof blocks emission
    const driftedSpec: GlossaLoweringSpecInput = {
      ...inSyncSpec,
      target: 'rust',
      systemrdl_sha256: 'sha256:rdl_mutated',
      bindings_sha256: 'sha256:bind_mutated',
      source_receipt: {
        ...CLEAN_RECEIPT,
        spec_kind: 'systemrdl',
        cover_obligations_satisfied: 0,
      },
    };
    rerender(<GlossaLoweringDiff spec={driftedSpec} />);
    expect(screen.getByTestId('glossa-lowering-diff')).toHaveAttribute('data-drift-status', 'DRIFT_DETECTED');
    expect(screen.getByTestId('glossa-lowering-diff')).toHaveAttribute('data-emit-blocked', 'true');
    expect(screen.getByTestId('glossa-drift-badge')).toHaveTextContent('Drift: DRIFT_DETECTED');
    expect(screen.getByTestId('glossa-preemit-badge')).toHaveTextContent('Pre-Emit Proof: BLOCKED');
    expect(screen.getByTestId('glossa-banner-BINDINGS_OR_RDL_DRIFT')).toHaveTextContent('systemrdl_sha256 mismatch');
    expect(screen.getByTestId('glossa-banner-VACUOUS_SPEC_ERROR')).toHaveTextContent('SAB-LOGOS-01');
  });

  it('OptimizationSolverDesk (#100) renders HiGHS LP/MILP/QP formulation, cgroup threads, primal/dual inspector, and #043 Clingo blocker ranker + UNSAT core', () => {
    const model: OptimizationModelSpec = {
      model_id: 'lp_resource_mix',
      problem_type: 'LP',
      sense: 'MAX',
      variables: [
        { name: 'x', lower_bound: 0, upper_bound: null, integer: false, objective_coeff: 3 },
        { name: 'y', lower_bound: 0, upper_bound: null, integer: false, objective_coeff: 2 },
      ],
      constraints: [
        { name: 'c_sum', coefficients: { x: 1, y: 1 }, relation: '<=', rhs: 4 },
        { name: 'c_x', coefficients: { x: 1 }, relation: '<=', rhs: 2 },
      ],
      requested_threads: 8,
      cgroup_cpu_quota: 2,
    };

    const solution: OptimizationSolutionReceipt = {
      model_id: 'lp_resource_mix',
      problem_type: 'LP',
      sense: 'MAX',
      solver: 'highs-1.16.1',
      effective_threads: 2,
      cgroup_cpu_quota: 2,
      thread_bound_clamped: true,
      verdict: 'OPTIMAL_SAT',
      objective_value: 10,
      primal_variables: { x: 2, y: 2 },
      shadow_prices: { c_sum: 2, c_x: 1 },
    };

    const onSolve = vi.fn();
    const blockers: BlockerQueueItem[] = [
      {
        item_id: 'gate_release',
        title: 'Release Sign-Off',
        domain: 'engineering',
        priority: 9,
        deadline_hours: 6,
        estimated_hours: 1,
        downstream_praxis_blocked_count: 5,
        blocked_by: ['gate_proof'],
        hard_deadline: true,
      },
      {
        item_id: 'gate_proof',
        title: 'Lean Axiom Audit',
        domain: 'engineering',
        priority: 8,
        deadline_hours: 4,
        estimated_hours: 1.5,
        downstream_praxis_blocked_count: 3,
        blocked_by: [],
        hard_deadline: true,
      },
    ];

    const { rerender } = render(
      <OptimizationSolverDesk
        model={model}
        solution={solution}
        onSolve={onSolve}
        blockerItems={blockers}
        availableTriageHours={8}
      />,
    );

    const desk = screen.getByTestId('optimization-solver-desk');
    expect(desk).toHaveAttribute('data-plugin-id', 'data_science.optimization_solver_desk');
    expect(desk).toHaveAttribute('data-plugin-number', '100');
    expect(desk).toHaveAttribute('data-db-writes', '0');

    expect(screen.getByTestId('solver-thread-badge')).toHaveTextContent('threads=2/2 (cgroup-clamped)');
    expect(screen.getByTestId('solver-verdict-badge')).toHaveTextContent('OPTIMAL_SAT');
    expect(screen.getByTestId('solver-objective-value')).toHaveTextContent('Objective = 10');
    expect(screen.getByTestId('solver-primal-list')).toHaveTextContent('x');
    expect(screen.getByTestId('solver-shadow-prices')).toHaveTextContent('c_sum');

    fireEvent.click(screen.getByTestId('solver-run-button'));
    expect(onSolve).toHaveBeenCalledWith(model);

    // Render #043 Clingo Blocker Ranker tab (SAT ordering)
    rerender(
      <OptimizationSolverDesk
        model={model}
        solution={solution}
        blockerItems={blockers}
        availableTriageHours={8}
        activeTab="blockers"
      />,
    );

    fireEvent.click(screen.getByTestId('rank-blockers-button'));

    expect(screen.getByTestId('blocker-status-badge')).toHaveTextContent('OPTIMAL_SAT');
    expect(screen.getByTestId('blocker-rank-1')).toHaveTextContent('gate_proof');
    expect(screen.getByTestId('blocker-rank-2')).toHaveTextContent('gate_release');

    // Circular blocker dependency -> UNSAT minimal conflict core
    const cyclicBlockers: BlockerQueueItem[] = [
      { ...blockers[0], item_id: 'cyc_a', blocked_by: ['cyc_b'] },
      { ...blockers[1], item_id: 'cyc_b', blocked_by: ['cyc_a'] },
    ];
    rerender(
      <OptimizationSolverDesk
        model={model}
        solution={solution}
        blockerItems={cyclicBlockers}
        availableTriageHours={8}
        activeTab="blockers"
      />,
    );
    fireEvent.click(screen.getByTestId('rank-blockers-button'));
    expect(screen.getByTestId('blocker-status-badge')).toHaveTextContent('UNSAT');
    expect(screen.getByTestId('blocker-unsat-core-alert')).toHaveTextContent('SAB-LOGOS-05');
    expect(screen.getByTestId('blocker-unsat-core-atoms')).toHaveTextContent('circular_blocker(cyc_a)');
    expect(screen.getByTestId('blocker-unsat-core-atoms')).toHaveTextContent('circular_blocker(cyc_b)');
  });
});
