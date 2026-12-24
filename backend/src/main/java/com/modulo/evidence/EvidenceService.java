package com.modulo.evidence;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.inbox.InboxFeeds;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.integrations.noesis.NoesisInbox;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.util.*;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Claims in notes with the evidence Noesis has for them. A check stores the whole bundle and leaves a
 * claim monitor in Noesis. When that monitor reports other evidence than the bundle has, the notes
 * with the claim are out of date until somebody checks it again.
 */
@Service
public class EvidenceService {
  /** {@code change} is null while the evidence is as it was. */
  public record Card(String bundleSha256, String claim, String area, String verdict, String reason, int effectiveOrigins,
      int minIndependentOrigins, String recordedAt, String validAt, int contradictions, List<String> missing,
      List<EvidenceBundle.Citation> citations, Change change) {}

  /** What the monitor found instead. {@code problem} is set while Noesis cannot check the claim. */
  public record Change(String at, String recordedAt, String verdict, Integer effectiveOrigins, List<String> gone, int added, String problem) {}

  public record Affected(long noteId, String title, String claim, String area, Change change) {}
  /** A claim that Noesis neither supports nor refutes, and the notes that have it. */
  public record Unanswered(String claim, String area, String reason, List<String> missing, String recordedAt, Change change, List<NoteRef> notes) {}
  public record NoteRef(long noteId, String title) {}
  public record DocumentDiff(String sourceKey, String title, String change, Integer fromRevision, Integer toRevision, List<String> diff) {}
  public record Vintages(String fromRecordedAt, String toRecordedAt, String fromVerdict, String toVerdict, int fromOrigins,
      Integer toOrigins, int added, List<DocumentDiff> documents) {}

  private record Stored(String claim, String area, String sha256, String monitorId, String verdict, List<String> publications) {}

  private static final Logger log = LoggerFactory.getLogger(EvidenceService.class);
  private static final String FEED = "noesis-alerts";
  private static final int MOST_CHARS = 8_000_000, PAGE = 200, MOST_PAGES = 50, MOST_DOCUMENTS = 20;
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final TransactionTemplate transaction;
  private final NoesisInbox noesis;
  private final InboxFeeds feeds;

  public EvidenceService(JdbcTemplate jdbc, ObjectMapper json, PlatformTransactionManager manager, NoesisInbox noesis, InboxFeeds feeds) {
    this.jdbc = jdbc;
    this.json = json;
    this.transaction = new TransactionTemplate(manager);
    this.noesis = noesis;
    this.feeds = feeds;
  }

  /** Whether this account may ask Noesis, which Modulo does with its own credentials. */
  public boolean mayCheck(long owner) {
    return noesis.polled() && feeds.reviewer().filter(reviewer -> reviewer == owner).isPresent();
  }

  public Optional<Card> find(long owner, String claim, String area) {
    return jdbc.query("select * from evidence_bundles where owner_id = ? and md5(claim) = md5(?) and claim = ? and area = ? order by id desc limit 1",
        (row, n) -> card(owner, row), owner, claim, claim, area).stream().findFirst();
  }

