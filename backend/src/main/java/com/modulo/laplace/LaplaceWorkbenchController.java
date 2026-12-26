package com.modulo.laplace;

import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0022 ({@code LAPLACE-313}) REST endpoints for Laplace deterministic trace projection
 * ({@code #062}), signed incident postmortem capsule attachment ({@code #070}), and Basanos
 * severity-judge capsule binding ({@code #045}).
 */
@RestController
@RequestMapping("/api/laplace")
public class LaplaceWorkbenchController {

  private final LaplaceWorkbenchService laplaceService;
  private final AuthenticatedUserService users;

  public LaplaceWorkbenchController(
      LaplaceWorkbenchService laplaceService, AuthenticatedUserService users) {
    this.laplaceService = laplaceService;
    this.users = users;
  }

  /**
   * Read-only default projection for {@code #062} {@code engineering.laplace_trace_viewer}
   * ({@code stateless_projector}, zero DB writes).
   */
  @GetMapping("/trace-viewer")
  public LaplaceWorkbenchService.TraceViewerProjection getDefaultTraceViewer() {
    users.requireUserId();
    return laplaceService.projectTraceViewer(null);
  }

  /**
   * Read-only {@code #062} {@code engineering.laplace_trace_viewer} projection over
   * {@code laplace.transcript-v1}, {@code laplace.slice-v1}, and {@code laplace.receipt-v1}
   * payloads ({@code db_writes == 0}, Canary Double-Run gate, Verilator {@code 'X}-leak alert,
   * and ANSI escape stripping).
   */
  @PostMapping("/trace-viewer/project")
  public LaplaceWorkbenchService.TraceViewerProjection projectTraceViewer(
      @RequestBody(required = false) LaplaceWorkbenchService.TraceViewerRequest request) {
    users.requireUserId();
    return laplaceService.projectTraceViewer(request);
  }

  /**
   * {@code #070} {@code engineering.incident_postmortem_desk}: attaches a signed {@code .laplace}
   * reproducer capsule after verifying {@code canary_double_run.epochs_diverged == 0}, canonical
   * SHA-256 digests, signature attestation, and Public Garden custody isolation.
   */
  @PostMapping("/postmortem/capsule")
  public LaplaceWorkbenchService.PostmortemCapsuleRecord attachPostmortemCapsule(
      @RequestBody LaplaceWorkbenchService.PostmortemCapsuleRequest request) {
    users.requireUserId();
    return laplaceService.attachPostmortemCapsule(request);
  }

  /**
   * {@code #070} {@code engineering.incident_postmortem_desk}: retrieves a verified attached
   * {@code .laplace} postmortem capsule by ID.
   */
  @GetMapping("/postmortem/capsules/{capsuleId}")
  public LaplaceWorkbenchService.PostmortemCapsuleRecord getPostmortemCapsule(
      @PathVariable String capsuleId) {
    users.requireUserId();
    return laplaceService.getPostmortemCapsule(capsuleId);
  }

  /**
   * {@code #045} {@code inbox.basanos_severity_judge}: verifies and binds a signed {@code .laplace}
   * reproducer capsule ({@code laplace.receipt-v1}) onto a Basanos severity triage finding,
   * rejecting unverified ({@code epochs_diverged > 0}) capsules fail-closed.
   */
  @PostMapping("/inbox/attach-capsule")
  public LaplaceWorkbenchService.BasanosCapsuleAttachment attachBasanosSeverityCapsule(
      @RequestBody LaplaceWorkbenchService.BasanosCapsuleAttachmentRequest request) {
    users.requireUserId();
    return laplaceService.attachBasanosSeverityCapsule(request);
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
