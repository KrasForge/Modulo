package com.modulo.career;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.files.WorkspaceFileStore;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxException;
import com.modulo.inbox.InboxService;
import com.modulo.inbox.JobApplicationCards;
import com.modulo.inboxhub.InboxHubDtos.CreateItemRequest;
import com.modulo.inboxhub.InboxHubService;
import com.modulo.remote.RemoteCredentialStore;
import com.modulo.state.PluginStateStore;
import java.io.ByteArrayOutputStream;
import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.util.HexFormat;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.function.Consumer;
import java.util.regex.Pattern;
import javax.imageio.ImageIO;
import org.apache.pdfbox.pdmodel.PDDocument;
import org.apache.pdfbox.rendering.PDFRenderer;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * The path of a job application through Modulo (ADR-0023): leads and stages go to the existing board Career →
 * Applications, a staged application becomes a card in the inbox, and a sent one gets dates to follow up on.
 */
@Service
public class CareerService {
  static final String WORKSPACE = "personal";
  static final String NAMESPACE = "career-applications";
  static final String KEY = "data";
  static final String SCHEMA = "modulo.workspace.career-applications";
  static final String SUBMISSION_SCHEMA = "aristoteles.career.submission_receipt-v1";
  /** Files of a card: name, field of the staged application and media type. */
  static final Map<String, List<String>> FILES = Map.of(
      "cv", List.of("cv_pdf_artifact", "application/pdf"),
      "cover-letter", List.of("cover_pdf_artifact", "application/pdf"),
      "screenshot", List.of("presubmit_screenshot_artifact", "image/webp"),
      "form-fields", List.of("form_fields_artifact", "application/json"));
  private static final Pattern HOST = Pattern.compile("(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}");
  private static final Pattern MAILBOX = Pattern.compile("([A-Za-z0-9._-]{1,40})@([A-Za-z0-9.-]{3,190})");
  private static final String PASSWORD_LETTERS = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!#%+=?@_-";
  private static final Set<String> BEFORE_SENDING = Set.of("Saved", "Preparing");

  private final InboxService inbox;
  private final InboxHubService hub;
  private final WorkspaceFileStore files;
  private final PluginStateStore state;
  private final RemoteCredentialStore secrets;
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final String mailbox;

  public CareerService(InboxService inbox, InboxHubService hub, WorkspaceFileStore files, PluginStateStore state,
      RemoteCredentialStore secrets, JdbcTemplate jdbc, ObjectMapper json, @Value("${modulo.career.mailbox:}") String mailbox) {
    this.inbox = inbox;
    this.hub = hub;
    this.files = files;
    this.state = state;
    this.secrets = secrets;
    this.jdbc = jdbc;
    this.json = json;
    this.mailbox = mailbox.strip();
  }

  public record Lead(@JsonAlias("vacancy_id") String vacancyId, String employer, @JsonAlias("role_title") String roleTitle,
      @JsonAlias("apply_url") String applyUrl, String location, String salary, @JsonAlias("fit_score") Double fitScore,
      @JsonAlias("skill_coverage") Double skillCoverage, @JsonAlias("evidence_density") Double evidenceDensity,
      @JsonAlias("comp_unverified") Boolean compUnverified) {}

  /** {@code files} maps the names of {@link #FILES} to files that were uploaded to the workspace before. */
  public record Staged(JsonNode staged, JsonNode bundle, String employer, Map<String, String> files) {}

  /** Never contains the password. */
  public record Account(String employerDomain, String alias, boolean created) {}

  // Leads

