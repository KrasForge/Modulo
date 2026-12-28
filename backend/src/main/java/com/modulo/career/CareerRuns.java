package com.modulo.career;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxService;
import com.modulo.inbox.JobApplicationCards;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisTriggerRuns;
import java.io.IOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.Base64;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Starts the workflows job-tailor, job-stage and job-submit in Praxis and takes what their worker says (ADR-0023). The worker names
 * a run and never an owner: whose run it is stands in {@code career_runs}.
 */
@Service
public class CareerRuns {
  static final String BUNDLE_SCHEMA = "aristoteles.career.bundle-v1";
  static final String POLICY_SCHEMA = "aristoteles.career.standing_permission-v1";
  /** The limits of praxis.career.signoff and of the browser, which both check them again. */
  static final Set<String> TIER_A = Set.of("driver_greenhouse_v2", "driver_lever_v1", "driver_ashby_v1", "driver_personio_workable_v1");
  static final int MOST_PER_DAY = 10, MOST_DAYS = 90;
  /** Only the worker's own view on this machine, so that a message cannot send Modulo anywhere else. */
  private static final Pattern LINK = Pattern.compile("http://127\\.0\\.0\\.1:[0-9]{2,5}/[A-Za-z0-9_-]{20,64}/");

  private final CareerService career;
  private final InboxService inbox;
  private final InboxCards cards;
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisTriggerRuns followed;
  private final com.modulo.files.WorkspaceFileStore files;
  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final ObjectMapper json;
  private final HttpClient http = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).followRedirects(HttpClient.Redirect.NEVER).build();

  public CareerRuns(CareerService career, InboxService inbox, InboxCards cards, ObjectProvider<PraxisClient> clients, PraxisTriggerRuns followed,
      com.modulo.files.WorkspaceFileStore files, JdbcTemplate jdbc, PlatformTransactionManager manager, ObjectMapper json) {
    this.career = career;
    this.inbox = inbox;
    this.cards = cards;
    this.clients = clients;
    this.followed = followed;
    this.files = files;
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(manager);
    this.json = json;
  }

  public record Start(JsonNode bundle, JsonNode receipt, String employer) {}

  /** {@code cv} is what the owner chose as the CV to follow, or null: language, focus and the names of its records. */
  public record Tailor(String applicationId, JsonNode cv) {}

  public record Started(String runId, String graphId) {}

  // Starting

  /** /job-stage: Praxis checks the receipt of the grounding gate, and the browser fills in the form. Nothing is sent. */
  public Started stage(long owner, Start wanted) {
    if (wanted == null || wanted.bundle() == null || wanted.receipt() == null || !wanted.receipt().isObject()
        || !BUNDLE_SCHEMA.equals(wanted.bundle().path("schema").asText()) || wanted.bundle().toString().length() > 1_000_000) {
      throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidCareerBundle");
    }
    client();
    String run = "career-" + UUID.randomUUID();
    ObjectNode inputs = json.createObjectNode();
    inputs.set("bundle", wanted.bundle());
    inputs.set("receipt", wanted.receipt());
    jdbc.update("insert into career_runs (run_id, kind, owner_id, employer, bundle) values (?, 'stage', ?, ?, ?)", run, owner,
        InboxCards.fit(wanted.employer(), 300), wanted.bundle().toString());
    return prepare(owner, run, "job-stage", inputs);
  }

  /**
   * /job-tailor: an agent chooses what goes into the CV and the letter for a saved vacancy, and the browser fills in the
   * form. The result is the same card as after {@link #stage}, and nothing is sent before it is signed.
   */
  public Started tailor(long owner, Tailor wanted) {
    if (wanted == null) throw CareerService.refuse(HttpStatus.BAD_REQUEST, "VacancyIncomplete");
    client();
    ObjectNode cv = guidance(wanted.cv());
    ObjectNode vacancy = career.vacancy(owner, wanted.applicationId());
    if (cv != null) vacancy.set("cv", cv);
    String run = "career-" + UUID.randomUUID();
    // One at a time for each vacancy: every run costs a model call. One statement, so that two clicks make one run.
    int made = transaction.execute(status -> {
      jdbc.queryForList("select pg_advisory_xact_lock(hashtext(?))::text", String.class, "career-tailor:" + owner);
      return jdbc.update("""
          insert into career_runs (run_id, kind, owner_id, employer, vacancy_id) select ?, 'stage', ?, ?, ? where not exists (
            select 1 from career_runs where owner_id = ? and vacancy_id = ? and bundle is null and started_at > now() - interval '45 minutes')""",
          run, owner, vacancy.path("employer").asText(), vacancy.path("vacancy_id").asText(), owner, vacancy.path("vacancy_id").asText());
    });
    if (made == 0) throw CareerService.refuse(HttpStatus.CONFLICT, "ApplicationInPreparation");
    ObjectNode inputs = json.createObjectNode();
    inputs.set("vacancy", vacancy);
    return prepare(owner, run, "job-tailor", inputs);
  }

  /** Only these three, and short: they go to the model. */
  private ObjectNode guidance(JsonNode cv) {
    if (cv == null || cv.isNull()) return null;
    JsonNode focus = cv.path("focus"), entries = cv.path("entries");
    boolean good = Set.of("de", "en").contains(cv.path("language").asText()) && focus.isTextual() && focus.asText().length() <= 500
        && entries.isArray() && entries.size() <= 200;
    ObjectNode made = json.createObjectNode().put("language", cv.path("language").asText()).put("focus", focus.asText());
    var names = made.putArray("entries");
    for (JsonNode entry : entries) {
      good &= entry.isTextual() && !entry.asText().isBlank() && entry.asText().length() <= 200;
      names.add(entry.asText());
    }
    if (!good) throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidCvChoice");
    return made;
  }

  private Started prepare(long owner, String run, String workflow, ObjectNode inputs) {
    inputs.put("run_id", run);
    try {
      return new Started(run, start(owner, run, "stage", workflow, inputs, "career-stage-" + run));
    } catch (com.modulo.integrations.praxis.PraxisException refused) {
      // After a lost answer it may run all the same, and then its worker needs this row.
      if (refused.status() >= 400 && refused.status() < 500) jdbc.update("delete from career_runs where run_id = ? and kind = 'stage' and graph_id is null", run);
      throw refused;
    }
  }

  /** /job-submit for an application that its owner has just signed. Asking again for the same signature starts nothing new. */
  public void send(InboxCard card, InboxService.Receipt receipt) {
    JsonNode inputs = career.dispatch(card.ownerId(), card.id());
    String run = card.externalId();
    jdbc.update("insert into career_runs (run_id, kind, owner_id) values (?, 'submit', ?) on conflict do nothing", run, card.ownerId());
    start(card.ownerId(), run, "submit", "job-submit", inputs, "career-submit-" + receipt.id());
  }

  private String start(long owner, String run, String kind, String name, JsonNode inputs, String key) {
    PraxisClient client = client();
    String as = PraxisIdentity.of(owner).onBehalfOf();
    // The files are those of Praxis, examples/workflows/ops_life. Installing the same one again changes nothing.
    JsonNode workflow = client.installWorkflow(source(name), as);
    String graph = client.runWorkflow(workflow.path("name").asText(), workflow.path("version").asText(), workflow.path("digest").asText(), inputs, key, as)
        .path("graph_id").asText();
    jdbc.update("update career_runs set graph_id = ? where run_id = ? and kind = ? and owner_id = ?", graph, run, kind, owner);
    followed.follow(owner, graph, name, run);
    return graph;
  }

  private PraxisClient client() {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw CareerService.refuse(HttpStatus.SERVICE_UNAVAILABLE, "PraxisNotConfigured");
    return client;
  }

  private static String source(String name) {
    try (var file = new ClassPathResource("career/" + name + ".toml").getInputStream()) {
      return new String(file.readAllBytes(), StandardCharsets.UTF_8);
    } catch (IOException missing) {
      throw new IllegalStateException(missing);
    }
  }

  // What the worker says

  /** Each message may come again after a lost answer. */
  public void event(JsonNode event) {
    String run = event.path("run_id").asText();
    switch (event.path("event").asText()) {
      case "staged" -> staged(owner(run, "stage"), run, event);
      case "submitted" -> {
        long owner = owner(run, "submit");
        if (!event.path("receipt").path("run_id").asText().equals(run)) throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidSubmissionReceipt");
        career.submitted(owner, event.path("receipt"));
        cards.withdraw(owner, JobApplicationCards.SOURCE, run);
      }
      case "takeover" -> takeover(owner(run, null), run, event.path("link").asText());
      case "takeover_done" -> release(owner(run, null), run);
      default -> throw CareerService.refuse(HttpStatus.BAD_REQUEST, "UnknownCareerEvent");
    }
  }

  private long owner(String run, String kind) {
    return jdbc.queryForList("select owner_id from career_runs where run_id = ? and (?::text is null or kind = ?) limit 1", Long.class, run, kind, kind)
        .stream().findFirst().orElseThrow(() -> CareerService.refuse(HttpStatus.NOT_FOUND, "CareerRunNotFound"));
  }

  private void staged(long owner, String run, JsonNode event) {
    JsonNode staged = event.path("staged");
    JobApplicationCards.requireStaged(staged);
    if (!staged.path("run_id").asText().equals(run)) throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
    // It is on its way already; the card must not ask again.
    if (exists(run)) return;
    var stored = new HashMap<String, String>();
    for (var file : CareerService.FILES.entrySet()) {
      byte[] content;
      try {
        content = Base64.getDecoder().decode(event.path("files").path(file.getKey()).asText());
      } catch (IllegalArgumentException unreadable) {
        throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
      }
      String digest = CareerService.sha256(content);
      if (!staged.path(file.getValue().getFirst()).asText().equals("artifact://sha256:" + digest)) throw CareerService.refuse(HttpStatus.CONFLICT, "ArtifactDrift");
      String id = "career-" + file.getKey() + "-" + digest;
      files.put(owner, CareerService.WORKSPACE, id, file.getKey(), file.getValue().get(1), content);
      stored.put(file.getKey(), id);
    }
    var row = jdbc.queryForMap("select bundle, employer, vacancy_id from career_runs where run_id = ? and kind = 'stage' and owner_id = ?", run, owner);
    JsonNode bundle = row.get("bundle") == null ? event.path("bundle") : read(row.get("bundle").toString());
    // The worker made this one. It has to be for the vacancy that the owner chose.
    if (row.get("vacancy_id") != null && !row.get("vacancy_id").equals(bundle.path("vacancy").path("vacancy_id").asText())) {
      throw CareerService.refuse(HttpStatus.CONFLICT, "ArtifactDrift");
    }
    InboxCard card = career.stage(owner, new CareerService.Staged(staged, bundle, (String) row.get("employer"), stored));
    jdbc.update("update career_runs set bundle = ? where run_id = ? and kind = 'stage' and bundle is null", bundle.toString(), run);
    sendUnderPermission(owner, card);
  }

  private boolean exists(String run) {
    return !jdbc.queryForList("select 1 from career_runs where run_id = ? and kind = 'submit'", Integer.class, run).isEmpty();
  }

  // Standing permissions

  public record PermissionRequest(List<String> drivers, int maxPerDay, int days) {}

  public record Permission(String policyId, List<String> drivers, int maxPerDay, Instant expiresOn, String state, int usedToday) {}

  /** The card with a policy. It holds only once its owner has signed it in the inbox. */
  public InboxCard ask(long owner, PermissionRequest wanted) {
    if (wanted == null || wanted.drivers() == null || wanted.drivers().isEmpty() || !TIER_A.containsAll(wanted.drivers())
        || wanted.maxPerDay() < 1 || wanted.maxPerDay() > MOST_PER_DAY || wanted.days() < 1 || wanted.days() > MOST_DAYS) {
      throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidStandingPermission");
    }
    String id = "standing-" + UUID.randomUUID();
    String expires = Instant.now().plus(wanted.days(), ChronoUnit.DAYS).truncatedTo(ChronoUnit.SECONDS).toString().replace("Z", "+00:00");
    ObjectNode policy = json.createObjectNode().put("schema", POLICY_SCHEMA).put("policy_id", id).put("max_per_day", wanted.maxPerDay()).put("expires_on", expires);
    policy.set("ats_drivers", json.valueToTree(new TreeSet<>(wanted.drivers())));
    ObjectNode payload = json.createObjectNode();
    payload.set("policy", policy);
    InboxCard card = inbox.put(owner, new NewCard(JobApplicationCards.SOURCE, id, JobApplicationCards.STANDING,
        "Send up to " + wanted.maxPerDay() + " applications a day without asking",
        "Until " + expires.substring(0, 10) + ", for: " + String.join(", ", new TreeSet<>(wanted.drivers()))
            + ". Only forms with one page and without an open question. You can end this at any time under Career.",
        "policy " + id, CareerService.sha256(CareerService.canonical(policy)), payload));
    jdbc.update("insert into career_standing_permissions (policy_id, owner_id, card_id) values (?, ?, ?)", id, owner, card.id());
    return card;
  }

  public List<Permission> permissions(long owner) {
    return jdbc.queryForList("select policy_id, card_id, revoked_at from career_standing_permissions where owner_id = ? order by created_at desc limit 50", owner)
        .stream().map(row -> {
          InboxCard card = inbox.get(owner, (UUID) row.get("card_id"));
          JsonNode policy = card.payload().path("policy");
          Instant expires = Instant.parse(policy.path("expires_on").asText().replace("+00:00", "Z"));
          String state = row.get("revoked_at") != null ? "revoked" : !Instant.now().isBefore(expires) ? "expired"
              : approved(owner, card) != null ? "active" : card.state().equals("OPEN") ? "waiting" : "rejected";
          var drivers = new java.util.ArrayList<String>();
          policy.path("ats_drivers").forEach(driver -> drivers.add(driver.asText()));
          return new Permission(card.externalId(), drivers, policy.path("max_per_day").asInt(), expires, state, used(card.externalId()));
        }).toList();
  }

  /** Modulo hands it out no more, and only Modulo has it. */
  public void revoke(long owner, String policyId) {
    if (jdbc.update("update career_standing_permissions set revoked_at = coalesce(revoked_at, clock_timestamp()) where owner_id = ? and policy_id = ?", owner, policyId) == 0) {
      throw CareerService.refuse(HttpStatus.NOT_FOUND, "StandingPermissionNotFound");
    }
    cards.withdraw(owner, JobApplicationCards.SOURCE, policyId);
  }

  private InboxService.Receipt approved(long owner, InboxCard card) {
    return inbox.receipts(owner, card.id()).stream()
        .filter(receipt -> receipt.outcome().equals("APPROVED") && receipt.artifactSha256().equals(card.artifactSha256())).findFirst().orElse(null);
  }

  /** The days of the browser are those of UTC. */
  private int used(String policyId) {
    return jdbc.queryForObject("select count(*) from career_runs where policy_id = ? and (started_at at time zone 'UTC')::date = (now() at time zone 'UTC')::date",
        Integer.class, policyId);
  }

  private void sendUnderPermission(long owner, InboxCard card) {
    JsonNode staged = card.payload().path("staged");
    if (!staged.path("unresolved_human_questions").isEmpty() || staged.path("wizard_steps").asInt() != 1) return;
    Permission found = permissions(owner).stream().filter(p -> p.state().equals("active") && p.drivers().contains(staged.path("ats_driver").asText())
        && p.usedToday() < p.maxPerDay()).findFirst().orElse(null);
    if (found == null) return;
    String run = card.externalId();
    // Under the lock of the permission, so that two applications at the same moment count as two.
    UUID signed = transaction.execute(status -> {
      var row = jdbc.queryForList("select card_id from career_standing_permissions where policy_id = ? and owner_id = ? and revoked_at is null for update",
          UUID.class, found.policyId(), owner);
      if (row.isEmpty() || used(found.policyId()) >= found.maxPerDay()) return null;
      return jdbc.update("insert into career_runs (run_id, kind, owner_id, policy_id) values (?, 'submit', ?, ?) on conflict do nothing", run, owner, found.policyId()) == 1
          ? row.getFirst() : null;
    });
    if (signed == null) return;
    InboxCard permission = inbox.get(owner, signed);
    ObjectNode signoff = json.createObjectNode();
    signoff.set("policy", permission.payload().path("policy"));
    signoff.set("signoff", approved(owner, permission).envelope());
    try {
      start(owner, run, "submit", "job-submit", career.dispatch(owner, card, signoff), "career-submit-" + run);
    } catch (RuntimeException unavailable) {
      jdbc.update("delete from career_runs where run_id = ? and kind = 'submit' and graph_id is null", run);
      throw unavailable;  // the worker says it again, and until then the card can be signed
    }
    ObjectNode payload = card.payload().deepCopy();
    payload.putArray("actions");
    inbox.put(owner, new NewCard(card.source(), run, card.kind(), card.title(), "Goes out under your standing permission.", card.artifactRef(), card.artifactSha256(), payload));
  }

  // A person takes the browser over

  private void takeover(long owner, String run, String link) {
    if (!LINK.matcher(link).matches()) throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidTakeoverLink");
    jdbc.update("insert into career_takeovers (run_id, owner_id, link) values (?, ?, ?) on conflict (run_id) do update set link = excluded.link, "
        + "created_at = clock_timestamp()", run, owner, link);
    ObjectNode payload = json.createObjectNode().put("runId", run);
    payload.putArray("actions");
    String about = jdbc.queryForList("select title from inbox_cards where owner_id = ? and source = ? and external_id = ?", String.class, owner, JobApplicationCards.SOURCE, run)
        .stream().findFirst().orElse("A job application");
    inbox.put(owner, new NewCard(JobApplicationCards.SOURCE, "takeover:" + run, JobApplicationCards.TAKEOVER, InboxCards.fit("The browser needs you: " + about, 300),
        "The site asks for a person. Solve the check here, then the browser goes on. It waits for two hours.", "run " + run,
        CareerService.sha256(link.getBytes(StandardCharsets.UTF_8)), payload));
  }

  private void release(long owner, String run) {
    jdbc.update("delete from career_takeovers where run_id = ? and owner_id = ?", run, owner);
    cards.withdraw(owner, JobApplicationCards.SOURCE, "takeover:" + run);
  }

  public byte[] frame(long owner, String run) {
    return ask(owner, run, HttpRequest.newBuilder().GET(), "frame");
  }

  public void input(long owner, String run, JsonNode input) {
    ask(owner, run, HttpRequest.newBuilder().header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(input.toString())), "input");
  }

  /** The browser of the worker is on this machine. Its address stays here; the owner sees only pictures. */
  private byte[] ask(long owner, String run, HttpRequest.Builder request, String what) {
    String link = jdbc.queryForList("select link from career_takeovers where run_id = ? and owner_id = ?", String.class, run, owner).stream().findFirst()
        .orElseThrow(() -> CareerService.refuse(HttpStatus.NOT_FOUND, "TakeoverNotFound"));
    try {
      HttpResponse<byte[]> answer = http.send(request.uri(URI.create(link + what)).timeout(Duration.ofSeconds(20)).build(), HttpResponse.BodyHandlers.ofByteArray());
      if (answer.statusCode() == 200) return answer.body();
      if (answer.statusCode() == 422) throw CareerService.refuse(HttpStatus.BAD_REQUEST, "InvalidTakeoverInput");
      throw new IOException("HTTP " + answer.statusCode());
    } catch (java.net.ConnectException ended) {
      release(owner, run);
      throw CareerService.refuse(HttpStatus.GONE, "TakeoverEnded");
    } catch (IOException unavailable) {
      throw CareerService.refuse(HttpStatus.BAD_GATEWAY, "TakeoverUnavailable");
    } catch (InterruptedException stopped) {
      Thread.currentThread().interrupt();
      throw CareerService.refuse(HttpStatus.BAD_GATEWAY, "TakeoverUnavailable");
    }
  }

  private JsonNode read(String text) {
    try {
      return json.readTree(text);
    } catch (IOException unreadable) {
      throw new IllegalStateException(unreadable);
    }
  }

  /** For the view of the owner. */
  public Map<String, Object> state(long owner) {
    return Map.of("available", clients.getIfAvailable() != null, "permissions", permissions(owner), "drivers", new TreeSet<>(TIER_A));
  }
}
