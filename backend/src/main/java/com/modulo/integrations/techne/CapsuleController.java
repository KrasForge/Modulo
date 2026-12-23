package com.modulo.integrations.techne;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.server.ResponseStatusException;

/**
 * The state of a git working copy for work that is parked. This server cannot see the working copy: Techne
 * reads it on the machine where it is. That is the machine of one person, so it belongs to one account here.
 */
@RestController
@RequestMapping("/api/capsules")
public class CapsuleController {
  public record Park(String repository, String nextVerification) {}

  private static final Logger log = LoggerFactory.getLogger(CapsuleController.class);
  private static final int MOST_RECORD = 8 * 1024 * 1024;
  private final McpClient techne;
  private final String subject;
  private final AuthenticatedUserService users;

  @Autowired
  public CapsuleController(ObjectMapper json, AuthenticatedUserService users, @Value("${modulo.worktree.owner-subject:}") String subject,
      @Value("${modulo.worktree.url:}") String url, @Value("${modulo.worktree.token-file:}") String token,
      @Value("${modulo.worktree.ca-file:}") String ca, @Value("${modulo.worktree.client-cert-file:}") String certificate,
      @Value("${modulo.worktree.client-key-file:}") String key) {
    this(McpClient.of(json, "modulo.worktree", new McpClient.Settings(url, token, ca, certificate, key)), subject, users);
    if (techne != null && this.subject.isEmpty()) throw new IllegalStateException("modulo.worktree.owner-subject: whose working copies are they?");
  }

  CapsuleController(McpClient techne, String subject, AuthenticatedUserService users) {
    this.techne = techne;
    this.subject = subject.strip();
    this.users = users;
  }

  /** Whether a working copy can be recorded for this account. */
  @GetMapping
  public Map<String, Boolean> status() {
    return Map.of("worktrees", mine());
  }

  /** The state now, with the command that has to pass next. */
  @PostMapping("/state")
  public JsonNode park(@RequestBody Park body) {
    if (body.repository() == null || !body.repository().matches("[a-z0-9][a-z0-9._-]{0,62}")) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidRepository");
    }
    return call("park_state", Map.of("repository", body.repository(), "next_verification", body.nextVerification() == null ? "" : body.nextVerification()),
        "techne.worktree-v1");
  }

  /** What differs from a record of {@link #park}. Techne checks the record against its own digest. */
  @PostMapping("/comparison")
  public JsonNode compare(@RequestBody JsonNode state) {
    if (!state.isObject() || state.toString().length() > MOST_RECORD) throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidWorktreeState");
    return call("compare_state", Map.of("record", state), "techne.worktree-comparison-v1");
  }

  private boolean mine() {
    return techne != null && subject.equals(users.requireUser().getOidcSubject());
  }

  private JsonNode call(String tool, Map<String, ?> arguments, String schema) {
    if (!mine()) throw new ResponseStatusException(HttpStatus.NOT_FOUND, "WorktreesNotConfigured");
    JsonNode answer;
    try {
      answer = techne.call(tool, arguments);
    } catch (RuntimeException unavailable) {
      log.warn("The working copy was not read: {}", unavailable.toString());
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "WorktreeUnavailable");
    }
    String refused = answer.path("error").path("code").asText("");
    if (!refused.isEmpty()) throw new ResponseStatusException(HttpStatus.UNPROCESSABLE_ENTITY, refused);
    if (!schema.equals(answer.path("schema").asText())) throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "WorktreeUnavailable");
    return answer;
  }

  @ExceptionHandler(ResponseStatusException.class)
  public ResponseEntity<Map<String, String>> failure(ResponseStatusException error) {
    return ResponseEntity.status(error.getStatusCode()).cacheControl(CacheControl.noStore()).body(Map.of("error", String.valueOf(error.getReason())));
  }
}
