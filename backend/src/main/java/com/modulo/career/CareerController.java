package com.modulo.career;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.audit.AuditEventService;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxException;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateStore;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/career")
public class CareerController {
  static final String ENTITIES = "career-entities";
  private final CareerService career;
  private final CareerRuns runs;
  private final PluginStateStore state;
  private final AuthenticatedUserService users;
  private final AuditEventService audit;
  private final ObjectMapper json;

  public CareerController(CareerService career, CareerRuns runs, PluginStateStore state, AuthenticatedUserService users, AuditEventService audit, ObjectMapper json) {
    this.career = career;
    this.runs = runs;
    this.state = state;
    this.users = users;
    this.audit = audit;
    this.json = json;
  }

  /** Registers the types {@code career.*} for frontmatter. Doing it again changes nothing. */
  @PostMapping("/entities")
  public Map<String, Object> entities() throws IOException {
    JsonNode types = json.readTree(new ClassPathResource("career/career-entities-v1.json").getInputStream()).path("entities");
    types.fields().forEachRemaining(type -> state.registerSchema(CareerService.WORKSPACE, ENTITIES, type.getKey(), 1, type.getValue().toString()));
    return Map.of("registered", types.size());
  }

  @PostMapping("/leads")
  public Map<String, Object> leads(@RequestBody List<CareerService.Lead> leads) {
    return Map.of("leads", career.leads(users.requireUserId(), leads));
  }

  @PostMapping("/applications")
  public InboxCard stage(@RequestBody CareerService.Staged staged) {
    return career.stage(users.requireUserId(), staged);
  }

  @GetMapping("/applications/{card}/files/{name}")
  public ResponseEntity<byte[]> file(@PathVariable UUID card, @PathVariable String name) {
    byte[] content = career.file(users.requireUserId(), card, name);
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.parseMediaType(CareerService.FILES.get(name).get(1)))
        .header("X-Content-Type-Options", "nosniff").header("Content-Security-Policy", "sandbox").body(content);
  }

  @GetMapping("/applications/{card}/dispatch")
  public ResponseEntity<JsonNode> dispatch(@PathVariable UUID card) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(career.dispatch(users.requireUserId(), card));
  }

  @GetMapping("/applications/{card}/files/{name}/pages/{number}")
  public ResponseEntity<byte[]> page(@PathVariable UUID card, @PathVariable String name, @PathVariable int number) {
    var page = career.page(users.requireUserId(), card, name, number);
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_PNG).header("X-Content-Type-Options", "nosniff")
        .header("X-Page-Count", Integer.toString(page.of())).body(page.png());
  }

  /** /job-stage for a bundle that the gate of Noesis has passed. */
  @PostMapping("/runs")
  public CareerRuns.Started start(@RequestBody CareerRuns.Start wanted) {
    return runs.stage(users.requireUserId(), wanted);
  }

  /** /job-tailor for a vacancy on the board of its owner. */
  @PostMapping("/runs/tailor")
  public CareerRuns.Started tailor(@RequestBody CareerRuns.Tailor wanted) {
    return runs.tailor(users.requireUserId(), wanted);
  }

  @GetMapping("/runs/state")
  public Map<String, Object> state() {
    return runs.state(users.requireUserId());
  }

  @PostMapping("/standing-permissions")
  public InboxCard permission(@RequestBody CareerRuns.PermissionRequest wanted) {
    return runs.ask(users.requireUserId(), wanted);
  }

  @DeleteMapping("/standing-permissions/{policy}")
  public ResponseEntity<Void> revoke(@PathVariable String policy) {
    runs.revoke(users.requireUserId(), policy);
    return ResponseEntity.noContent().build();
  }

  @GetMapping("/takeovers/{run}/frame")
  public ResponseEntity<byte[]> frame(@PathVariable String run) {
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).contentType(MediaType.IMAGE_JPEG).header("X-Content-Type-Options", "nosniff")
        .body(runs.frame(users.requireUserId(), run));
  }

  @PostMapping("/takeovers/{run}/input")
  public ResponseEntity<Void> input(@PathVariable String run, @RequestBody JsonNode input) {
    runs.input(users.requireUserId(), run, input);
    return ResponseEntity.noContent().build();
  }

  @PostMapping("/submissions")
  public ResponseEntity<Void> submitted(@RequestBody JsonNode proof) {
    career.submitted(users.requireUserId(), proof);
    return ResponseEntity.noContent().build();
  }

  public record AccountRequest(@com.fasterxml.jackson.annotation.JsonAlias("employer_domain") String employerDomain) {}

  @PostMapping("/accounts")
  public CareerService.Account account(@RequestBody AccountRequest request) {
    return career.account(users.requireUserId(), request.employerDomain());
  }

  /** Every look at a password is in the audit log. */
  @PostMapping("/accounts/{domain}/password")
  public ResponseEntity<Map<String, String>> password(@PathVariable String domain) {
    String found = career.password(users.requireUserId(), domain).orElseThrow(() -> new InboxException(HttpStatus.NOT_FOUND, "AccountNotFound"));
    audit.record("CAREER_PASSWORD_SHOWN", null, null, null, "SHOWN", null, "employer=" + domain);
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(Map.of("password", found));
  }

  @ExceptionHandler(com.modulo.integrations.praxis.PraxisException.class)
  ResponseEntity<Map<String, String>> unavailable(com.modulo.integrations.praxis.PraxisException refusal) {
    return ResponseEntity.status(HttpStatus.BAD_GATEWAY).body(Map.of("code", refusal.code()));
  }

  @ExceptionHandler(InboxException.class)
  ResponseEntity<Map<String, String>> refused(InboxException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason()));
  }
}
