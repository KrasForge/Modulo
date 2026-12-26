package com.modulo.logos;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.logos.LogosWorkbenchService.ArchCheckRequest;
import com.modulo.logos.LogosWorkbenchService.BlockerItem;
import com.modulo.logos.LogosWorkbenchService.BlockerRankRequest;
import com.modulo.logos.LogosWorkbenchService.BlockerRankResponse;
import com.modulo.logos.LogosWorkbenchService.GlossaLoweringDiffProjection;
import com.modulo.logos.LogosWorkbenchService.GlossaLoweringRequest;
import com.modulo.logos.LogosWorkbenchService.LogosArchVerdictV1;
import com.modulo.logos.LogosWorkbenchService.LogosEnvelopeV1;
import com.modulo.logos.LogosWorkbenchService.LogosReceiptV1;
import com.modulo.logos.LogosWorkbenchService.LogosWitnessV1;
import com.modulo.logos.LogosWorkbenchService.OperatingBounds;
import com.modulo.logos.LogosWorkbenchService.OptConstraint;
import com.modulo.logos.LogosWorkbenchService.OptVariable;
import com.modulo.logos.LogosWorkbenchService.OptimizationReceiptResponse;
import com.modulo.logos.LogosWorkbenchService.OptimizationRequest;
import com.modulo.logos.LogosWorkbenchService.ParameterClamp;
import com.modulo.logos.LogosWorkbenchService.PluginImportFact;
import com.modulo.logos.LogosWorkbenchService.PluginManifestFact;
import com.modulo.logos.LogosWorkbenchService.PluginSqlPermissionFact;
import com.modulo.logos.LogosWorkbenchService.ProofWorkbenchProjection;
import com.modulo.logos.LogosWorkbenchService.ProofWorkbenchRequest;
import com.modulo.logos.LogosWorkbenchService.WasmBinaryImportFact;
import com.modulo.plugin.manifest.ClosedWorldRegistryValidator;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;

/**
 * ADR-0021 ({@code LOGOS-223}, {@code LOGOS-226}, {@code LOGOS-227}, {@code LOGOS-238}) unit and
 * sabotage tests covering:
 * <ul>
 *   <li>{@code #059} {@code engineering.logos_proof_workbench} stateless projection (0 DB writes),
 *       {@code VACUOUS_SPEC_ERROR} ({@code SAB-LOGOS-01}) and {@code UNSOUND_AXIOM_ERROR}
 *       ({@code SAB-LOGOS-02}) fail-closed gates.</li>
 *   <li>{@code #060} {@code engineering.glossa_lowering_diff} side-by-side spec vs lowered diff,
 *       {@code systemrdl_sha256}/{@code bindings_sha256} drift status, and pre-emit proof gate.</li>
 *   <li>{@code #100} {@code data_science.optimization_solver_desk} LP, MILP, QP solving with
 *       cgroup-pinned thread bounds, dual shadow prices, and {@code UNSAT} core extraction.</li>
 *   <li>{@code #043} {@code inbox.unified_triage_queue} Clingo blocker ranker topological sorting
 *       plus minimal {@code UNSAT} conflict core on circular &amp; over-constrained blockers.</li>
 *   <li>{@code LOGOS-223} {@code pack-modulo-custody-v1.dl} {@code MODULO-ARCH-001..004} &amp;
 *       {@code MODULO-ARCH-004-COUNT} parity against {@link ClosedWorldRegistryValidator}.</li>
 * </ul>
 */
class LogosWorkbenchAndCustodyTest {

  private final ClosedWorldRegistryValidator registryValidator = new ClosedWorldRegistryValidator();
  private final LogosWorkbenchService service =
      new LogosWorkbenchService(registryValidator, new com.fasterxml.jackson.databind.ObjectMapper());

