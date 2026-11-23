package com.modulo.banking;

import java.util.List;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/** Bank connections (Enable Banking): approve access at the bank, then read balances and booked transactions. */
@RestController
@RequestMapping("/api/banking")
public class BankingController {
  private final BankingService banking;

  public BankingController(BankingService banking) {
    this.banking = banking;
  }

  @GetMapping("/status")
  public Map<String, Object> status() {
    return banking.status();
  }

  @GetMapping("/aspsps")
  public List<Map<String, Object>> aspsps(@RequestParam(defaultValue = "DE") String country) {
    return banking.aspsps(country);
  }

  @PostMapping("/auth")
  public Map<String, Object> startAuth(@RequestBody Map<String, Object> body) {
    Object days = body.get("days");
    return banking.startAuth(text(body, "aspspName"), text(body, "aspspCountry"), days instanceof Number number ? number.intValue() : null);
  }

  @PostMapping("/sessions")
  public Map<String, Object> completeAuth(@RequestBody Map<String, Object> body) {
    return banking.completeAuth(text(body, "code"), text(body, "state"));
  }

  @GetMapping("/sessions")
  public List<Map<String, Object>> sessions() {
    return banking.sessions();
  }

  @GetMapping("/sessions/{sessionId}")
  public Map<String, Object> sessionStatus(@PathVariable String sessionId) {
    return banking.sessionStatus(sessionId);
  }

  @DeleteMapping("/sessions/{sessionId}")
  public Map<String, Object> deleteSession(@PathVariable String sessionId) {
    banking.deleteSession(sessionId);
    return Map.of("deleted", true);
  }

  @GetMapping("/accounts/{accountUid}/transactions")
  public Map<String, Object> transactions(@PathVariable String accountUid, @RequestParam String dateFrom) {
    return banking.transactions(accountUid, dateFrom);
  }

  @GetMapping("/accounts/{accountUid}/balance")
  public Map<String, Object> balance(@PathVariable String accountUid) {
    return banking.balance(accountUid);
  }

  private static String text(Map<String, Object> body, String key) {
    Object value = body.get(key);
    if (!(value instanceof String text) || text.isBlank()) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, key.toUpperCase() + "_REQUIRED");
    return text.strip();
  }
}
