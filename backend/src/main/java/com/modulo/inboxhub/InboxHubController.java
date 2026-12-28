package com.modulo.inboxhub;

import com.modulo.inboxhub.InboxHubDtos.*;
import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import java.util.Objects;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.server.ResponseStatusException;

/**
 * Modulo Inbox Hub &amp; Boundary Command Center REST API ({@code /api/inbox-hub/*}).
 *
 * <p>Enforces PostgreSQL RLS + cross-enclave opaque urgency counters ({@code INBOX-INV-02}),
 * 3-stage OPSEC outbound airlock pre-flight ({@code INBOX-INV-03}), Quiet Digest buffering
 * ({@code INBOX-INV-05}), and tamper-evident Merkle receipt verification with {@code 409
 * ArtifactDrift} protection ({@code INBOX-INV-06}).
 */
@RestController
@RequestMapping("/api/inbox-hub")
public class InboxHubController {

  private final InboxHubService service;
  private final AuthenticatedUserService users;

  public InboxHubController(InboxHubService service, AuthenticatedUserService users) {
    this.service = service;
    this.users = users;
  }

  @GetMapping("/bootstrap")
  public BootstrapResponse bootstrap(
      @RequestParam(name = "enclave", defaultValue = "internal_eng") String enclave,
      @RequestParam(name = "quietMode", defaultValue = "false") boolean quietMode) {
    long ownerId = users.requireUserId();
    return service.bootstrap(ownerId, enclave, quietMode);
  }

  @PostMapping("/items")
  public BoundaryItemDto createItem(@RequestBody CreateItemRequest request) {
    long ownerId = users.requireUserId();
    return service.createItem(ownerId, request);
  }

  @PatchMapping("/items/{id}")
  public BoundaryItemDto updateItem(
      @PathVariable("id") String id, @RequestBody UpdateItemRequest request) {
    long ownerId = users.requireUserId();
    return service.updateItem(ownerId, id, request);
  }

  @PostMapping("/captures/{id}/route")
  public RouteCaptureResponse routeCapture(
      @PathVariable("id") String id, @RequestBody RouteCaptureRequest request) {
    long ownerId = users.requireUserId();
    return service.routeCapture(ownerId, id, request);
  }

  @PostMapping("/outbound/stage")
  public BoundaryItemDto stageOutbound(@RequestBody StageOutboundRequest request) {
    long ownerId = users.requireUserId();
    return service.stageOutbound(ownerId, request);
  }

  @PostMapping("/gates/{id}/decide")
  public GateDecideResponse decideGate(
      @PathVariable("id") String id, @RequestBody GateDecideRequest request) {
    long ownerId = users.requireUserId();
    return service.decideGate(ownerId, id, request);
  }

  @GetMapping("/ledger/verify")
  public LedgerVerifyResponse verifyLedger(
      @RequestParam(name = "enclave", defaultValue = "internal_eng") String enclave) {
    long ownerId = users.requireUserId();
    return service.verifyLedger(ownerId, enclave);
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException ex) {
    return ResponseEntity.status(ex.getStatusCode())
        .body(Map.of("code", Objects.toString(ex.getReason(), "RequestRefused")));
  }
}
