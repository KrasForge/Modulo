package com.modulo.stock;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.research.ResearchEvidence;
import com.modulo.state.PluginStateStore;
import com.modulo.state.PluginStateStore.StateRecord;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * The stock of electronic parts, for a parts list of KiCad or Morphe. A check only reads. A booking names the
 * parts that the check found, takes out exactly these, and does so once however often it is sent.
 */
@Service
public class StockService {
  static final String WORKSPACE = "personal", NAMESPACE = "workspace-electronics", KEY = "data";
  static final int MOST_LINES = 1000;
  private static final int MOST_PIECES = 1_000_000;

  /** One line of a parts list. Without a part number, value and footprint say what is meant. */
  public record Wanted(List<String> references, String mpn, String value, String footprint, int quantity) {}
  /** {@code by}: "mpn" or "value"; null if the stock has no such part. */
  public record Line(List<String> references, String wanted, int quantity, String partId, String part, String location, String by,
      BigDecimal inStock, BigDecimal missing) {}
  public record Check(List<Line> lines, boolean complete, String checkedAt) {}
  public record Pick(String partId, int quantity) {}
  public record Taken(String partId, String part, int quantity, BigDecimal left) {}
  public record Booking(String id, String purpose, String bookedBy, String createdAt, String reversedAt, List<Taken> lines) {}

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final PluginStateStore store;
  private final ObjectMapper json;