  @Test
  void proofWorkbenchProjectsCanonicalFourEnvelopesAsStatelessReadOnlyZeroDbWrites() {
    LogosReceiptV1 verified =
        new LogosReceiptV1(
            LogosWorkbenchService.SCHEMA_RECEIPT,
            "rcpt_logos_lean_001",
            LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED,
            "lean4",
            Map.of("lean-4.36.0", "sha256:1111", "bitwuzla-0.11.1", "sha256:2222"),
            "sha256:aaaa",
            List.of("propext", "Classical.choice", "Quot.sound"),
            0,
            12,
            "sha256:bbbb",
            0L,
            "fast");
    LogosWitnessV1 witness =
        new LogosWitnessV1(
            LogosWorkbenchService.SCHEMA_WITNESS,
            "wit_001",
            "state_trace",
            "tlc",
            "rcpt_logos_lean_001",
            "Reachable witness trace discharging non-vacuity cover #1",
            List.of(Map.of("step", 0, "state", "INIT"), Map.of("step", 1, "state", "COMMITTED")),
            List.of());
    LogosEnvelopeV1 envelope =
        new LogosEnvelopeV1(
            LogosWorkbenchService.SCHEMA_ENVELOPE,
            "rcpt_logos_lean_001",
            "bitwuzla-0.11.1+sby",
            LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED,
            14,
            new OperatingBounds(
                0.27,
                0.42,
                64,
                List.of("RETENTION", "NOMINAL_1V8", "TURBO_1V95"),
                List.of(new ParameterClamp("lease_timeout_ms >= 3 * max_fsync_stall_ms", true))));

    ProofWorkbenchProjection proj =
        service.projectProofWorkbench(new ProofWorkbenchRequest(verified, null, witness, envelope));

    assertEquals("engineering.logos_proof_workbench", proj.pluginId());
    assertEquals(59, proj.pluginNumber());
    assertEquals("stateless_projector", proj.storage());
    assertTrue(proj.readOnly());
    assertEquals(0, proj.dbWrites());
    assertEquals(List.of(), proj.sqlWritePermissions());
    assertEquals(LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED, proj.effectiveVerdict());
    assertFalse(proj.failClosed());
    assertTrue(proj.leanAxiomWhitelistPassed());
    assertTrue(proj.nonVacuityPassed());
    assertEquals(12, proj.coverObligationsSatisfied());
    assertEquals(List.of(), proj.banners());
    assertEquals("PASS", proj.archVerdict().status());
    assertEquals("wit_001", proj.witness().witnessId());
    assertEquals(0.27, proj.envelope().operatingBounds().maxSustainedToggleAlpha(), 1e-6);
  }

  @Test
  void proofWorkbenchFailsClosedOnVacuousSpecAndUnsoundLeanAxiomsOrSorry() {
    // SAB-LOGOS-01 / SAB-HW-01: SVA proof claiming PROVEN_UNBOUNDED with 0 covers satisfied
    LogosReceiptV1 vacuousSva =
        new LogosReceiptV1(
            LogosWorkbenchService.SCHEMA_RECEIPT,
            "rcpt_sva_vacuous",
            LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED,
            "sva",
            Map.of("symbiyosys-2026-12-24", "sha256:sby"),
            "sha256:sva0",
            List.of(),
            0,
            0,
            "sha256:bind0",
            15L,
            "heavy");

    ProofWorkbenchProjection vacuousProj =
        service.projectProofWorkbench(new ProofWorkbenchRequest(vacuousSva, null, null, null));
    assertTrue(vacuousProj.failClosed());
    assertFalse(vacuousProj.nonVacuityPassed());
    assertEquals(LogosWorkbenchService.VERDICT_VACUOUS_SPEC_ERROR, vacuousProj.effectiveVerdict());
    assertTrue(
        vacuousProj.banners().stream()
            .anyMatch(
                b ->
                    LogosWorkbenchService.VERDICT_VACUOUS_SPEC_ERROR.equals(b.code())
                        && "SAB-LOGOS-01".equals(b.sabotageGate())));

    // SAB-LOGOS-02: Lean 4 module smuggling custom axiom `fast_arith` and `sorry`
    LogosReceiptV1 unsoundLean =
        new LogosReceiptV1(
            LogosWorkbenchService.SCHEMA_RECEIPT,
            "rcpt_lean_unsound",
            LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED,
            "lean4",
            Map.of("lean-4.36.0", "sha256:lean"),
            "sha256:lean0",
            List.of("propext", "fast_arith", "Lean.ofReduceBool"),
            1,
            4,
            "sha256:bind1",
            40L,
            "heavy");

    ProofWorkbenchProjection unsoundProj =
        service.projectProofWorkbench(new ProofWorkbenchRequest(unsoundLean, null, null, null));
    assertTrue(unsoundProj.failClosed());
    assertFalse(unsoundProj.leanAxiomWhitelistPassed());
    assertEquals(LogosWorkbenchService.VERDICT_UNSOUND_AXIOM_ERROR, unsoundProj.effectiveVerdict());
    assertEquals(List.of("fast_arith", "Lean.ofReduceBool"), unsoundProj.nonStandardAxioms());
    assertTrue(
        unsoundProj.banners().stream()
            .anyMatch(
                b ->
                    LogosWorkbenchService.VERDICT_UNSOUND_AXIOM_ERROR.equals(b.code())
                        && "SAB-LOGOS-02".equals(b.sabotageGate())));
  }

