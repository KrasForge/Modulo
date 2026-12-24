package com.modulo.dossier;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.security.AuthenticatedUserService;
import java.util.List;
import java.util.Map;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/dossiers")
public class DossierController {
  public record Listing(List<DossierService.Entry> items, DossierService.Sources sources) {}
  public record Report(String namespace, String reportId) {}
  public record Table(String asset) {}

  private final DossierService dossiers;
  private final AuthenticatedUserService users;

  public DossierController(DossierService dossiers, AuthenticatedUserService users) {
    this.dossiers = dossiers;
    this.users = users;
  }

  @GetMapping
  public Listing list() {
    long owner = users.requireUserId();
    return new Listing(dossiers.list(owner), dossiers.sources(owner));
  }

  @GetMapping("/{sha256:[0-9a-f]{64}}")
  public ResponseEntity<String> body(@PathVariable String sha256) {
    return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON).body(dossiers.body(users.requireUserId(), sha256));
  }

  @PostMapping(consumes = MediaType.APPLICATION_JSON_VALUE)
  public DossierService.Entry keep(@RequestBody String document) {
    return dossiers.keep(users.requireUserId(), document);
  }

  @DeleteMapping("/{sha256:[0-9a-f]{64}}")
  public ResponseEntity<Void> delete(@PathVariable String sha256) {
    return dossiers.delete(users.requireUserId(), sha256) ? ResponseEntity.noContent().build() : ResponseEntity.notFound().build();
  }

  @PostMapping("/noesis")
  public DossierService.Entry report(@RequestBody Report wanted) {
    return dossiers.fetchReport(users.requireUserId(), named(wanted.namespace()), named(wanted.reportId()));
  }

  @GetMapping("/metron")
  public Map<String, JsonNode> tables() {
    return Map.of("tables", dossiers.tables(users.requireUserId()));
  }

  @PostMapping("/metron")
  public DossierService.Entry table(@RequestBody Table wanted) {
    return dossiers.fetchTable(users.requireUserId(), named(wanted.asset()));
  }

  private static String named(String text) {
    if (text == null || text.isBlank() || text.length() > 1000) throw new DossierException(HttpStatus.BAD_REQUEST, "DossierNameMissing", "");
    return text.strip();
  }

  @ExceptionHandler(DossierException.class)
  ResponseEntity<Map<String, String>> refused(DossierException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason(), "detail", refusal.detail));
  }
}