  /** Vacancies that passed the filter. A record that somebody works on already keeps its stage and its texts. */
  public int leads(long owner, List<Lead> leads) {
    if (leads == null || leads.isEmpty() || leads.size() > 200) throw refuse(HttpStatus.BAD_REQUEST, "InvalidVacancyLead");
    for (Lead lead : leads) {
      if (lead == null || blank(lead.vacancyId(), 300) || blank(lead.roleTitle(), 500)) throw refuse(HttpStatus.BAD_REQUEST, "InvalidVacancyLead");
      https(lead.applyUrl());
    }
    change(owner, applications -> {
      for (Lead lead : leads) {
        ObjectNode item = record(applications, lead.vacancyId());
        text(item, "company", lead.employer());
        text(item, "role", lead.roleTitle());
        text(item, "vacancyUrl", lead.applyUrl());
        text(item, "location", lead.location());
        text(item, "salary", lead.salary());
        ObjectNode pipeline = item.withObject("/pipeline");
        if (!pipeline.has("stage")) pipeline.put("stage", lead.fitScore() == null ? "Discovered" : "Matched");
        if (lead.fitScore() != null) pipeline.put("fitScore", lead.fitScore());
        if (lead.skillCoverage() != null) pipeline.put("skillCoverage", lead.skillCoverage());
        if (lead.evidenceDensity() != null) pipeline.put("evidenceDensity", lead.evidenceDensity());
        if (Boolean.TRUE.equals(lead.compUnverified())) pipeline.put("compUnverified", true);
      }
    });
    return leads.size();
  }

  /** What the workflow job-tailor gets about a vacancy that its owner has saved. */
  public ObjectNode vacancy(long owner, String applicationId) {
    var found = new ObjectNode[1];
    change(owner, applications -> {
      for (JsonNode item : applications) if (item.path("id").asText().equals(applicationId)) found[0] = item.deepCopy();
    });
    ObjectNode item = found[0];
    if (item == null || blank(applicationId, 300)) throw refuse(HttpStatus.NOT_FOUND, "ApplicationNotFound");
    if (!BEFORE_SENDING.contains(item.path("status").asText())) throw refuse(HttpStatus.CONFLICT, "ApplicationAlreadySent");
    String url = item.path("vacancyUrl").asText();
    if (blank(item.path("company").asText(), 300) || blank(item.path("role").asText(), 500) || url.isBlank()) {
      throw refuse(HttpStatus.BAD_REQUEST, "VacancyIncomplete");
    }
    https(url);
    String known = item.path("pipeline").path("vacancyId").asText();
    return json.createObjectNode().put("vacancy_id", known.isBlank() ? applicationId : known).put("role_title", item.path("role").asText().strip())
        .put("employer", item.path("company").asText().strip()).put("apply_url", url)
        .put("description", InboxCards.fit(item.path("vacancyText").asText(""), 40_000));
  }

  // A staged application