  /** Asks Noesis about the claim, now. The bundle becomes what the notes with this claim show. */
  public Card check(long owner, String claim, String area) {
    requireAccess(owner);
    if (claim.isBlank() || claim.length() > 2000 || area.length() > 100) throw refused(HttpStatus.BAD_REQUEST, "InvalidClaim");
    var question = new HashMap<String, Object>(Map.of("claim", claim));
    if (!area.isEmpty()) question.put("area", area);
    for (int attempt = 0; attempt < 2; attempt++) {
      JsonNode bundle = ask("export_evidence_bundle", question);
      String text = bundle.toString();
      if (text.length() > MOST_CHARS) throw refused(HttpStatus.BAD_GATEWAY, "EvidenceTooLarge");
      try {
        EvidenceBundle.verify(bundle);
      } catch (IllegalArgumentException wrong) {
        log.warn("Evidence bundle refused: {}", wrong.getMessage());
        throw refused(HttpStatus.BAD_GATEWAY, "EvidenceInvalid");
      }
      var monitor = new HashMap<String, Object>(Map.of("action", "create", "kind", "claim", "spec", Map.of("claim", claim)));
      if (!area.isEmpty()) monitor.put("area", area);
      JsonNode made = ask("manage_monitor", monitor);
      List<String> publications = EvidenceBundle.publications(bundle);
      String verdict = bundle.path("answer").path("verdict").asText();
      // The monitor looks for itself when it is made. If it saw something else, the evidence changed in between.
      if (!same(made.path("state"), verdict, publications)) continue;
      jdbc.update("insert into evidence_bundles (owner_id, claim, area, bundle_sha256, bundle, monitor_id, verdict, publications) "
          + "values (?, ?, ?, ?, ?, ?, ?, ?::jsonb) on conflict (owner_id, bundle_sha256) do nothing", owner, claim, area,
          bundle.path("bundle_sha256").asText(), text, made.path("id").asText(), verdict, json.valueToTree(publications).toString());
      return find(owner, claim, area).orElseThrow();
    }
    throw refused(HttpStatus.CONFLICT, "EvidenceMoved");
  }

  public String bundle(long owner, String sha256) {
    return jdbc.queryForList("select bundle from evidence_bundles where owner_id = ? and bundle_sha256 = ?", String.class, owner, sha256)
        .stream().findFirst().orElseThrow(() -> refused(HttpStatus.NOT_FOUND, "EvidenceNotFound"));
  }

  /** A passage of a document that some stored bundle has, for an address such as {@code noesis://span/pub1#25-52}. */
  public EvidenceBundle.Citation span(long owner, String pubId, int start, int end) {
    String quoted = json.valueToTree(pubId).toString();
    return jdbc.queryForList("select bundle from evidence_bundles where owner_id = ? and position(? in bundle) > 0 order by id desc limit 20",
        String.class, owner, quoted).stream().map(this::read).map(bundle -> EvidenceBundle.span(bundle, pubId, start, end))
        .filter(Objects::nonNull).findFirst().orElseThrow(() -> refused(HttpStatus.NOT_FOUND, "SpanNotFound"));
  }

  /** Notes with a claim whose newest bundle is no longer what Noesis finds. */
  public List<Affected> affected(long owner) {
    var changed = new HashMap<EvidenceFence, Change>();
    jdbc.query("select distinct on (claim, area) * from evidence_bundles where owner_id = ? order by claim, area, id desc", row -> {
      Change change = change(owner, stored(row));
      if (change != null) changed.put(new EvidenceFence(row.getString("claim"), row.getString("area")), change);
    }, owner);
    if (changed.isEmpty()) return List.of();
    var found = new ArrayList<Affected>();
    eachClaim(owner, (fence, note) -> {
      if (changed.containsKey(fence)) found.add(new Affected(note.noteId(), note.title(), fence.claim(), fence.area(), changed.get(fence)));
    });
    return found;
  }

  /** The claims whose newest answer is ABSTAIN: what is missing in Noesis before somebody can rely on them. */
  public List<Unanswered> unanswered(long owner) {
    var open = new LinkedHashMap<EvidenceFence, Unanswered>();
    jdbc.query("select * from (select distinct on (claim, area) * from evidence_bundles where owner_id = ? order by claim, area, id desc) newest "
        + "where verdict = 'ABSTAIN' order by id desc", row -> {
      Card card = card(owner, row);
      open.put(new EvidenceFence(card.claim(), card.area()),
          new Unanswered(card.claim(), card.area(), card.reason(), card.missing(), card.recordedAt(), card.change(), new ArrayList<>()));
    }, owner);
    if (!open.isEmpty()) eachClaim(owner, (fence, note) -> {
      if (open.containsKey(fence)) open.get(fence).notes().add(note);
    });
    return List.copyOf(open.values());
  }

