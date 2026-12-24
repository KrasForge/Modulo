package com.modulo.evidence;

import com.modulo.security.AuthenticatedUserService;
import java.util.List;
import java.util.Map;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/evidence")
public class EvidenceController {
  public record Question(String claim, String area) {}
  /** {@code card} is null for a claim that was never checked. */
  public record Found(boolean mayCheck, EvidenceService.Card card) {}

  private final EvidenceService evidence;
  private final AuthenticatedUserService users;

  public EvidenceController(EvidenceService evidence, AuthenticatedUserService users) {
    this.evidence = evidence;
    this.users = users;
  }

  @GetMapping
  public Found find(@RequestParam String claim, @RequestParam(defaultValue = "") String area) {
    long owner = users.requireUserId();
    return new Found(evidence.mayCheck(owner), evidence.find(owner, claim.strip(), area.strip()).orElse(null));
  }

  @PostMapping("/checks")
  public EvidenceService.Card check(@RequestBody Question question) {
    return evidence.check(users.requireUserId(), question.claim() == null ? "" : question.claim().strip(),
        question.area() == null ? "" : question.area().strip());
  }

  @GetMapping("/affected-notes")
  public Map<String, List<EvidenceService.Affected>> affected() {
    return Map.of("notes", evidence.affected(users.requireUserId()));
  }

  @GetMapping("/spans")
  public EvidenceBundle.Citation span(@RequestParam String publication, @RequestParam int start, @RequestParam int end) {
    return evidence.span(users.requireUserId(), publication, start, end);
  }

  @GetMapping("/unanswered")
  public Map<String, List<EvidenceService.Unanswered>> unanswered() {
    return Map.of("claims", evidence.unanswered(users.requireUserId()));
  }

  /** For {@code noesis verify-bundle}. */
  @GetMapping("/bundles/{sha256}")
  public ResponseEntity<String> bundle(@PathVariable String sha256) {
    return ResponseEntity.ok().contentType(MediaType.APPLICATION_JSON)
        .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"evidence.json\"").body(evidence.bundle(users.requireUserId(), sha256));
  }

  @GetMapping("/bundles/{sha256}/diff")
  public EvidenceService.Vintages diff(@PathVariable String sha256) {
    return evidence.compare(users.requireUserId(), sha256);
  }

  @ExceptionHandler(EvidenceException.class)
  ResponseEntity<Map<String, String>> refused(EvidenceException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason()));
  }
}
