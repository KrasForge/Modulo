package com.modulo.logos;

import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0021 ({@code LOGOS-223}, {@code LOGOS-226}, {@code LOGOS-227}, {@code LOGOS-238}) REST
 * endpoints for Logos stateless proof/lowering projectors, HiGHS optimization desk, Clingo inbox
 * blocker ranker, and {@code pack-modulo-custody-v1.dl} arch-verdict verification.
 */
@RestController
@RequestMapping("/api/logos")
public class LogosWorkbenchController {

  private final LogosWorkbenchService logosService;
  private final AuthenticatedUserService users;

  public LogosWorkbenchController(
      LogosWorkbenchService logosService, AuthenticatedUserService users) {
    this.logosService = logosService;
    this.users = users;
  }

  /**
   * Read-only {@code #059} {@code engineering.logos_proof_workbench} default projection
   * ({@code stateless_projector}, zero DB writes).
   */
  @GetMapping("/proof-workbench")
  public LogosWorkbenchService.ProofWorkbenchProjection getDefaultProofWorkbench() {
    users.requireUserId();
    return logosService.projectProofWorkbench(null);
  }

  /**
   * Read-only {@code #059} {@code engineering.logos_proof_workbench} projection over
   * {@code logos.receipt-v1}, {@code logos.arch_verdict-v1}, {@code logos.witness-v1}, and
   * {@code logos.envelope-v1} payloads (zero DB writes; fail-closed on vacuity/unsound axioms).
   */
  @PostMapping("/proof-workbench/project")
  public LogosWorkbenchService.ProofWorkbenchProjection projectProofWorkbench(
      @RequestBody(required = false) LogosWorkbenchService.ProofWorkbenchRequest request) {
    users.requireUserId();
    return logosService.projectProofWorkbench(request);
  }

  /**
   * Read-only {@code #060} {@code engineering.glossa_lowering_diff} side-by-side spec vs lowered
   * artifact diff with {@code systemrdl_sha256} and {@code bindings_sha256} drift status
   * (zero DB writes).
   */
  @PostMapping("/lowering/diff")
  public LogosWorkbenchService.GlossaLoweringDiffProjection projectLoweringDiff(
      @RequestBody LogosWorkbenchService.GlossaLoweringRequest request) {
    users.requireUserId();
    return logosService.projectGlossaLoweringDiff(request);
  }

  /**
   * {@code #100} {@code data_science.optimization_solver_desk} LP/MILP/QP HiGHS 1.16.1 solver
   * endpoint with cgroup-pinned thread bounds.
   */
  @PostMapping("/solver/optimize")
  public LogosWorkbenchService.OptimizationReceiptResponse solveOptimization(
      @RequestBody LogosWorkbenchService.OptimizationRequest request) {
    users.requireUserId();
    return logosService.solveOptimization(request);
  }

  /**
   * {@code #043} {@code inbox.unified_triage_queue} Clingo ASP blocker ranker returning an ordered
   * priority queue or minimal {@code UNSAT} conflict core ({@code unsat_core_atoms[]}).
   */
  @PostMapping("/inbox/rank-blockers")
  public LogosWorkbenchService.BlockerRankResponse rankInboxBlockers(
      @RequestBody LogosWorkbenchService.BlockerRankRequest request) {
    users.requireUserId();
    return logosService.rankInboxBlockers(request);
  }

  /**
   * {@code LOGOS-223} AOT {@code pack-modulo-custody-v1.dl} arch-verdict verification against the
   * canonical 200-plugin closed-world registry with {@code ClosedWorldRegistryValidator} parity.
   */
  @GetMapping("/arch/verify")
  public LogosWorkbenchService.LogosArchVerdictV1 verifyDefaultArchCustody() {
    users.requireUserId();
    return logosService.verifyDefaultRegistryCustody();
  }

  /**
   * {@code LOGOS-223} AOT {@code pack-modulo-custody-v1.dl} arch-verdict verification against
   * custom Datalog fact relations.
   */
  @PostMapping("/arch/verify")
  public LogosWorkbenchService.LogosArchVerdictV1 evaluateArchCustody(
      @RequestBody LogosWorkbenchService.ArchCheckRequest request) {
    users.requireUserId();
    return logosService.evaluateArchCustody(request);
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
