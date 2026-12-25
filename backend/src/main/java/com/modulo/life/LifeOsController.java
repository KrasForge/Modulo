package com.modulo.life;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.modulo.inbox.InboxService;
import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import java.util.Objects;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0019 ({@code MODULO-201}..{@code 208}) Domain VI Life OS REST controller.
 */
@RestController
@RequestMapping("/api/life")
public class LifeOsController {

  private final PersonalVaultCustodyGuard custodyGuard;
  private final CyclePlannerService cyclePlanner;
  private final LifeOsService lifeOs;
  private final EnclavePurgeService enclavePurge;
  private final InboxService inbox;
  private final AuthenticatedUserService users;

  @Autowired
  public LifeOsController(
      PersonalVaultCustodyGuard custodyGuard,
      CyclePlannerService cyclePlanner,
      LifeOsService lifeOs,
      EnclavePurgeService enclavePurge,
      @Autowired(required = false) InboxService inbox,
      AuthenticatedUserService users) {
    this.custodyGuard = custodyGuard;
    this.cyclePlanner = cyclePlanner;
    this.lifeOs = lifeOs;
    this.enclavePurge = enclavePurge;
    this.inbox = inbox;
    this.users = users;
  }

  public record EgressCheckRequest(
      @JsonAlias("custody_tier") String custodyTier,
      String workflow,
      @JsonAlias("model_provider") String modelProvider,
      @JsonAlias("local_model") boolean localModel) {}

  @PostMapping("/custody/check-egress")
  public PersonalVaultCustodyGuard.EgressPolicyDecision checkEgress(
      @RequestBody EgressCheckRequest request) {
    users.requireUserId();
    return custodyGuard.assertLlmEgressAllowed(
        request.custodyTier(), request.workflow(), request.modelProvider(), request.localModel());
  }

  @PostMapping("/plan-cycle")
  public CyclePlannerService.CyclePlanResponse planCycle(
      @RequestBody CyclePlannerService.CyclePlanRequest request) {
    users.requireUserId();
    return cyclePlanner.planCycle(request);
  }

  @PostMapping("/distill-session")
  public LifeOsService.DistillSessionResult distillSession(
      @RequestBody LifeOsService.DistillSessionRequest request) {
    users.requireUserId();
    return lifeOs.distillSession(request);
  }

  @PostMapping("/vault-review")
  public LifeOsService.VaultReviewResult vaultReview(
      @RequestBody LifeOsService.VaultReviewRequest request) {
    return lifeOs.runVaultReview(users.requireUserId(), request);
  }

  @PostMapping("/chora-diff")
  public LifeOsService.BitemporalDiffResult choraDiff(
      @RequestBody LifeOsService.BitemporalDiffRequest request) {
    users.requireUserId();
    return lifeOs.computeChoraBitemporalDiff(request);
  }

  @PostMapping("/enclave-purge")
  public EnclavePurgeService.EnclavePurgeReceipt purgeEnclave(
      @RequestBody EnclavePurgeService.SignedPurgeOrder order) {
    users.requireUserId();
    return enclavePurge.executePurge(order);
  }

  @GetMapping("/system-health")
  public LifeOsService.SystemHealthSnapshot systemHealth() {
    long userId = users.requireUserId();
    long waiting = inbox == null ? 0L : inbox.waiting(userId);
    return lifeOs.defaultSystemHealthSnapshot(waiting);
  }

  @ExceptionHandler(PersonalVaultCustodyGuard.PersonalVaultCustodyException.class)
  ResponseEntity<Map<String, String>> custodyDenied(
      PersonalVaultCustodyGuard.PersonalVaultCustodyException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", ex.code(), "detail", Objects.toString(ex.detail(), "")));
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