  @Test
  void glossaLoweringDiffDetectsBindingsAndSystemRdlDriftAndEnforcesPreEmitProofGate() {
    LogosReceiptV1 cleanProof =
        new LogosReceiptV1(
            LogosWorkbenchService.SCHEMA_RECEIPT,
            "rcpt_glossa_ok",
            LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED,
            "systemrdl",
            Map.of("bitwuzla-0.11.1", "sha256:bwz"),
            "sha256:rdl_in",
            List.of("propext"),
            0,
            8,
            "sha256:bind_synced_001",
            0L,
            "fast");

    String rdlSpec =
        """
        addrmap csr_ctrl {
          reg { field {} enable[0:0]; } CTRL @ 0x00;
        };
        """;
    String loweredSv =
        """
        module csr_ctrl_sv (input logic clk, input logic rst_n, output logic enable_q);
          always_ff @(posedge clk) enable_q <= rst_n ? ctrl_d[0] : 1'b0;
        endmodule
        """;

    GlossaLoweringDiffProjection synced =
        service.projectGlossaLoweringDiff(
            new GlossaLoweringRequest(
                "csr_ctrl",
                "SystemRDL",
                "systemverilog",
                rdlSpec,
                loweredSv,
                "sha256:rdl_hash_v1",
                "sha256:rdl_hash_v1",
                "sha256:bind_synced_001",
                "sha256:bind_synced_001",
                cleanProof));

    assertEquals("engineering.glossa_lowering_diff", synced.pluginId());
    assertEquals(60, synced.pluginNumber());
    assertEquals("stateless_projector", synced.storage());
    assertTrue(synced.readOnly());
    assertEquals(0, synced.dbWrites());
    assertEquals(List.of(), synced.sqlWritePermissions());
    assertEquals("IN_SYNC", synced.driftStatus());
    assertTrue(synced.preEmitProofPassed());
    assertFalse(synced.emitBlocked());
    assertFalse(synced.diffLines().isEmpty());

    // Drift detection + vacuous pre-emit proof gate block
    LogosReceiptV1 vacuousProof =
        new LogosReceiptV1(
            LogosWorkbenchService.SCHEMA_RECEIPT,
            "rcpt_glossa_vacuous",
            LogosWorkbenchService.VERDICT_PROVEN_UNBOUNDED,
            "systemrdl",
            Map.of("bitwuzla-0.11.1", "sha256:bwz"),
            "sha256:rdl_in",
            List.of(),
            0,
            0,
            "sha256:bind_observed_drifted",
            0L,
            "fast");

    GlossaLoweringDiffProjection drifted =
        service.projectGlossaLoweringDiff(
            new GlossaLoweringRequest(
                "csr_ctrl",
                "SystemRDL",
                "rust",
                rdlSpec,
                "pub fn step(state: State, act: Action) -> Result<State, GuardError> { Ok(state) }",
                "sha256:rdl_expected",
                "sha256:rdl_observed_mutated",
                "sha256:bind_expected",
                "sha256:bind_observed_drifted",
                vacuousProof));

    assertEquals("DRIFT_DETECTED", drifted.driftStatus());
    assertEquals(2, drifted.driftReasons().size());
    assertFalse(drifted.preEmitProofPassed());
    assertTrue(drifted.emitBlocked());
    assertEquals(LogosWorkbenchService.VERDICT_VACUOUS_SPEC_ERROR, drifted.preEmitVerdict());
    assertTrue(drifted.banners().stream().anyMatch(b -> "BINDINGS_OR_RDL_DRIFT".equals(b.code())));
  }

