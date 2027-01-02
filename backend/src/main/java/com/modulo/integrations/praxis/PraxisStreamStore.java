package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.inbox.InboxCards;
import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Cursors and outbox of the durable Praxis event bridge; see V35__Praxis_stream_cursors.sql.
 *
 * <p>A consumer holds a short lease on a cursor row so two backends never read the same stream.
 * {@link #append} advances {@code last_cursor} and writes the outbox row in one transaction,
 * and only while the lease is still the caller's.
 */
@Repository
public class PraxisStreamStore {
  static final int REPLAY_LIMIT = 500;
  /** Outbox ids come from a sequence, so a row can commit after a higher id; younger rows are re-read. */
  static final int SETTLE_SECONDS = 5;
  private final JdbcTemplate jdbc;
  private final InboxCards cards;
  private final ObjectMapper json;
  private final TransactionTemplate transactions;

  public PraxisStreamStore(JdbcTemplate jdbc, PlatformTransactionManager manager, InboxCards cards, ObjectMapper json) {
    this.jdbc = jdbc;
    this.cards = cards;
    this.json = json;
    this.transactions = new TransactionTemplate(manager);
  }

  public record Cursor(long ownerId, String processId, String onBehalfOf, long lastCursor) {}

  public record Delivery(long id, long ownerId, String processId, long cursor, String type, String event) {}

  /** Idempotent: a duplicate submission keeps the existing cursor. */
  public void subscribe(long ownerId, String processId, String onBehalfOf) {
    jdbc.update("INSERT INTO praxis_stream_cursors(owner_id, process_id, on_behalf_of) VALUES (?,?,?) "
        + "ON CONFLICT (owner_id, process_id) DO NOTHING", ownerId, processId, onBehalfOf);
  }

  /**
   * Follows a process again after a retry: the bridge stopped when the earlier attempt ended. Reading goes on after
   * {@code last_cursor}, so no event is stored twice.
   */
  public void reopen(long ownerId, String processId) {
    jdbc.update("UPDATE praxis_stream_cursors SET state='active', attempts=0, last_error=NULL, lease_owner=NULL, "
        + "leased_until=NULL, next_attempt_at=CURRENT_TIMESTAMP, updated_at=CURRENT_TIMESTAMP "
        + "WHERE owner_id=? AND process_id=? AND state<>'active'", ownerId, processId);
  }

  /** Leases up to {@code limit} due active cursors whose lease is free or expired. */
  public List<Cursor> claim(String instance, int limit, long leaseSeconds) {
    if (limit <= 0) return List.of();
    return jdbc.query("UPDATE praxis_stream_cursors c SET lease_owner=?, "
        + "leased_until=CURRENT_TIMESTAMP + ? * interval '1 second' FROM ("
        + "SELECT owner_id, process_id FROM praxis_stream_cursors WHERE state='active' "
        + "AND next_attempt_at<=CURRENT_TIMESTAMP AND (leased_until IS NULL OR leased_until<CURRENT_TIMESTAMP) "
        + "ORDER BY next_attempt_at LIMIT ? FOR UPDATE SKIP LOCKED) due "
        + "WHERE c.owner_id=due.owner_id AND c.process_id=due.process_id "
        + "RETURNING c.owner_id, c.process_id, c.on_behalf_of, c.last_cursor",
        (row, index) -> new Cursor(row.getLong("owner_id"), row.getString("process_id"),
            row.getString("on_behalf_of"), row.getLong("last_cursor")),
        instance, leaseSeconds, limit);
  }

  /** Extends every lease this instance holds; streams can stay quiet for minutes. */
  public void renew(String instance, long leaseSeconds) {
    jdbc.update("UPDATE praxis_stream_cursors SET leased_until=CURRENT_TIMESTAMP + ? * interval '1 second' "
        + "WHERE lease_owner=? AND state='active'", leaseSeconds, instance);
  }

  /**
   * Stores one event with its inbox card and advances the cursor atomically. False when the lease was lost or the
   * event is not newer than the stored cursor: the caller then stops reading this stream.
   */
  public boolean append(String instance, Cursor cursor, long eventCursor, JsonNode event) {
    String type = event.path("type").asText("unknown");
    if (type.length() > 100) type = type.substring(0, 100);
    String eventType = type;
    Boolean stored = transactions.execute(status -> {
      int advanced = jdbc.update("UPDATE praxis_stream_cursors SET last_cursor=?, attempts=0, last_error=NULL, "
          + "updated_at=CURRENT_TIMESTAMP WHERE owner_id=? AND process_id=? AND lease_owner=? AND state='active' "
          + "AND last_cursor<?", eventCursor, cursor.ownerId(), cursor.processId(), instance, eventCursor);
      if (advanced == 0) return false;
      jdbc.update("INSERT INTO praxis_stream_events(owner_id, process_id, cursor, event_type, event) "
          + "VALUES (?,?,?,?,CAST(? AS jsonb)) ON CONFLICT (owner_id, process_id, cursor) DO NOTHING",
          cursor.ownerId(), cursor.processId(), eventCursor, eventType, event.toString());
      PraxisInbox.apply(cards, json, cursor.ownerId(), cursor.processId(), event);
      return true;
    });
    return Boolean.TRUE.equals(stored);
  }

  /** Praxis closed the stream: the process reached a terminal state. */
  public void finish(String instance, Cursor cursor) {
    jdbc.update("UPDATE praxis_stream_cursors SET state='finished', lease_owner=NULL, leased_until=NULL, "
        + "updated_at=CURRENT_TIMESTAMP WHERE owner_id=? AND process_id=? AND lease_owner=?",
        cursor.ownerId(), cursor.processId(), instance);
  }

  /** Releases the lease and retries later: 1s, 2s, 4s ... up to 5 minutes. */
  public void retry(String instance, Cursor cursor, String code) {
    jdbc.update("UPDATE praxis_stream_cursors SET attempts=attempts+1, last_error=?, lease_owner=NULL, "
        + "leased_until=NULL, next_attempt_at=CURRENT_TIMESTAMP + LEAST(300, power(2, LEAST(8, attempts))) "
        + "* interval '1 second', updated_at=CURRENT_TIMESTAMP WHERE owner_id=? AND process_id=? AND lease_owner=?",
        truncate(code), cursor.ownerId(), cursor.processId(), instance);
  }

  /** The process is gone or no longer this user's: stop following it. */
  public void fail(String instance, Cursor cursor, String code) {
    jdbc.update("UPDATE praxis_stream_cursors SET state='failed', last_error=?, lease_owner=NULL, "
        + "leased_until=NULL, updated_at=CURRENT_TIMESTAMP WHERE owner_id=? AND process_id=? AND lease_owner=?",
        truncate(code), cursor.ownerId(), cursor.processId(), instance);
  }

  public void release(String instance) {
    jdbc.update("UPDATE praxis_stream_cursors SET lease_owner=NULL, leased_until=NULL WHERE lease_owner=?", instance);
  }

  public List<Delivery> undelivered(int limit) {
    return jdbc.query("SELECT id, owner_id, process_id, cursor, event_type, event::text AS body FROM praxis_stream_events "
        + "WHERE delivered_at IS NULL AND next_attempt_at<=CURRENT_TIMESTAMP ORDER BY id LIMIT ? FOR UPDATE SKIP LOCKED",
        (row, index) -> new Delivery(row.getLong("id"), row.getLong("owner_id"), row.getString("process_id"),
            row.getLong("cursor"), row.getString("event_type"), row.getString("body")), limit);
  }

  public void delivered(long id) {
    jdbc.update("UPDATE praxis_stream_events SET delivered_at=CURRENT_TIMESTAMP WHERE id=?", id);
  }

  public void deliveryFailed(long id) {
    jdbc.update("UPDATE praxis_stream_events SET delivery_attempts=delivery_attempts+1, next_attempt_at="
        + "CURRENT_TIMESTAMP + LEAST(300, power(2, LEAST(8, delivery_attempts))) * interval '1 second' WHERE id=?", id);
  }

  /** The owner's events after outbox id {@code after}, oldest first: what a reconnecting client missed. */
  public List<Map<String, Object>> replay(long ownerId, long after, String processId) {
    String filter = processId == null ? "" : " AND process_id=?";
    Object[] args = processId == null ? new Object[] {ownerId, after} : new Object[] {ownerId, after, processId};
    return jdbc.query("SELECT id, process_id, cursor, event_type, event::text AS body, created_at, "
        + "created_at < CURRENT_TIMESTAMP - " + SETTLE_SECONDS + " * interval '1 second' AS settled FROM praxis_stream_events "
        + "WHERE owner_id=? AND id>?" + filter + " ORDER BY id LIMIT " + REPLAY_LIMIT, (row, index) -> {
          Map<String, Object> item = new LinkedHashMap<>();
          item.put("id", row.getLong("id"));
          item.put("processId", row.getString("process_id"));
          item.put("cursor", row.getLong("cursor"));
          item.put("type", row.getString("event_type"));
          item.put("event", row.getString("body"));
          Timestamp created = row.getTimestamp("created_at");
          item.put("createdAt", created == null ? null : created.toInstant().toString());
          item.put("settled", row.getBoolean("settled"));
          return item;
        }, args);
  }

  /** Terminal-state cleanup: delivered events and settled cursors past retention. */
  public int cleanup(long retentionDays) {
    int events = jdbc.update("DELETE FROM praxis_stream_events WHERE delivered_at IS NOT NULL "
        + "AND created_at < CURRENT_TIMESTAMP - ? * interval '1 day'", retentionDays);
    int cursors = jdbc.update("DELETE FROM praxis_stream_cursors WHERE state<>'active' "
        + "AND updated_at < CURRENT_TIMESTAMP - ? * interval '1 day'", retentionDays);
    return events + cursors;
  }

  private static String truncate(String code) {
    if (code == null) return null;
    return code.length() > 100 ? code.substring(0, 100) : code;
  }
}