  public StockService(JdbcTemplate jdbc, PlatformTransactionManager manager, PluginStateStore store, ObjectMapper json) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(manager);
    this.store = store;
    this.json = json;
  }

  public Check check(long owner, List<Wanted> wanted) {
    if (wanted == null || wanted.isEmpty() || wanted.size() > MOST_LINES) throw new StockException(HttpStatus.BAD_REQUEST, "StockLinesInvalid");
    StateRecord record = record(owner);
    var parts = new ArrayList<JsonNode>();
    if (record != null) record.value().path("parts").forEach(parts::add);
    // Two lines can want the same part: the second gets what the first leaves.
    Map<String, BigDecimal> left = new LinkedHashMap<>();
    parts.forEach(part -> left.put(part.path("id").asText(), stock(part)));
    var lines = new ArrayList<Line>();
    for (Wanted one : wanted) {
      if (one == null || one.quantity() < 1 || one.quantity() > MOST_PIECES || (norm(one.mpn()).isEmpty() && norm(one.value()).isEmpty()))
        throw new StockException(HttpStatus.BAD_REQUEST, "StockLinesInvalid");
      JsonNode found = parts.stream().filter(part -> sameNumber(part, one)).findFirst().orElse(null);
      String by = found == null ? "value" : "mpn";
      // A line that names a number is not given another part because its value is the same: that is a substitution.
      if (found == null && norm(one.mpn()).isEmpty()) found = parts.stream().filter(part -> sameValue(part, one)).findFirst().orElse(null);
      BigDecimal need = BigDecimal.valueOf(one.quantity()), has = BigDecimal.ZERO;
      if (found != null) {
        has = left.get(found.path("id").asText()).min(need);
        left.merge(found.path("id").asText(), has.negate(), BigDecimal::add);
      }
      lines.add(new Line(one.references() == null ? List.of() : one.references(), norm(one.mpn()).isEmpty() ? one.value() : one.mpn(), one.quantity(),
          found == null ? null : found.path("id").asText(), found == null ? null : found.path("name").asText(),
          found == null ? null : found.path("location").asText(), found == null ? null : by, has, need.subtract(has)));
    }
    return new Check(lines, lines.stream().allMatch(line -> line.missing().signum() == 0), Instant.now().toString());
  }

  /** All of it or nothing. The same booking sent again gives the first answer and takes nothing. */
  public Booking book(long owner, String id, List<Pick> picks, String purpose, String by) {
    named(id);
    if (picks == null || picks.isEmpty() || picks.size() > MOST_LINES) throw new StockException(HttpStatus.BAD_REQUEST, "StockLinesInvalid");
    var wanted = new TreeMap<String, Integer>();
    for (Pick pick : picks) {
      if (pick == null || pick.partId() == null || pick.partId().isBlank() || pick.quantity() < 1 || pick.quantity() > MOST_PIECES)
        throw new StockException(HttpStatus.BAD_REQUEST, "StockLinesInvalid");
      wanted.merge(pick.partId(), pick.quantity(), Integer::sum);
    }
    String digest = ResearchEvidence.hash(write(wanted));
    return transaction.execute(status -> {
      alone(owner);
      var known = jdbc.queryForList("select digest from stock_bookings where owner_id = ? and id = ?", String.class, owner, id);
      if (!known.isEmpty()) {
        if (!known.getFirst().equals(digest)) throw new StockException(HttpStatus.CONFLICT, "StockBookingDiffers");
        return booking(owner, id);
      }
      var taken = new ArrayList<Taken>();
      change(owner, wanted, -1, "StockTooLow", taken);
      jdbc.update("insert into stock_bookings (owner_id, id, digest, lines, purpose, booked_by) values (?, ?, ?, ?, ?, ?)",
          owner, id, digest, write(taken), purpose == null ? "" : purpose.strip().substring(0, Math.min(300, purpose.strip().length())), by);
      return booking(owner, id);
    });
  }

  /** Puts the parts back, once. */
  public Booking reverse(long owner, String id) {
    named(id);
    return transaction.execute(status -> {
      alone(owner);
      Booking booking = booking(owner, id);
      if (booking.reversedAt() != null) return booking;
      var back = new TreeMap<String, Integer>();
      booking.lines().forEach(line -> back.put(line.partId(), line.quantity()));
      change(owner, back, 1, "StockPartGone", new ArrayList<>());
      jdbc.update("update stock_bookings set reversed_at = clock_timestamp() where owner_id = ? and id = ?", owner, id);
      return booking(owner, id);
    });
  }

  public List<Booking> bookings(long owner) {
    return jdbc.query("select * from stock_bookings where owner_id = ? order by created_at desc, id limit 50", (row, n) -> read(row), owner);
  }

  /** Changes the number of these parts and nothing else in the document, which has fields only the client knows. */
  private void change(long owner, Map<String, Integer> pieces, int sign, String refusal, List<Taken> taken) {
    StateRecord record = record(owner);
    var open = new HashSet<>(pieces.keySet());
    var refused = new ArrayList<String>();
    ObjectNode document = record == null ? json.createObjectNode() : record.value().deepCopy();
    for (JsonNode part : document.path("parts")) {
      String id = part.path("id").asText();
      if (!open.remove(id)) continue;
      int quantity = pieces.get(id);
      BigDecimal left = stock(part).add(BigDecimal.valueOf((long) sign * quantity));
      if (left.signum() < 0) refused.add(part.path("name").asText());
      ((ObjectNode) part).put("quantity", left);
      taken.add(new Taken(id, part.path("name").asText(), quantity, left));
    }
    if (!open.isEmpty()) throw new StockException(HttpStatus.CONFLICT, "StockPartGone", List.copyOf(open));
    if (!refused.isEmpty()) throw new StockException(HttpStatus.CONFLICT, refusal, refused);
    scoped(owner).put(WORKSPACE, NAMESPACE, KEY, record.version(), record.schemaId(), record.schemaVersion(), document.toString());
  }

  /** The same lock that every write of plugin state takes, so nothing changes the stock between reading and writing. */
  private void alone(long owner) {
    jdbc.queryForList("select id from users where id = ? for update", Long.class, owner);
  }

  private StateRecord record(long owner) {
    try {
      StateRecord record = scoped(owner).get(WORKSPACE, NAMESPACE, KEY);
      return record == null || record.deleted() || record.value() == null ? null : record;
    } catch (org.springframework.web.server.ResponseStatusException missing) {
      if (missing.getStatusCode().value() == 404) return null;
      throw missing;
    }
  }

  private PluginStateStore scoped(long owner) {
    return store.forServer((workspace, namespace, write) -> {
      if (!WORKSPACE.equals(workspace) || !NAMESPACE.equals(namespace)) throw new IllegalStateException("Only the stock");
      return new PluginStateStore.Access(owner, "stock");
    });
  }

  private Booking booking(long owner, String id) {
    return jdbc.query("select * from stock_bookings where owner_id = ? and id = ?", (row, n) -> read(row), owner, id).stream().findFirst()
        .orElseThrow(() -> new StockException(HttpStatus.NOT_FOUND, "StockBookingNotFound"));
  }

  private Booking read(java.sql.ResultSet row) throws java.sql.SQLException {
    try {
      var reversed = row.getTimestamp("reversed_at");
      return new Booking(row.getString("id"), row.getString("purpose"), row.getString("booked_by"), row.getTimestamp("created_at").toInstant().toString(),
          reversed == null ? null : reversed.toInstant().toString(), json.readValue(row.getString("lines"), new TypeReference<List<Taken>>() {}));
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }

  private String write(Object value) {
    try {
      return json.writeValueAsString(value);
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }

  private static void named(String id) {
    if (id == null || !id.matches("[A-Za-z0-9][A-Za-z0-9._:-]{0,99}")) throw new StockException(HttpStatus.BAD_REQUEST, "StockBookingIdInvalid");
  }

  private static BigDecimal stock(JsonNode part) {
    return part.path("quantity").isNumber() ? part.path("quantity").decimalValue().max(BigDecimal.ZERO) : BigDecimal.ZERO;
  }

  private static boolean sameNumber(JsonNode part, Wanted one) {
    String number = norm(one.mpn());
    return !number.isEmpty() && (number.equals(norm(part.path("manufacturerPart").asText())) || number.equals(norm(part.path("name").asText())));
  }

  /** Stricter than the import of a BOM on the screen, which somebody looks at: the names have to be equal. */
  private static boolean sameValue(JsonNode part, Wanted one) {
    String has = norm(footprint(part.path("footprint").asText())), wants = norm(footprint(one.footprint()));
    return norm(part.path("name").asText()).equals(norm(one.value())) && (has.isEmpty() || wants.isEmpty() || has.equals(wants));
  }

  private static String footprint(String text) {
    return text == null ? "" : text.substring(text.indexOf(':') + 1);
  }

  private static final Set<Character> KEPT = Set.of('.', ',', '+', '%');

  /** "10k" and "1.0k" are not the same, nor "4.7u" and "47u": only case, spaces and dashes do not count. */
  static String norm(String text) {
    if (text == null) return "";
    var plain = new StringBuilder();
    text.toLowerCase(Locale.ROOT).chars().filter(c -> Character.isLetterOrDigit(c) || KEPT.contains((char) c)).forEach(c -> plain.append((char) c));
    return plain.toString();
  }
}