  @Test
  void optimizationSolverDeskSolvesLpMilpQpEnforcesCgroupThreadsAndExtractsUnsatCore() {
    // 1. LP MAX 3*x + 2*y s.t. x + y <= 4, x <= 2, y <= 3, x,y >= 0
    // Optimal: x=2, y=2, obj=10; shadow prices: c_sum = 2, c_x = 1, c_y = 0
    OptimizationRequest lpReq =
        new OptimizationRequest(
            "lp_resource_mix",
            "LP",
            "MAX",
            List.of(
                new OptVariable("x", 0.0, null, false, 3.0, null),
                new OptVariable("y", 0.0, null, false, 2.0, null)),
            List.of(
                new OptConstraint("c_sum", Map.of("x", 1.0, "y", 1.0), "<=", 4.0),
                new OptConstraint("c_x", Map.of("x", 1.0), "<=", 2.0),
                new OptConstraint("c_y", Map.of("y", 1.0), "<=", 3.0)),
            16, // exceeds cgroup quota -> must clamp to 2!
            2);

    OptimizationReceiptResponse lpRes = service.solveOptimization(lpReq);
    assertEquals("data_science.optimization_solver_desk", lpRes.pluginId());
    assertEquals(100, lpRes.pluginNumber());
    assertEquals(0, lpRes.dbWrites());
    assertEquals("highs-1.16.1", lpRes.solver());
    assertEquals(2, lpRes.effectiveThreads());
    assertEquals(2, lpRes.cgroupCpuQuota());
    assertTrue(lpRes.threadBoundClamped());
    assertEquals(LogosWorkbenchService.VERDICT_OPTIMAL_SAT, lpRes.verdict());
    assertEquals(10.0, lpRes.objectiveValue(), 1e-5);
    assertEquals(2.0, lpRes.primalVariables().get("x"), 1e-5);
    assertEquals(2.0, lpRes.primalVariables().get("y"), 1e-5);
    assertEquals(2.0, lpRes.shadowPrices().get("c_sum"), 1e-5);
    assertEquals(1.0, lpRes.shadowPrices().get("c_x"), 1e-5);
    assertEquals(0.0, lpRes.shadowPrices().get("c_y"), 1e-5);

    // 2. MILP MAX 5*x + 4*y s.t. x + y <= 5, 10*x + 6*y <= 45, x,y integer >= 0
    // LP relaxation: x=3.75, y=1.25 (obj=23.75); Integer optimal: x=3, y=2 (obj=23)
    OptimizationRequest milpReq =
        new OptimizationRequest(
            "milp_monitor_placement",
            "MILP",
            "MAX",
            List.of(
                new OptVariable("x", 0.0, 10.0, true, 5.0, null),
                new OptVariable("y", 0.0, 10.0, true, 4.0, null)),
            List.of(
                new OptConstraint("c_area", Map.of("x", 1.0, "y", 1.0), "<=", 5.0),
                new OptConstraint("c_lut", Map.of("x", 10.0, "y", 6.0), "<=", 45.0)),
            2,
            4);

    OptimizationReceiptResponse milpRes = service.solveOptimization(milpReq);
    assertEquals(LogosWorkbenchService.VERDICT_OPTIMAL_SAT, milpRes.verdict());
    assertEquals(2, milpRes.effectiveThreads());
    assertFalse(milpRes.threadBoundClamped());
    assertEquals(23.0, milpRes.objectiveValue(), 1e-5);
    assertEquals(3.0, milpRes.primalVariables().get("x"), 1e-5);
    assertEquals(2.0, milpRes.primalVariables().get("y"), 1e-5);

    // 3. Convex QP MIN 0.5*(x^2 + y^2) - 2*x - 3*y s.t. x + y <= 4, x,y >= 0
    // Unconstrained (2,3) violates x+y<=4; constrained optimum is (1.5, 2.5), obj = -6.25
    OptimizationRequest qpReq =
        new OptimizationRequest(
            "qp_portfolio_variance",
            "QP",
            "MIN",
            List.of(
                new OptVariable("x", 0.0, 10.0, false, -2.0, 1.0),
                new OptVariable("y", 0.0, 10.0, false, -3.0, 1.0)),
            List.of(new OptConstraint("c_budget", Map.of("x", 1.0, "y", 1.0), "<=", 4.0)),
            2,
            2);

    OptimizationReceiptResponse qpRes = service.solveOptimization(qpReq);
    assertEquals(LogosWorkbenchService.VERDICT_OPTIMAL_SAT, qpRes.verdict());
    assertEquals(1.5, qpRes.primalVariables().get("x"), 1e-2);
    assertEquals(2.5, qpRes.primalVariables().get("y"), 1e-2);
    assertEquals(-6.25, qpRes.objectiveValue(), 1e-2);

    // 4. Infeasible LP -> UNSAT + minimal unsat_core_atoms[]
    OptimizationRequest unsatReq =
        new OptimizationRequest(
            "lp_infeasible",
            "LP",
            "MIN",
            List.of(new OptVariable("x", 0.0, null, false, 1.0, null)),
            List.of(
                new OptConstraint("c_low", Map.of("x", 1.0), ">=", 10.0),
                new OptConstraint("c_high", Map.of("x", 1.0), "<=", 4.0),
                new OptConstraint("c_redundant", Map.of("x", 1.0), "<=", 100.0)),
            1,
            2);

    OptimizationReceiptResponse unsatRes = service.solveOptimization(unsatReq);
    assertEquals(LogosWorkbenchService.VERDICT_UNSAT, unsatRes.verdict());
    assertNull(unsatRes.objectiveValue());
    assertNotNull(unsatRes.witness());
    assertEquals("unsat_core", unsatRes.witness().witnessKind());
    assertTrue(unsatRes.witness().unsatCoreAtoms().contains("infeasible_constraint(c_low)"));
    assertTrue(unsatRes.witness().unsatCoreAtoms().contains("infeasible_constraint(c_high)"));
    assertFalse(unsatRes.witness().unsatCoreAtoms().contains("infeasible_constraint(c_redundant)"));
  }

