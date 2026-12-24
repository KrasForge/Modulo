package com.modulo.integrations.metron;

import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import org.springframework.http.CacheControl;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

@RestController
@RequestMapping("/api/ledger")
public class LedgerController {
  private final LedgerService ledger;
  private final AuthenticatedUserService users;

  public LedgerController(LedgerService ledger, AuthenticatedUserService users) {
    this.ledger = ledger;
    this.users = users;
  }

  @GetMapping
  public ResponseEntity<LedgerService.Ledger> read() {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ledger.read(users.requireUser().getOidcSubject()));
  }

  @GetMapping("/ages")
  public ResponseEntity<Map<String, Object>> ages() {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("tables", ledger.ages(users.requireUser().getOidcSubject())));
  }

  @GetMapping("/training-load")
  public ResponseEntity<LedgerService.TrainingLoad> trainingLoad() {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(ledger.trainingLoad(users.requireUser().getOidcSubject()));
  }

  @ExceptionHandler(ResponseStatusException.class)
  ResponseEntity<Map<String, String>> refused(ResponseStatusException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", String.valueOf(refusal.getReason())));
  }
}
