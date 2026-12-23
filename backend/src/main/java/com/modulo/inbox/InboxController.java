package com.modulo.inbox;

import com.modulo.audit.AuditEventService;
import com.modulo.inbox.InboxService.NewCard;
import com.modulo.inbox.InboxService.Receipt;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/inbox/cards")
public class InboxController {
  private final InboxService inbox;
  private final AuthenticatedUserService users;
  private final AuditEventService audit;

  public InboxController(InboxService inbox, AuthenticatedUserService users, AuditEventService audit) {
    this.inbox = inbox;
    this.users = users;
    this.audit = audit;
  }

  @GetMapping
  public Map<String, Object> list(@RequestParam(defaultValue = "OPEN") String state,
      @RequestParam(required = false) UUID before, @RequestParam(defaultValue = "50") int limit) {
    if (!Set.of("OPEN", "RESOLVED", "WITHDRAWN").contains(state)) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidState");
    return Map.of("cards", inbox.list(users.requireUserId(), state, before, limit), "outcomes", InboxService.OUTCOMES);
  }

  /** For tools that act for the user, such as modulo_mcp. */
  @PutMapping
  public InboxCard put(@RequestBody NewCard card) {
    return inbox.put(users.requireUserId(), card);
  }

  @GetMapping("/{id}")
  public InboxCard get(@PathVariable UUID id) {
    return inbox.get(users.requireUserId(), id);
  }

  @GetMapping("/{id}/receipts")
  public List<Receipt> receipts(@PathVariable UUID id) {
    return inbox.receipts(users.requireUserId(), id);
  }

  @PostMapping("/{id}/resolution")
  public Receipt resolve(@PathVariable UUID id, @RequestBody Resolution resolution) {
    User user = users.requireUser();
    Receipt receipt = inbox.resolve(user.getId(), actor(user), id, resolution);
    audit.record("INBOX_CARD_RESOLVED", null, null, null, receipt.outcome(), null,
        "card=" + id + " receipt=" + receipt.id() + " artifact=" + receipt.artifactSha256());
    return receipt;
  }

  /** Whoever checks a receipt elsewhere knows the sign-in provider's subject, not Modulo's user ids. */
  private String actor(User user) {
    return user.getOidcSubject() == null ? "modulo|" + user.getId() : users.trustedIssuer() + "|" + user.getOidcSubject();
  }

  @ExceptionHandler(InboxException.class)
  ResponseEntity<Map<String, String>> refused(InboxException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason()));
  }
}
