package com.modulo.integrations.metron;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.mcp.McpClient;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.function.Function;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * The bank statement of one owner in Metron ({@code personal_ledgers}), read only. Metron keeps one
 * lakehouse for each owner and has no users, so its address belongs to exactly one account here.
 * Modulo stores nothing of it: every view is a query of one published snapshot.
 */
@Service
public class LedgerService {
  /** Amounts are in 1/100 of the currency; outgoing ones are below zero. */
  public record Month(String month, String currency, long incoming, long outgoing) {}
  public record Counterparty(String name, String currency, long amount, long bookings) {}
  public record Booking(String bookedOn, String account, String counterparty, String purpose, String currency, long amount) {}
  /** Everything from the same snapshot. {@code months}: the last twelve with bookings. */
  public record Ledger(String snapshotId, String recordedAt, List<Month> months, List<Counterparty> counterparties, List<Booking> recent) {}

  private static final Logger log = LoggerFactory.getLogger(LedgerService.class);
  private static final String ASSET = "personal_ledger";
  private static final String LAST_MONTHS = "date_trunc('month', booked_on) in "
      + "(select distinct date_trunc('month', booked_on) from personal_ledger order by 1 desc limit 12)";
  private static final String MONTHS = "select strftime(booked_on, '%Y-%m') as m, currency, "
      + "coalesce(sum(amount_cents) filter (where amount_cents > 0), 0)::bigint, coalesce(sum(amount_cents) filter (where amount_cents < 0), 0)::bigint "
      + "from personal_ledger where " + LAST_MONTHS + " group by 1, 2 order by 1 desc, 2";
  private static final String COUNTERPARTIES = "select coalesce(counterparty, ''), currency, sum(amount_cents)::bigint, count(*) "
      + "from personal_ledger where amount_cents < 0 and " + LAST_MONTHS + " group by 1, 2 order by 3, 1 limit 15";
  private static final String RECENT = "select booked_on::varchar, account, coalesce(counterparty, ''), coalesce(purpose, ''), currency, amount_cents "
      + "from personal_ledger order by booked_on desc, id limit 50";
  private final McpClient metron;
  private final String subject;

  @Autowired
  public LedgerService(ObjectMapper json, @Value("${modulo.ledger.owner-subject:}") String subject, @Value("${modulo.ledger.url:}") String url,
      @Value("${modulo.ledger.token-file:}") String token, @Value("${modulo.ledger.ca-file:}") String ca,
      @Value("${modulo.ledger.client-cert-file:}") String certificate, @Value("${modulo.ledger.client-key-file:}") String key) {
    this(McpClient.of(json, "modulo.ledger", new McpClient.Settings(url, token, ca, certificate, key)), subject);
    if (metron != null && this.subject.isEmpty()) throw new IllegalStateException("modulo.ledger.owner-subject: whose ledger is it?");
  }

  LedgerService(McpClient metron, String subject) {
    this.metron = metron;
    this.subject = subject.strip();
  }

  /** The ledger of this account. Anybody else gets the same answer as if there were none. */
  public Ledger read(String oidcSubject) {
    if (metron == null || oidcSubject == null || !oidcSubject.equals(subject)) {
      throw new ResponseStatusException(HttpStatus.NOT_FOUND, "LedgerNotConfigured");
    }
    try {
      JsonNode months = query(MONTHS, "as_of", java.time.Instant.now().toString());
      String snapshot = months.path("snapshot_id").asText();
      return new Ledger(snapshot, months.path("recorded_at").asText(),
          rows(months, 4, row -> new Month(row.get(0).asText(), row.get(1).asText(), row.get(2).asLong(), row.get(3).asLong())),
          rows(query(COUNTERPARTIES, "snapshot_id", snapshot), 4,
              row -> new Counterparty(row.get(0).asText(), row.get(1).asText(), row.get(2).asLong(), row.get(3).asLong())),
          rows(query(RECENT, "snapshot_id", snapshot), 6, row -> new Booking(row.get(0).asText(), row.get(1).asText(), row.get(2).asText(),
              row.get(3).asText(), row.get(4).asText(), row.get(5).asLong())));
    } catch (RuntimeException unavailable) {
      log.warn("The ledger was not read: {}", unavailable.toString());
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "LedgerUnavailable");
    }
  }

  private JsonNode query(String sql, String vintage, String value) {
    return metron.call("query_published_vintage", Map.of("asset", ASSET, "sql", sql, vintage, value, "max_rows", 1000));
  }

  private static <T> List<T> rows(JsonNode answer, int columns, Function<JsonNode, T> read) {
    var found = new ArrayList<T>();
    for (JsonNode row : answer.path("rows")) {
      if (row.size() != columns) throw new IllegalStateException("not the columns that were asked for");
      found.add(read.apply(row));
    }
    // A sum over a part of the rows would look like a result.
    if (!answer.path("rows").isArray() || !answer.path("cut_off").isNull()) throw new IllegalStateException("an incomplete answer");
    return found;
  }
}