  /** Every claim of every note, once per note. */
  private void eachClaim(long owner, java.util.function.BiConsumer<EvidenceFence, NoteRef> use) {
    jdbc.query("select note_id, title, coalesce(markdown_content, content) as body from application.notes where user_id = ? "
        + "and position(? in coalesce(markdown_content, content)) > 0 order by updated_at desc nulls last, note_id", row -> {
      var note = new NoteRef(row.getLong("note_id"), row.getString("title"));
      new LinkedHashSet<>(EvidenceFence.in(row.getString("body"))).forEach(fence -> use.accept(fence, note));
    }, owner, "```" + EvidenceFence.LANGUAGE);
  }

  /** What the cited documents said when the bundle was made, and what they said when the monitor reported. */
  public Vintages compare(long owner, String sha256) {
    JsonNode bundle = read(bundle(owner, sha256));
    Stored stored = jdbc.queryForObject("select * from evidence_bundles where owner_id = ? and bundle_sha256 = ?", (row, n) -> stored(row), owner, sha256);
    Change change = change(owner, stored);
    if (change == null || change.recordedAt() == null) throw refused(HttpStatus.NOT_FOUND, "EvidenceUnchanged");
    requireAccess(owner);
    JsonNode answer = bundle.path("answer");
    String from = answer.path("as_of").path("recorded_at").asText();
    var titles = new LinkedHashMap<String, String>();
    answer.path("citations").forEach(one -> {
      if (change.gone().contains(one.path("pub_id").asText())) titles.put(one.path("source_key").asText(), one.path("title").asText(null));
    });
    var documents = new ArrayList<DocumentDiff>();
    titles.entrySet().stream().limit(MOST_DOCUMENTS).forEach(source -> {
      JsonNode found = ask("diff_vintage", Map.of("source_key", source.getKey(), "from_recorded_at", from, "to_recorded_at", change.recordedAt()));
      var lines = new ArrayList<String>();
      found.path("diff").forEach(line -> lines.add(line.asText()));
      documents.add(new DocumentDiff(source.getKey(), source.getValue(), found.path("change").asText(),
          revision(found.path("from")), revision(found.path("to")), lines));
    });
    return new Vintages(from, change.recordedAt(), stored.verdict(), change.verdict(), answer.path("effective_origins").asInt(),
        change.effectiveOrigins(), change.added(), documents);
  }

  @Scheduled(fixedDelayString = "${modulo.inbox.poll-delay-ms:15000}")
  public void poll() {
    if (!noesis.polled()) return;
    feeds.reviewer().ifPresent(owner -> {
      try {
        read(owner);
      } catch (RuntimeException unavailable) {
        log.warn("Alerts of Noesis not read: {}", unavailable.toString());
      }
    });
  }

  void read(long owner) {
    jdbc.update("insert into inbox_feeds (owner_id, source) values (?, ?) on conflict do nothing", owner, FEED);
    for (int page = 0; page < MOST_PAGES; page++) {
      long cursor = jdbc.queryForObject("select cursor from inbox_feeds where owner_id = ? and source = ?", Long.class, owner, FEED);
      JsonNode found = noesis.client().call("list_monitor_alerts", Map.of("after", cursor, "limit", PAGE));
      transaction.executeWithoutResult(status -> {
        if (jdbc.update("update inbox_feeds set cursor = ?, last_error = null, updated_at = clock_timestamp() "
            + "where owner_id = ? and source = ? and cursor = ?", found.path("cursor").asLong(cursor), owner, FEED, cursor) == 0) return;
        found.path("alerts").forEach(alert -> keep(owner, alert));
      });
      if (found.path("alerts").size() < PAGE) return;
    }
  }