  /** The card for a staged application, after every file was compared with the digest it was staged with. */
  public InboxCard stage(long owner, Staged given) {
    if (given == null || given.files() == null || !given.files().keySet().equals(FILES.keySet())) throw refuse(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
    JsonNode staged = given.staged();
    JobApplicationCards.requireStaged(staged);
    JsonNode bundle = given.bundle() == null ? json.createObjectNode() : given.bundle();
    if (!sha256(canonical(bundle)).equals(staged.path("bundle_sha256").asText())) throw refuse(HttpStatus.CONFLICT, "ArtifactDrift");
    JsonNode vacancy = bundle.path("vacancy");
    String url = vacancy.path("apply_url").asText();
    if (!sha256(url.getBytes(StandardCharsets.UTF_8)).equals(staged.path("apply_url_sha256").asText())) throw refuse(HttpStatus.CONFLICT, "ArtifactDrift");
    byte[] fields = null;
    for (var file : FILES.entrySet()) {
      byte[] content = verified(owner, given.files().get(file.getKey()), staged.path(file.getValue().getFirst()).asText());
      if (file.getKey().equals("form-fields")) fields = content;
    }
    ObjectNode payload = json.createObjectNode();
    payload.set("staged", staged);
    payload.set("vacancy", json.createObjectNode().put("vacancyId", vacancy.path("vacancy_id").asText()).put("applyUrl", url)
        .put("roleTitle", vacancy.path("role_title").asText()).put("employer", InboxCards.fit(given.employer(), 300)));
    payload.set("claims", claims(bundle));
    payload.set("files", json.valueToTree(new TreeMap<>(given.files())));
    boolean open = !staged.path("unresolved_human_questions").isEmpty();
    payload.set("actions", json.valueToTree(open ? List.of("REJECTED") : List.of("APPROVED", "REJECTED")));
    // A card holds 64 KiB. The table is also in the file, so a long one is only left out here, not lost.
    JsonNode table = read(fields);
    if (payload.toString().length() + table.toString().length() < 60_000) payload.set("fields", table);
    files.put(owner, WORKSPACE, bundleFile(staged), "career.bundle-v1.json", "application/json", canonical(bundle));
    String run = staged.path("run_id").asText();
    String employer = blank(given.employer(), 300) ? URI.create(url).getHost() : given.employer().strip();
    InboxCard card = inbox.put(owner, new NewCard(JobApplicationCards.SOURCE, run, JobApplicationCards.KIND,
        InboxCards.fit(vacancy.path("role_title").asText() + " · " + employer, 300),
        open ? "Some questions need your answer. Answer them in the dossier and stage it again." : "Nothing is sent before you sign.",
        "run " + run, sha256(canonical(staged)), payload));
    change(owner, applications -> {
      ObjectNode item = record(applications, vacancy.path("vacancy_id").asText());
      text(item, "company", employer);
      text(item, "role", vacancy.path("role_title").asText());
      text(item, "vacancyUrl", url);
      if (BEFORE_SENDING.contains(item.path("status").asText())) item.put("status", "Preparing");
      item.withObject("/pipeline").put("stage", "Staged").put("runId", run);
      document(owner, item, "CV", given.files().get("cv"), "cv.pdf");
      document(owner, item, "Anschreiben", given.files().get("cover-letter"), "cover_letter.pdf");
    });
    return card;
  }

  /** A file of a card, compared with the signed digest again: files in the workspace can be replaced. */
  public byte[] file(long owner, UUID cardId, String name) {
    InboxCard card = inbox.get(owner, cardId);
    List<String> known = FILES.get(name);
    if (known == null || !card.kind().equals(JobApplicationCards.KIND)) throw refuse(HttpStatus.NOT_FOUND, "FileNotFound");
    return verified(owner, card.payload().path("files").path(name).asText(), card.payload().path("staged").path(known.getFirst()).asText());
  }

  /** One page of a document of a card as a picture. Without a frame the browser needs no permission to show documents. */
  public Page page(long owner, UUID cardId, String name, int number) {
    if (!name.equals("cv") && !name.equals("cover-letter")) throw refuse(HttpStatus.NOT_FOUND, "FileNotFound");
    try (PDDocument document = PDDocument.load(file(owner, cardId, name))) {
      int pages = document.getNumberOfPages();
      if (number < 1 || number > pages || pages > 20) throw refuse(HttpStatus.NOT_FOUND, "FileNotFound");
      var box = document.getPage(number - 1).getCropBox();
      if (box.getWidth() > 2000 || box.getHeight() > 2000) throw refuse(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
      var out = new ByteArrayOutputStream();
      ImageIO.write(new PDFRenderer(document).renderImageWithDPI(number - 1, 144), "png", out);
      return new Page(out.toByteArray(), pages);
    } catch (java.io.IOException unreadable) {
      throw refuse(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
    }
  }

  public record Page(byte[] png, int of) {}

  /** The three inputs of the workflow job-submit, for an application that was signed. */
  public JsonNode dispatch(long owner, UUID cardId) {
    InboxCard card = inbox.get(owner, cardId);
    if (!card.kind().equals(JobApplicationCards.KIND)) throw refuse(HttpStatus.NOT_FOUND, "ApplicationNotFound");
    return dispatch(owner, card, inbox.receipts(owner, cardId).stream()
        .filter(receipt -> receipt.outcome().equals("APPROVED") && receipt.artifactSha256().equals(card.artifactSha256()))
        .findFirst().orElseThrow(() -> refuse(HttpStatus.CONFLICT, "ApplicationNotSigned")).envelope());
  }

  JsonNode dispatch(long owner, InboxCard card, JsonNode signoff) {
    JsonNode staged = card.payload().path("staged");
    byte[] bundle = files.get(owner, WORKSPACE, bundleFile(staged)).map(WorkspaceFileStore.StoredFile::content).orElseThrow(() -> refuse(HttpStatus.NOT_FOUND, "FileNotFound"));
    if (!sha256(bundle).equals(staged.path("bundle_sha256").asText())) throw refuse(HttpStatus.CONFLICT, "ArtifactDrift");
    ObjectNode inputs = json.createObjectNode();
    inputs.set("bundle", read(bundle));
    inputs.set("staged", staged);
    inputs.set("signoff", signoff);
    return inputs;
  }

  private static String bundleFile(JsonNode staged) {
    return "career-bundle-" + staged.path("bundle_sha256").asText();
  }

  // After sending

  /** Moves the application to Applied and plans the follow-ups. Saying it again changes nothing. */
  public void submitted(long owner, JsonNode proof) {
    if (proof == null || !SUBMISSION_SCHEMA.equals(proof.path("schema").asText()) || proof.path("follow_ups").size() != 2) {
      throw refuse(HttpStatus.BAD_REQUEST, "InvalidSubmissionReceipt");
    }
    String run = proof.path("run_id").asText();
    InboxCard card = jdbc.queryForList("select id from inbox_cards where owner_id = ? and source = ? and external_id = ? and kind = ?", UUID.class,
        owner, JobApplicationCards.SOURCE, run, JobApplicationCards.KIND).stream().findFirst().map(id -> inbox.get(owner, id))
        .orElseThrow(() -> refuse(HttpStatus.CONFLICT, "ApplicationNotSigned"));
    boolean signed = inbox.receipts(owner, card.id()).stream().anyMatch(receipt -> receipt.outcome().equals("APPROVED")
        && receipt.id().toString().equals(proof.path("receipt_id").asText()) && receipt.artifactSha256().equals(proof.path("staged_sha256").asText()))
        || card.artifactSha256().equals(proof.path("staged_sha256").asText()) && !jdbc.queryForList("""
            select 1 from career_runs r join career_standing_permissions p on p.owner_id = r.owner_id and p.policy_id = r.policy_id
            join inbox_receipts i on i.card_id = p.card_id and i.outcome = 'APPROVED'
            where r.owner_id = ? and r.run_id = ? and r.kind = 'submit' and i.id::text || ':' || r.run_id = ?""",
            Integer.class, owner, run, proof.path("receipt_id").asText()).isEmpty();
    if (!signed) throw refuse(HttpStatus.CONFLICT, "ApplicationNotSigned");
    LocalDate sent;
    List<LocalDate> dates;
    try {
      sent = Instant.parse(proof.path("submitted_at").asText().replace("+00:00", "Z")).atZone(ZoneOffset.UTC).toLocalDate();
      dates = List.of(LocalDate.parse(proof.path("follow_ups").get(0).asText()), LocalDate.parse(proof.path("follow_ups").get(1).asText()));
    } catch (DateTimeParseException unreadable) {
      throw refuse(HttpStatus.BAD_REQUEST, "InvalidSubmissionReceipt");
    }
    JsonNode vacancy = card.payload().path("vacancy");
    change(owner, applications -> {
      ObjectNode item = record(applications, vacancy.path("vacancyId").asText());
      String event = "event-" + sha256(run.getBytes(StandardCharsets.UTF_8)).substring(0, 24);
      for (JsonNode known : item.withArray("/events")) if (known.path("id").asText().equals(event)) return;
      if (BEFORE_SENDING.contains(item.path("status").asText())) item.put("status", "Applied");
      item.put("appliedOn", sent.toString()).put("nextAction", "Follow up").put("nextActionOn", dates.getFirst().toString());
      item.withArray("/events").addObject().put("id", event).put("date", sent.toString()).put("kind", "Applied")
          .put("note", "Sent with receipt " + proof.path("receipt_id").asText());
      item.withObject("/pipeline").put("stage", "Submitted").put("runId", run);
    });
    for (int n = 0; n < dates.size(); n++) {
      String id = "IBX-CAREER-" + sha256((owner + "|" + run + "|" + n).getBytes(StandardCharsets.UTF_8)).substring(0, 20);
      if (jdbc.queryForObject("select count(*) from inbox_boundary_items where item_id = ? and owner_id = ?", Long.class, id, owner) > 0) continue;
      hub.createItem(owner, new CreateItemRequest(id, "internal_eng", "TLP:AMBER", "waiting_clock", "comms.personal_crm_rolodex", null,
          "Follow up: " + card.title(), "No answer to the application of " + sent + " yet?", null, 0, null, null, null, null, null,
          Map.of("run_id", run), dates.get(n).atStartOfDay(ZoneOffset.UTC).toInstant(), null));
    }
  }

  // Accounts

  /** The address and the password for one employer. The same employer always gets the same; the password is not in the answer. */
  public Account account(long owner, String employerDomain) {
    String domain = domain(employerDomain);
    var known = jdbc.queryForList("select alias from career_accounts where owner_id = ? and employer_domain = ?", String.class, owner, domain);
    if (!known.isEmpty()) return new Account(domain, known.getFirst(), false);
    var at = MAILBOX.matcher(mailbox);
    if (!at.matches()) throw refuse(HttpStatus.SERVICE_UNAVAILABLE, "CareerMailboxNotConfigured");
    String alias = at.group(1) + "+" + sha256((owner + "|" + domain).getBytes(StandardCharsets.UTF_8)).substring(0, 12) + "@" + at.group(2);
    boolean created = jdbc.update("insert into career_accounts (owner_id, employer_domain, alias, password) values (?, ?, ?, ?) on conflict do nothing",
        owner, domain, alias, secrets.seal(owner, "career:" + domain, password())) == 1;
    return new Account(domain, alias, created);
  }

  /** For the owner in front of the form. */
  public Optional<String> password(long owner, String employerDomain) {
    String domain = employerDomain.strip().toLowerCase(Locale.ROOT);
    return jdbc.query("select password from career_accounts where owner_id = ? and employer_domain = ?", (row, n) -> row.getBytes(1), owner, domain)
        .stream().findFirst().flatMap(sealed -> secrets.open(owner, "career:" + domain, sealed));
  }

  private static String password() {
    var random = new SecureRandom();
    while (true) {
      var made = new StringBuilder();
      for (int n = 0; n < 24; n++) made.append(PASSWORD_LETTERS.charAt(random.nextInt(PASSWORD_LETTERS.length())));
      String found = made.toString();
      // What most sites ask for.
      if (found.matches(".*[A-Z].*") && found.matches(".*[a-z].*") && found.matches(".*[0-9].*") && found.matches(".*[^A-Za-z0-9].*")) return found;
    }
  }

  private static String domain(String given) {
    String domain = given == null ? "" : given.strip().toLowerCase(Locale.ROOT);
    if (domain.length() > 253 || !HOST.matcher(domain).matches()) throw refuse(HttpStatus.BAD_REQUEST, "InvalidEmployerDomain");
    return domain;
  }

  // The board

  /** Reads the record, changes it and writes it, again if somebody else was faster. */
  private void change(long owner, Consumer<ArrayNode> edit) {
    PluginStateStore store = state.forServer((workspace, namespace, write) -> {
      if (!WORKSPACE.equals(workspace) || !NAMESPACE.equals(namespace)) throw new IllegalStateException("Only the job applications");
      return new PluginStateStore.Access(owner, NAMESPACE);
    });
    for (int tries = 1; ; tries++) {
      PluginStateStore.StateRecord found = null;
      try {
        found = store.get(WORKSPACE, NAMESPACE, KEY);
      } catch (org.springframework.web.server.ResponseStatusException missing) {
        if (missing.getStatusCode().value() != 404) throw missing;
      }
      boolean there = found != null && !found.deleted() && found.value() != null && found.value().isObject();
      ObjectNode data = there ? found.value().deepCopy() : json.createObjectNode().put("version", 1);
      edit.accept(data.withArray("/applications"));
      if (there && data.equals(found.value())) return;
      try {
        store.put(WORKSPACE, NAMESPACE, KEY, found == null ? 0 : found.version(), SCHEMA, 1, data.toString());
        return;
      } catch (PluginStateStore.VersionConflict faster) {
        if (tries == 4) throw faster;
      }
    }
  }

  private ObjectNode record(ArrayNode applications, String vacancyId) {
    for (JsonNode item : applications) if (item.path("pipeline").path("vacancyId").asText().equals(vacancyId)) return (ObjectNode) item;
    // One that a person has saved is named by its own id.
    for (JsonNode item : applications) {
      if (item.path("id").asText().equals(vacancyId)) {
        ((ObjectNode) item).withObject("/pipeline").put("vacancyId", vacancyId);
        return (ObjectNode) item;
      }
    }
    ObjectNode item = json.createObjectNode().put("id", "app-" + sha256(vacancyId.getBytes(StandardCharsets.UTF_8)).substring(0, 24))
        .put("company", "").put("role", "").put("status", "Saved").put("source", "Company site").put("createdAt", LocalDate.now(ZoneOffset.UTC).toString());
    item.putArray("documents");
    item.putArray("events");
    item.putObject("pipeline").put("vacancyId", vacancyId);
    applications.insert(0, item);
    return item;
  }

  /** Fills a gap. What a person wrote stays. */
  private static void text(ObjectNode item, String key, String value) {
    if (value != null && !value.isBlank() && item.path(key).asText("").isBlank()) item.put(key, InboxCards.fit(value, 2000));
  }

  private void document(long owner, ObjectNode item, String kind, String fileId, String name) {
    ArrayNode documents = item.withArray("/documents");
    String id = "doc-" + sha256(fileId.getBytes(StandardCharsets.UTF_8)).substring(0, 24);
    for (JsonNode known : documents) if (known.path("id").asText().equals(id)) return;
    documents.addObject().put("id", id).put("kind", kind).put("fileId", fileId).put("name", name).put("contentType", "application/pdf")
        .put("size", files.get(owner, WORKSPACE, fileId).map(file -> file.meta().size()).orElse(0L)).put("uploadedAt", LocalDate.now(ZoneOffset.UTC).toString());
  }

  // Digests

  private byte[] verified(long owner, String fileId, String artifact) {
    byte[] content = fileId == null || fileId.isBlank() ? null : files.get(owner, WORKSPACE, fileId).map(WorkspaceFileStore.StoredFile::content).orElse(null);
    if (content == null) throw refuse(HttpStatus.NOT_FOUND, "FileNotFound");
    if (!("artifact://sha256:" + sha256(content)).equals(artifact)) throw refuse(HttpStatus.CONFLICT, "ArtifactDrift");
    return content;
  }

  /** Each statement of the documents with the places in the dossier that it rests on. */
  private ArrayNode claims(JsonNode bundle) {
    ArrayNode claims = json.createArrayNode();
    for (JsonNode section : bundle.path("tailored_cv_sections")) {
      for (JsonNode bullet : section.path("bullets")) claim(claims, "cv", section.path("entry_note_id").asText(""), bullet);
    }
    for (JsonNode paragraph : bundle.path("cover_letter").path("paragraphs")) claim(claims, "cover-letter", "", paragraph);
    return claims.toString().length() < 40_000 ? claims : json.createArrayNode();
  }

  private static void claim(ArrayNode claims, String where, String note, JsonNode claim) {
    ObjectNode row = claims.addObject().put("where", where).put("id", claim.path("claim_id").asText()).put("text", claim.path("text").asText()).put("noteId", note);
    row.set("evidence", claim.path("evidence_spans"));
  }

  /** The canonical JSON of Praxis: sorted keys, no spaces, UTF-8, numbers as Python writes them. */
  static byte[] canonical(JsonNode value) {
    var out = new StringBuilder();
    write(value, out);
    return out.toString().getBytes(StandardCharsets.UTF_8);
  }

  private static void write(JsonNode value, StringBuilder out) {
    if (value.isObject()) {
      var fields = new TreeMap<String, JsonNode>();
      value.fields().forEachRemaining(field -> fields.put(field.getKey(), field.getValue()));
      String next = "{";
      for (var field : fields.entrySet()) {
        out.append(next);
        quote(field.getKey(), out);
        out.append(':');
        write(field.getValue(), out);
        next = ",";
      }
      out.append(fields.isEmpty() ? "{}" : "}");
    } else if (value.isArray()) {
      String next = "[";
      for (JsonNode item : value) {
        out.append(next);
        write(item, out);
        next = ",";
      }
      out.append(value.isEmpty() ? "[]" : "]");
    } else if (value.isTextual()) {
      quote(value.textValue(), out);
    } else if (value.isFloatingPointNumber()) {
      out.append(number(value.doubleValue()));
    } else {
      out.append(value);
    }
  }

  private static String number(double value) {
    if (value == 0) return 1 / value < 0 ? "-0.0" : "0.0";
    var exact = new java.math.BigDecimal(Double.toString(value)).stripTrailingZeros();
    int exponent = exact.precision() - exact.scale() - 1;
    if (exponent >= -4 && exponent < 16) return exact.scale() <= 0 ? exact.toPlainString() + ".0" : exact.toPlainString();
    String digits = exact.unscaledValue().abs().toString();
    return (value < 0 ? "-" : "") + digits.charAt(0) + (digits.length() > 1 ? "." + digits.substring(1) : "")
        + "e" + (exponent < 0 ? "-" : "+") + String.format(Locale.ROOT, "%02d", Math.abs(exponent));
  }

  private static void quote(String text, StringBuilder out) {
    out.append('"');
    for (int n = 0; n < text.length(); n++) {
      char letter = text.charAt(n);
      switch (letter) {
        case '"' -> out.append("\\\"");
        case '\\' -> out.append("\\\\");
        case '\n' -> out.append("\\n");
        case '\r' -> out.append("\\r");
        case '\t' -> out.append("\\t");
        case '\b' -> out.append("\\b");
        case '\f' -> out.append("\\f");
        default -> {
          if (letter < 0x20) out.append(String.format(Locale.ROOT, "\\u%04x", (int) letter));
          else out.append(letter);
        }
      }
    }
    out.append('"');
  }

  static String sha256(byte[] content) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  private JsonNode read(byte[] content) {
    try {
      return json.readTree(content);
    } catch (java.io.IOException unreadable) {
      throw refuse(HttpStatus.BAD_REQUEST, "InvalidStagedApplication");
    }
  }

  private static void https(String url) {
    try {
      URI address = URI.create(url == null ? "" : url);
      if ("https".equals(address.getScheme()) && address.getHost() != null && address.getUserInfo() == null && url.length() <= 2000) return;
    } catch (IllegalArgumentException unreadable) {
      // refused below
    }
    throw refuse(HttpStatus.BAD_REQUEST, "InvalidVacancyLead");
  }

  private static boolean blank(String value, int most) {
    return value == null || value.isBlank() || value.length() > most;
  }

  static InboxException refuse(HttpStatus status, String code) {
    return new InboxException(status, code);
  }
}