  @Test
  void clingoBlockerRankerSortsTopologicallyAndExtractsMinimalUnsatCoreOnCyclesAndOverrun() {
    // 1. Satisfiable DAG: task_c depends on task_a; task_a unlocks high downstream Praxis count
    BlockerRankResponse ranked =
        service.rankInboxBlockers(
            new BlockerRankRequest(
                List.of(
                    new BlockerItem("gate_release", "Release Sign-Off", "engineering", 9, 6.0, 1.0, 5, List.of("gate_proof"), true),
                    new BlockerItem("gate_proof", "Lean 4 Axiom Review", "engineering", 8, 4.0, 1.5, 3, List.of(), true),
                    new BlockerItem("gate_misc", "Optional Note Cleanup", "life", 2, 24.0, 1.0, 0, List.of(), false)),
                8.0,
                true));

    assertEquals("inbox.unified_triage_queue", ranked.pluginId());
    assertEquals(43, ranked.pluginNumber());
    assertEquals(LogosWorkbenchService.VERDICT_OPTIMAL_SAT, ranked.status());
    assertEquals(3, ranked.orderedQueue().size());
    // gate_proof MUST come before gate_release
    assertEquals("gate_proof", ranked.orderedQueue().get(0).itemId());
    assertEquals("gate_release", ranked.orderedQueue().get(1).itemId());
    assertEquals("gate_misc", ranked.orderedQueue().get(2).itemId());
    assertTrue(ranked.orderedQueue().get(0).transitiveUnblocksCount() >= 8);
    assertEquals(List.of(), ranked.unsatCoreAtoms());

    // 2. Circular dependency -> UNSAT with minimal cycle atoms (excluding innocent_node)
    BlockerRankResponse cyclic =
        service.rankInboxBlockers(
            new BlockerRankRequest(
                List.of(
                    new BlockerItem("a", "Gate A", "engineering", 7, 10.0, 1.0, 2, List.of("b"), false),
                    new BlockerItem("b", "Gate B", "engineering", 7, 10.0, 1.0, 2, List.of("a"), false),
                    new BlockerItem("innocent", "Independent Gate", "inbox", 5, 12.0, 1.0, 1, List.of(), false)),
                20.0,
                true));

    assertEquals(LogosWorkbenchService.VERDICT_UNSAT, cyclic.status());
    assertTrue(cyclic.orderedQueue().isEmpty());
    assertNotNull(cyclic.witness());
    assertEquals("unsat_core", cyclic.witness().witnessKind());
    assertTrue(cyclic.unsatCoreAtoms().stream().anyMatch(a -> a.contains("circular_blocker(a)")));
    assertTrue(cyclic.unsatCoreAtoms().stream().anyMatch(a -> a.contains("circular_blocker(b)")));
    assertFalse(cyclic.unsatCoreAtoms().stream().anyMatch(a -> a.contains("innocent")));

    // 3. Over-constrained hard deadlines -> UNSAT with minimal conflict core (SAB-LOGOS-05)
    BlockerRankResponse overConstrained =
        service.rankInboxBlockers(
            new BlockerRankRequest(
                List.of(
                    new BlockerItem("hard_1", "Critical Signoff 1", "engineering", 10, 4.0, 3.0, 4, List.of(), true),
                    new BlockerItem("hard_2", "Critical Signoff 2", "engineering", 10, 4.0, 3.0, 4, List.of(), true),
                    new BlockerItem("soft_3", "Low Priority", "life", 1, 48.0, 2.0, 0, List.of(), false)),
                4.0,
                true));

    assertEquals(LogosWorkbenchService.VERDICT_UNSAT, overConstrained.status());
    assertTrue(overConstrained.unsatCoreAtoms().stream().anyMatch(a -> a.contains("hard_1")));
    assertTrue(overConstrained.unsatCoreAtoms().stream().anyMatch(a -> a.contains("hard_2")));
    assertFalse(overConstrained.unsatCoreAtoms().stream().anyMatch(a -> a.contains("soft_3")));
  }

