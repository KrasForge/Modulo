package com.modulo.events;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.blueprint.approval.ApprovalSigningService;
import java.time.Instant;
import java.time.format.DateTimeParseException;
import java.util.HashSet;
import java.util.Set;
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
  public static final String NOTE_SAVED = "modulo.note.saved";
  public static final String LINK_CREATED = "modulo.link.created";
  public static final String GATE_RESOLVED = "modulo.gate.resolved";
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
    ObjectNode event = json.createObjectNode().put("format", "praxis.event.v1").put("event_id", id).put("type", type)
        .put("owner", "user-" + owner).put("occurred_at", at.toString()).put("cause", cause);
    event.set("data", data);
    jdbc.update("insert into domain_events (owner_id, event_id, type, envelope) values (?, ?, ?, ?::jsonb) on conflict (owner_id, event_id) do nothing",
        owner, id, type, json.valueToTree(signing.signText(event.toString())).toString());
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
      ObjectNode data = json.createObjectNode().put("source", source).put("capture_id", item.path(key).asText()).put("kind", item.path("kind").asText());
      String note = source.equals("note") ? item.path(key).asText() : item.path("sourceId").asText().replaceFirst("^note:", "");
      if (note.matches("[0-9]{1,18}")) data.put("note_id", Long.parseLong(note));
      emit(owner, CAPTURE_CREATED, "capture:" + source + ":" + item.path(key).asText(), instant(item.path("capturedAt")), null, data);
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

  private static Instant instant(JsonNode text) {
    try {
      return Instant.parse(text.asText());
    } catch (DateTimeParseException none) {
      return Instant.now();
    }
  }
}
