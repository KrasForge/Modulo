package com.modulo.swe.deploy;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.swe.deploy.SweWaveDeploymentService.LaunchRequest;
import com.modulo.swe.deploy.SweWaveDeploymentService.PreflightRequest;
import com.modulo.swe.deploy.SweWaveDeploymentService.SteerRequest;
import java.util.UUID;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/**
 * REST endpoints for SWE Agent Wave Deployment & Plan-to-Execution Bridge (PR #168-C).
 */
@RestController
@RequestMapping("/api/swe-governance/deployments")
public class SweWaveDeploymentController {
  private final SweWaveDeploymentService service;
  private final AuthenticatedUserService users;
  private final PraxisIdentity identity;

  public SweWaveDeploymentController(
      SweWaveDeploymentService service,
      AuthenticatedUserService users,
      PraxisIdentity identity) {
    this.service = service;
    this.users = users;
    this.identity = identity;
  }

  @GetMapping
  public JsonNode list(
      @RequestParam(defaultValue = "internal_eng") String enclave,
      @RequestParam String repo) {
    return service.listDeployments(users.requireUserId(), enclave, repo);
  }

  @PostMapping("/preflight")
  public JsonNode preflight(@RequestBody PreflightRequest request) {
    return service.preflight(users.requireUserId(), currentPrincipal(), request);
  }

  @PostMapping("/launch")
  public JsonNode launch(@RequestBody LaunchRequest request) {
    return service.launch(users.requireUserId(), currentPrincipal(), request);
  }

  @PostMapping("/{deploymentId}/cells/{cellId}/steer")
  public JsonNode steer(
      @PathVariable UUID deploymentId,
      @PathVariable UUID cellId,
      @RequestBody SteerRequest request) {
    return service.steerCell(users.requireUserId(), currentPrincipal(), deploymentId, cellId, request);
  }

  @PostMapping("/{deploymentId}/advance-wave")
  public JsonNode advanceWave(
      @PathVariable UUID deploymentId,
      @RequestParam(defaultValue = "internal_eng") String enclave) {
    return service.advanceWave(users.requireUserId(), currentPrincipal(), enclave, deploymentId);
  }

  @PostMapping("/{deploymentId}/handoff")
  public JsonNode setHandoff(
      @PathVariable UUID deploymentId,
      @RequestParam(defaultValue = "internal_eng") String enclave,
      @RequestParam String mode) {
    return service.setHandoff(users.requireUserId(), enclave, deploymentId, mode);
  }

  @PostMapping("/{deploymentId}/dispatch")
  public JsonNode dispatchPending(
      @PathVariable UUID deploymentId,
      @RequestParam(defaultValue = "internal_eng") String enclave) {
    return service.dispatchPendingWaveCells(users.requireUserId(), currentPrincipal(), enclave, deploymentId);
  }

  private PraxisIdentity.Principal currentPrincipal() {
    try {
      return identity.current();
    } catch (RuntimeException ignored) {
      return null;
    }
  }
}
