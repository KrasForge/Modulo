package com.modulo.governance;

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
 * Sovereign governance, Pack 04/05 cockpits, compact host degradation ({@code #016} ->
 * {@code #015}), Merkle-chained Ed25519 decision ledger ({@code #044}/{@code #054}), offline CRDT
 * delta-sync ({@code #193}), and plain-text archival exit-hatch ({@code #197}) REST controller.
 */
@RestController
@RequestMapping("/api/governance")
public class GovernanceController {

  private final AuditDecisionLedgerService ledgerService;
  private final HostProfileAndCockpitService cockpitService;
  private final LongevityAndSyncService longevityService;
  private final AuthenticatedUserService users;

  public GovernanceController(
      AuditDecisionLedgerService ledgerService,
      HostProfileAndCockpitService cockpitService,
      LongevityAndSyncService longevityService,
      AuthenticatedUserService users) {
    this.ledgerService = ledgerService;
    this.cockpitService = cockpitService;
    this.longevityService = longevityService;
    this.users = users;
  }

  @PostMapping("/ledger/sign")
  public AuditDecisionLedgerService.LedgerEntry signAndAppendDecision(
      @RequestBody AuditDecisionLedgerService.SignDecisionRequest request) {
    users.requireUserId();
    return ledgerService.signAndAppend(request);
  }

  @GetMapping("/ledger")
  public AuditDecisionLedgerService.LedgerSnapshot getLedgerSnapshot() {
    users.requireUserId();
    return ledgerService.snapshot();
  }

  @PostMapping("/ledger/verify-continuation")
  public AuditDecisionLedgerService.ContinuationCheckResult verifyContinuation(
      @RequestBody AuditDecisionLedgerService.ContinuationCheckRequest request) {
    users.requireUserId();
    return ledgerService.verifyContinuation(
        request == null ? null : request.decisionId(),
        request == null ? null : request.currentArtifactSha256());
  }

  @PostMapping("/host-profile/evaluate")
  public HostProfileAndCockpitService.HostProfileResolution evaluateHostProfile(
      @RequestBody HostProfileAndCockpitService.HostManifestV1 manifest) {
    users.requireUserId();
    return cockpitService.evaluateHostProfile(manifest);
  }

  @PostMapping("/gates/epistemic-publish")
  public HostProfileAndCockpitService.EpistemicPublishClearance evaluateEpistemicPublishGate(
      @RequestBody HostProfileAndCockpitService.EpistemicPublishGateRequest request) {
    users.requireUserId();
    return cockpitService.evaluateEpistemicPublishGate(request);
  }

  @PostMapping("/gates/morphe-layout")
  public HostProfileAndCockpitService.MorpheLayoutReviewProjection projectMorpheLayoutReviewer(
      @RequestBody HostProfileAndCockpitService.MorpheLayoutReviewRequest request) {
    users.requireUserId();
    return cockpitService.projectMorpheLayoutReviewer(request);
  }

  @PostMapping("/gates/oikos-rollout")
  public HostProfileAndCockpitService.OikosRolloutGateProjection projectOikosRolloutGate(
      @RequestBody HostProfileAndCockpitService.OikosRolloutGateRequest request) {
    users.requireUserId();
    return cockpitService.projectOikosRolloutGate(request);
  }

  @PostMapping("/monitors/praxis-graph")
  public HostProfileAndCockpitService.PraxisGraphMonitorProjection projectPraxisGraphMonitor(
      @RequestBody(required = false) HostProfileAndCockpitService.PraxisGraphMonitorRequest request) {
    users.requireUserId();
    return cockpitService.projectPraxisGraphMonitor(request);
  }

  @PostMapping("/monitors/techne-session")
  public HostProfileAndCockpitService.TechneSessionInspectorProjection projectTechneSessionInspector(
      @RequestBody(required = false)
          HostProfileAndCockpitService.TechneSessionInspectorRequest request) {
    users.requireUserId();
    return cockpitService.projectTechneSessionInspector(request);
  }

  @PostMapping("/monitors/morphe-eda")
  public HostProfileAndCockpitService.MorpheEdaViewportProjection projectMorpheEdaViewport(
      @RequestBody(required = false) HostProfileAndCockpitService.MorpheEdaViewportRequest request) {
    users.requireUserId();
    return cockpitService.projectMorpheEdaViewport(request);
  }

  @PostMapping("/sync/crdt-merge")
  public LongevityAndSyncService.CrdtMergeResult mergeCrdtDeltas(
      @RequestBody LongevityAndSyncService.CrdtMergeRequest request) {
    users.requireUserId();
    return longevityService.mergeDeltas(request == null ? null : request.deltas());
  }

  @PostMapping("/export/archival-tarball")
  public LongevityAndSyncService.ArchivalExportResult exportArchivalTarball(
      @RequestBody LongevityAndSyncService.ArchivalExportRequest request) {
    users.requireUserId();
    return longevityService.exportArchivalTarball(request);
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
