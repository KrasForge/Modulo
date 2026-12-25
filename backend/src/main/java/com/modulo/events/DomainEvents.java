package com.modulo.events;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.approval.ApprovalSigningService;
import java.time.Instant;
import java.time.ZoneOffset;
import java.time.format.DateTimeParseException;
import java.time.temporal.IsoFields;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/**
 * Writes down what happened, signed and for its owner, in the transaction of the record it is about.
 * Praxis starts workflows from it. An event carries identities and counts; the text of a note, the
 * amount of a booking and the reason of a decision stay here.
 */
@Component
public class DomainEvents {
  public static final String CAPTURE_CREATED = "modulo.capture.created";
  public static final String LEDGER_IMPORTED = "modulo.ledger.imported";
  public static final String LEDGER_RECONCILE_REQUESTED = "modulo.ledger.reconcile.requested";
  public static final String REVIEW_WEEK_REQUESTED = "modulo.review.week.requested";
  public static final String NOTE_SAVED = "modulo.note.saved";
  public static final String LINK_CREATED = "modulo.link.created";
  public static final String GATE_RESOLVED = "modulo.gate.resolved";
  private static final int MAX_EVENT_ID_LENGTH = 200;
  private static final Pattern SAFE_KEY_SEGMENT = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,159}");
  private static final Pattern ISO_WEEK = Pattern.compile("\\d{4}-W(?:0[1-9]|[1-4]\\d|5[0-3])");
  private static final Logger log = LoggerFactory.getLogger(DomainEvents.class);
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final ApprovalSigningService signing;
  private final boolean connected;
  private final ThreadLocal<Boolean> quiet = ThreadLocal.withInitial(() -> false);

  public DomainEvents(JdbcTemplate jdbc, ObjectMapper json, ApprovalSigningService signing,
      @Value("${modulo.praxis.enabled:false}") boolean connected) {
    this.jdbc = jdbc;
    this.json = json;
    this.signing = signing;
    this.connected = connected;
    if (connected && !signing.configured()) log.warn("No signing key for decisions, so nothing that happens here can start a workflow in Praxis");
  }

  /** Without Praxis nobody would ever take an event, and without a key nobody would believe it. */
  public boolean active() {
    return connected && signing.configured();
  }

  /** {@code id} names what happened, so that writing it down again changes nothing. {@code cause}: the run it came from, or null. */
  public void emit(long owner, String type, String id, Instant at, String cause, ObjectNode data) {
    if (!active()) return;
    if (!TransactionSynchronizationManager.isActualTransactionActive()) throw new IllegalStateException("an event belongs to the transaction of its record");
    if (id == null || id.isBlank() || id.length() > MAX_EVENT_ID_LENGTH) throw new IllegalArgumentException("invalid_event_id");
    ObjectNode event = json.createObjectNode().put("format", "praxis.event.v1").put("event_id", id).put("type", type)
        .put("owner", "user-" + owner).put("occurred_at", at.toString()).put("cause", cause);
    event.set("data", data);
    jdbc.update("insert into domain_events (owner_id, event_id, type, envelope) values (?, ?, ?, ?::jsonb) on conflict (owner_id, event_id) do nothing",
        owner, id, type, json.valueToTree(signing.signText(event.toString())).toString());
  }

  /** Canonical deterministic {@code event_id} for {@link #CAPTURE_CREATED} triggers. */
  public static String captureEventId(String source, String captureId) {
    return requireEventId("capture:" + requireSegment(source, "source") + ":" + requireSegment(captureId, "captureId"));
  }

  /** Canonical deterministic {@code event_id} for {@link #LEDGER_RECONCILE_REQUESTED} triggers. */
  public static String ledgerReconcileEventId(String scope, String requestKey) {
    String normalizedScope = (scope == null || scope.isBlank()) ? "all" : requireSegment(scope, "scope").toLowerCase(Locale.ROOT);
    String normalizedKey = requireSegment(requestKey, "requestKey");
    return requireEventId("ledger.reconcile:" + normalizedScope + ":" + normalizedKey);
  }

  /** Canonical deterministic {@code event_id} for {@link #REVIEW_WEEK_REQUESTED} triggers. */
  public static String reviewWeekEventId(String isoWeek) {
    String normalizedWeek = isoWeek == null ? "" : isoWeek.strip();
    if (!ISO_WEEK.matcher(normalizedWeek).matches()) throw new IllegalArgumentException("invalid_iso_week");
    return requireEventId("review.week:" + normalizedWeek);
  }

  /** ISO week label ({@code YYYY-Www} in UTC) for deterministic weekly review deduplication. */
  public static String isoWeekOf(Instant at) {
    var date = (at == null ? Instant.now() : at).atOffset(ZoneOffset.UTC).toLocalDate();
    return String.format(Locale.ROOT, "%04d-W%02d", date.get(IsoFields.WEEK_BASED_YEAR), date.get(IsoFields.WEEK_OF_WEEK_BASED_YEAR));
  }

  /**
   * Emits a transactional {@link #CAPTURE_CREATED} outbox event with deterministic {@code event_id}
   * matching Praxis {@code [[triggers]]} {@code idempotency_field = "event_id"}.
   */
  public String captureCreated(long owner, String source, String captureId, String kind, Long noteId, Instant occurredAt) {
    String normalizedSource = requireSegment(source, "source");
    String normalizedCaptureId = requireSegment(captureId, "captureId");
    String eventId = captureEventId(normalizedSource, normalizedCaptureId);
    ObjectNode data = json.createObjectNode()
        .put("source", normalizedSource)
        .put("capture_id", normalizedCaptureId)
        .put("kind", kind == null ? "" : kind.strip());
    if (noteId != null) data.put("note_id", noteId);
    emit(owner, CAPTURE_CREATED, eventId, occurredAt == null ? Instant.now() : occurredAt, null, data);
    return eventId;
  }

  /**
   * Emits a transactional {@link #LEDGER_RECONCILE_REQUESTED} outbox event for owner-isolated Metron
   * ledger reconciliation. Never includes transaction amounts or IBANs.
   */
  public String ledgerReconcileRequested(long owner, String scope, String batchId, Instant occurredAt) {
    Instant at = occurredAt == null ? Instant.now() : occurredAt;
    String normalizedScope = (scope == null || scope.isBlank()) ? "all" : requireSegment(scope, "scope").toLowerCase(Locale.ROOT);
    String requestKey = (batchId == null || batchId.isBlank())
        ? at.atOffset(ZoneOffset.UTC).toLocalDate().toString()
        : requireSegment(batchId, "batchId");
    String eventId = ledgerReconcileEventId(normalizedScope, requestKey);
    ObjectNode data = json.createObjectNode()
        .put("scope", normalizedScope)
        .put("window", requestKey)
        .put("owner_private", true);
    if (batchId != null && !batchId.isBlank()) data.put("batch_id", requestKey);
    emit(owner, LEDGER_RECONCILE_REQUESTED, eventId, at, null, data);
    return eventId;
  }

  /**
   * Emits a transactional {@link #REVIEW_WEEK_REQUESTED} outbox event for the weekly planning brief,
   * deduplicated per ISO week via {@code event_id}.
   */
  public String reviewWeekRequested(long owner, String isoWeek, Instant occurredAt) {
    Instant at = occurredAt == null ? Instant.now() : occurredAt;
    String week = (isoWeek == null || isoWeek.isBlank()) ? isoWeekOf(at) : isoWeek.strip();
    String eventId = reviewWeekEventId(week);
    ObjectNode data = json.createObjectNode()
        .put("week", week)
        .put("respect_off_hours", true);
    emit(owner, REVIEW_WEEK_REQUESTED, eventId, at, null, data);
    return eventId;
  }

  /** What a workflow changes here starts no other workflow; a note it writes would start it again and again. */
  public void quietly(Runnable action) {
    boolean before = quiet.get();
    quiet.set(true);
    try {
      action.run();
    } finally {
      quiet.set(before);
    }
  }

  /** Notes are saved all the time, so this is written down only for somebody who has triggers. */
  public void noteSaved(long owner, long note, long version, boolean created) {
    if (watched(owner)) emit(owner, NOTE_SAVED, "note:" + note + ":" + version, Instant.now(), null,
        json.createObjectNode().put("note_id", note).put("created", created));
  }

  public void linkCreated(long owner, String link, long source, long target) {
    if (watched(owner)) emit(owner, LINK_CREATED, "link:" + link, Instant.now(), null,
        json.createObjectNode().put("link_id", link).put("source_id", source).put("target_id", target));
  }

  private boolean watched(long owner) {
    return active() && !quiet.get() && !jdbc.queryForList("select 1 from praxis_trigger_owners where owner_id = ?", Integer.class, owner).isEmpty();
  }

  /**
   * What a write of plugin state means. {@code before} is null for a new record. The records are those of
   * {@code workspaceTools/InboxView.tsx}, {@code useParaStore.ts} and {@code useFinance.ts}.
   */
  public void stateWritten(long owner, String namespace, String key, JsonNode before, JsonNode after) {
    if (!active()) return;
    switch (namespace + "/" + key) {
      case "universal-inbox/records" -> captures(owner, "note", "items", "noteId", before == null ? null : before.path("data"), after.path("data"));
      case "workspace-para/data" -> captures(owner, "para", "inbox", "id", before, after);
      case "workspace-finance/data" -> imports(owner, before, after);
      default -> { }
    }
  }

  private void captures(long owner, String source, String list, String key, JsonNode before, JsonNode after) {
    for (JsonNode item : added(list, key, before, after)) {
      if (item.path("filed").asBoolean()) continue;
      String captureId = item.path(key).asText();
      String note = source.equals("note") ? captureId : item.path("sourceId").asText().replaceFirst("^note:", "");
      Long noteId = note.matches("[0-9]{1,18}") ? Long.parseLong(note) : null;
      captureCreated(owner, source, captureId, item.path("kind").asText(), noteId, instant(item.path("capturedAt")));
    }
  }

  /** The account book of somebody who encrypts it on the device is unreadable here, so its imports stay unknown. */
  private void imports(long owner, JsonNode before, JsonNode after) {
    for (JsonNode batch : added("imports", "id", before, after)) {
      emit(owner, LEDGER_IMPORTED, "ledger:" + batch.path("id").asText(), instant(batch.path("importedAt")), null, json.createObjectNode()
          .put("batch_id", batch.path("id").asText()).put("account_id", batch.path("accountId").asText())
          .put("format", batch.path("format").asText()).put("added", batch.path("added").asLong()).put("skipped", batch.path("skipped").asLong()));
    }
  }

  private Iterable<JsonNode> added(String list, String key, JsonNode before, JsonNode after) {
    Set<String> known = new HashSet<>();
    if (before != null) before.path(list).forEach(item -> known.add(item.path(key).asText()));
    var found = json.createArrayNode();
    for (JsonNode item : after.path(list)) {
      String id = item.path(key).asText();
      if (!id.isEmpty() && id.length() <= 160 && known.add(id)) found.add(item);
    }
    // A first record with a history was moved here from somewhere else; nothing of it happened just now.
    return before == null && found.size() > 1 ? json.createArrayNode() : found;
  }

  private static String requireSegment(String value, String field) {
    String trimmed = value == null ? "" : value.strip();
    if (!SAFE_KEY_SEGMENT.matcher(trimmed).matches()) throw new IllegalArgumentException("invalid_" + field);
    return trimmed;
  }

  private static String requireEventId(String id) {
    if (id.length() > MAX_EVENT_ID_LENGTH) throw new IllegalArgumentException("invalid_event_id");
    return id;
  }

  private static Instant instant(JsonNode text) {
    try {
      return Instant.parse(text.asText());
    } catch (DateTimeParseException none) {
      return Instant.now();
    }
  }
}