  @Test
  void packModuloCustodyV1PassesLive200RegistryAndCatchesAllModuloArch001To004SabotageGates() {
    // 1. Live canonical 200-plugin closed-world registry passes with 0 violations and full parity
    LogosArchVerdictV1 liveVerdict = service.verifyDefaultRegistryCustody();
    assertEquals(LogosWorkbenchService.SCHEMA_ARCH_VERDICT, liveVerdict.schema());
    assertEquals(LogosWorkbenchService.PACK_MODULO_CUSTODY, liveVerdict.packId());
    assertEquals("PASS", liveVerdict.status());
    assertTrue(liveVerdict.closedWorldParityVerified());
    assertEquals(200, liveVerdict.registeredPluginCount());
    assertEquals(List.of(), liveVerdict.violations());
    assertTrue(liveVerdict.factsMerkleRoot().startsWith("sha256:"));

    // 2. SAB-LOGOS-03 sabotage fixtures firing MODULO-ARCH-001, 002, 003, 004, and 004-COUNT
    LogosArchVerdictV1 sabotage =
        service.evaluateArchCustody(
            new ArchCheckRequest(
                List.of(
                    new PluginManifestFact(59, "engineering.logos_proof_workbench", "EXTERNAL", "stateless_projector", "TLP:AMBER"),
                    new PluginManifestFact(61, "engineering.chora_sweep_dashboard", "EXTERNAL", "stateless_projector", "TLP:AMBER"),
                    new PluginManifestFact(84, "workflows.wasm_polyglot_runner", "WASM", "workflow_operator", "TLP:RED"),
                    new PluginManifestFact(201, "notes.sprawl_201", "INTERNAL", "core_vault_entity", "TLP:RED")),
                List.of(
                    new PluginImportFact("engineering.chora_sweep_dashboard", "pg", "src/repo.ts", 18),
                    new PluginImportFact("engineering.logos_proof_workbench", "@modulo/core", "src/view.ts", 1)),
                List.of(
                    new PluginSqlPermissionFact("engineering.logos_proof_workbench", "postgres:notes:write")),
                List.of(
                    new WasmBinaryImportFact("workflows.wasm_polyglot_runner", "wasi_snapshot_preview1", "sock_open"),
                    new WasmBinaryImportFact("workflows.wasm_polyglot_runner", "modulo_pure_abi_v1", "host_hash")),
                201));

    assertEquals("VIOLATION", sabotage.status());
    assertTrue(sabotage.closedWorldParityVerified());
    List<String> ruleIds = sabotage.violations().stream().map(LogosWorkbenchService.ArchViolation::ruleId).toList();
    assertTrue(ruleIds.contains("MODULO-ARCH-001"), "Missing MODULO-ARCH-001: " + ruleIds);
    assertTrue(ruleIds.contains("MODULO-ARCH-002"), "Missing MODULO-ARCH-002: " + ruleIds);
    assertTrue(ruleIds.contains("MODULO-ARCH-003"), "Missing MODULO-ARCH-003: " + ruleIds);
    assertTrue(ruleIds.contains("MODULO-ARCH-004"), "Missing MODULO-ARCH-004: " + ruleIds);
    assertTrue(ruleIds.contains("MODULO-ARCH-004-COUNT"), "Missing MODULO-ARCH-004-COUNT: " + ruleIds);
    assertEquals(5, sabotage.violations().size(), "Unexpected extra violations: " + sabotage.violations());
  }
}