  /** Kept for every claim monitor, because an alert can arrive before the bundle it belongs to is stored. */
  private void keep(long owner, JsonNode alert) {
    String kind = alert.path("kind").asText();
    boolean found = Set.of("verdict_changed", "evidence_changed").contains(kind);
    if (!found && !Set.of("unavailable", "available").contains(kind)) return;
    jdbc.update("insert into evidence_alerts (owner_id, monitor_id, sequence, alerted_at, detail, problem) values (?, ?, ?, ?, ?::jsonb, ?) "
        + "on conflict (owner_id, monitor_id) do update set sequence = excluded.sequence, alerted_at = excluded.alerted_at, "
        + "detail = coalesce(excluded.detail, evidence_alerts.detail), problem = excluded.problem", owner, alert.path("watch_id").asText(),
        alert.path("sequence").asLong(), alert.path("at").asText(), found ? alert.path("detail").toString() : null,
        kind.equals("unavailable") ? alert.path("detail").path("code").asText("unavailable") : null);
  }

  private Card card(long owner, ResultSet row) throws SQLException {
    JsonNode bundle = read(row.getString("bundle")), answer = bundle.path("answer");
    var missing = new ArrayList<String>();
    answer.path("ledger").path("missing").forEach(one -> missing.add(one.asText()));
    return new Card(row.getString("bundle_sha256"), row.getString("claim"), row.getString("area"), answer.path("verdict").asText(),
        answer.path("reason").asText(), answer.path("effective_origins").asInt(), answer.path("min_independent_origins").asInt(),
        answer.path("as_of").path("recorded_at").asText(), answer.path("as_of").path("valid_at").asText(),
        answer.path("ledger").path("contradictions").size(), missing, EvidenceBundle.verify(bundle), change(owner, stored(row)));
  }

  private Change change(long owner, Stored stored) {
    return jdbc.query("select alerted_at, detail, problem from evidence_alerts where owner_id = ? and monitor_id = ?", row -> {
      if (!row.next()) return null;
      String at = row.getString("alerted_at"), problem = row.getString("problem");
      JsonNode detail = row.getString("detail") == null ? json.createObjectNode() : read(row.getString("detail")), to = detail.path("to");
      if (to.isMissingNode() || same(to, stored.verdict(), stored.publications())) {
        return problem == null ? null : new Change(at, null, null, null, List.of(), 0, problem);
      }
      List<String> now = texts(to.path("evidence"));
      return new Change(at, detail.path("as_of").path("recorded_at").asText(), to.path("verdict").asText(), to.path("effective_origins").asInt(),
          stored.publications().stream().filter(id -> !now.contains(id)).toList(),
          (int) now.stream().filter(id -> !stored.publications().contains(id)).count(), problem);
    }, owner, stored.monitorId());
  }

  private boolean same(JsonNode found, String verdict, List<String> publications) {
    return found.path("verdict").asText().equals(verdict) && Set.copyOf(texts(found.path("evidence"))).equals(Set.copyOf(publications));
  }

  private Stored stored(ResultSet row) throws SQLException {
    return new Stored(row.getString("claim"), row.getString("area"), row.getString("bundle_sha256"), row.getString("monitor_id"),
        row.getString("verdict"), texts(read(row.getString("publications"))));
  }

  private void requireAccess(long owner) {
    if (!mayCheck(owner)) throw refused(HttpStatus.FORBIDDEN, "EvidenceNotAvailable");
  }

  private JsonNode ask(String tool, Map<String, ?> arguments) {
    try {
      return noesis.client().call(tool, arguments);
    } catch (McpClient.ToolRefused no) {
      log.warn("Noesis refused {}: {}", tool, no.getMessage());
      throw refused(HttpStatus.BAD_GATEWAY, "EvidenceRefused");
    } catch (RuntimeException unavailable) {
      log.warn("Noesis did not answer {}: {}", tool, unavailable.toString());
      throw refused(HttpStatus.SERVICE_UNAVAILABLE, "EvidenceUnavailable");
    }
  }

  private static Integer revision(JsonNode publication) {
    return publication.path("revision").isInt() ? publication.path("revision").asInt() : null;
  }

  private static List<String> texts(JsonNode array) {
    var texts = new ArrayList<String>();
    array.forEach(one -> texts.add(one.asText()));
    return texts;
  }

  private JsonNode read(String text) {
    try {
      return json.readTree(text);
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }

  private static EvidenceException refused(HttpStatus status, String code) {
    return new EvidenceException(status, code);
  }
}
