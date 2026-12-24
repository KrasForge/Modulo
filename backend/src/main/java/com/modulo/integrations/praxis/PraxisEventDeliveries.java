package com.modulo.integrations.praxis;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.inbox.InboxCards;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;

/**
 * Hands the rows of {@code domain_events} to Praxis until it has taken or refused each. A crash at any
 * point means at most that an event is sent again, and Praxis knows it by its id.
 */
@Component
public class PraxisEventDeliveries {
  private static final Logger log = LoggerFactory.getLogger(PraxisEventDeliveries.class);
  private static final Set<Integer> TEMPORARY = Set.of(401, 408, 425, 429);
  /** Longer than the client waits for an answer. */
  private static final int LEASE_SECONDS = 180;
  private final JdbcTemplate jdbc;
  private final ObjectProvider<PraxisClient> clients;
  private final ObjectMapper json;

  public PraxisEventDeliveries(JdbcTemplate jdbc, ObjectProvider<PraxisClient> clients, ObjectMapper json) {
    this.jdbc = jdbc;
    this.clients = clients;
    this.json = json;
  }

  private record Due(long id, long owner, String eventId, String envelope) {}

  @Scheduled(fixedDelayString = "${modulo.praxis.event-delay-ms:1000}")
  public void deliverDue() {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) return;
    // One at a time: a claim must not run out while others are being sent.
    for (int n = 0; n < 100; n++) {
      List<Due> due = jdbc.query("update domain_events set attempts = attempts + 1, next_attempt_at = clock_timestamp() + ? * interval '1 second' "
          + "where id = (select id from domain_events where state = 'PENDING' and next_attempt_at <= clock_timestamp() "
          + "order by next_attempt_at, id limit 1 for update skip locked) returning id, owner_id, event_id, envelope::text",
          (row, index) -> new Due(row.getLong(1), row.getLong(2), row.getString(3), row.getString(4)), LEASE_SECONDS);
      if (due.isEmpty() || !deliver(client, due.getFirst())) return;
    }
  }

  /** False when Praxis is out of reach, so that the others wait as well. */
  private boolean deliver(PraxisClient client, Due event) {
    try {
      client.event(json.readTree(event.envelope()), PraxisIdentity.of(event.owner()).onBehalfOf());
      settle(event, "DELIVERED", null);
      return true;
    } catch (PraxisException failure) {
      if (failure.status() >= 400 && failure.status() < 500 && !TEMPORARY.contains(failure.status())) {
        log.warn("Praxis refused the event {}: {}", event.eventId(), failure.code());
        settle(event, "REFUSED", failure.code());
        return true;
      }
      return later(event, failure.code());
    } catch (JsonProcessingException | RuntimeException failure) {
      return later(event, failure.toString());
    }
  }

  private void settle(Due event, String state, String error) {
    jdbc.update("update domain_events set state = ?, last_error = ?, updated_at = clock_timestamp() where id = ?", state, error, event.id());
  }

  private boolean later(Due event, String error) {
    log.warn("Event {} not yet delivered to Praxis: {}", event.eventId(), error);
    jdbc.update("update domain_events set last_error = ?, updated_at = clock_timestamp(), "
        + "next_attempt_at = clock_timestamp() + least(300, power(2, least(9, attempts))) * interval '1 second' where id = ?",
        InboxCards.fit(error, 300), event.id());
    return false;
  }

  /** What Praxis does not have yet or did not want, newest first. */
  public List<Map<String, Object>> open(long owner) {
    return jdbc.query("select id, type, state, attempts, coalesce(last_error, '') as error, created_at from domain_events "
        + "where owner_id = ? and state <> 'DELIVERED' order by id desc limit 200", (row, index) -> Map.of("id", row.getLong("id"),
            "type", row.getString("type"), "state", row.getString("state"), "attempts", row.getInt("attempts"),
            "error", row.getString("error"), "createdAt", row.getTimestamp("created_at").toInstant().toString()), owner);
  }

  /** Somebody mended the cause, so the event is due again. */
  public boolean resend(long owner, long id) {
    return jdbc.update("update domain_events set state = 'PENDING', attempts = 0, next_attempt_at = clock_timestamp(), updated_at = clock_timestamp() "
        + "where owner_id = ? and id = ? and (state = 'REFUSED' or (state = 'PENDING' and last_error is not null))", owner, id) > 0;
  }

  @Scheduled(cron = "${modulo.praxis.event-cleanup-cron:0 27 3 * * *}")
  public void cleanup() {
    jdbc.update("delete from domain_events where (state = 'DELIVERED' and updated_at < clock_timestamp() - interval '30 days') "
        + "or (state = 'REFUSED' and updated_at < clock_timestamp() - interval '90 days')");
  }
}
