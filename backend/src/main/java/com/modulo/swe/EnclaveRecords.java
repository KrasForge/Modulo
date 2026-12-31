package com.modulo.swe;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Rows of the engineering workbenches. Each belongs to one user and one enclave, and most of them to a scope inside it: a repository
 * or a hardware system. The browser names the identifier of a new row and writes only the columns that a table lists.
 */
public final class EnclaveRecords {
  public static final Set<String> ENCLAVES = Set.of("personal_vault", "internal_eng", "engagement_airgap", "pdk_nda_airgap");
  private static final int MOST_JSON = 64 << 10;
  private static final int MOST_TEXT = 8_000;

  public enum Kind { TEXT, INT, LONG, NUMBER, BOOL, JSON, DATE, UUID }

  /**
   * @param scope the column with the repository or system, or null
   * @param columns what the browser may write
   * @param touch what else an update sets, or an empty text
   */
  public record Table(String name, String id, String scope, Map<String, Kind> columns, String touch) {
    /** @param list {@code column} or {@code column:KIND}, separated by spaces */
    public Table(String name, String id, String scope, String list, String touch) {
      this(name, id, scope, parse(list), touch);
    }

    private static Map<String, Kind> parse(String list) {
      Map<String, Kind> found = new LinkedHashMap<>();
      for (String column : list.split(" ")) {
        String[] parts = column.split(":");
        found.put(parts[0], parts.length == 1 ? Kind.TEXT : Kind.valueOf(parts[1]));
      }
      return found;
    }
  }

  public static final String UPDATED = "updated_at=clock_timestamp()";
  /** Text columns in which an empty text means nothing at all. */
  private static final Set<String> EMPTY_IS_NULL = Set.of("mission_id", "change_capsule_id");

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final ObjectMapper json;

  public EnclaveRecords(JdbcTemplate jdbc, PlatformTransactionManager transactions, ObjectMapper json) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(transactions);
    this.json = json;
  }

  /** Runs in one transaction in which the policies of the database show this enclave only. */
  public <T> T inside(String enclave, Supplier<T> work) {
    if (!ENCLAVES.contains(enclave)) throw new SweProblem(400, "unknown_enclave");
    return transaction.execute(status -> {
      jdbc.queryForObject("select set_config('modulo.active_enclave', ?, true)", String.class, enclave);
      return work.get();
    });
  }

  public ArrayNode rows(Table table, long owner, String enclave, Object scope, String order) {
    String select = "select (to_jsonb(t) - 'owner_id' - 'custody_tier')::text from " + table.name() + " t where owner_id=? and custody_tier=?";
    return array(scope == null ? jdbc.queryForList(select + " order by " + order, String.class, owner, enclave)
        : jdbc.queryForList(select + " and " + table.scope() + "=? order by " + order, String.class, owner, enclave, scope));
  }

  public ArrayNode array(List<String> rows) {
    ArrayNode found = json.createArrayNode();
    rows.forEach(row -> found.add(read(row)));
    return found;
  }

  public JsonNode read(String text) {
    try {
      return json.readTree(text);
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }

  /** The row with its enclave, in the enclave that is active. */
  public JsonNode one(Table table, long owner, UUID id) {
    List<String> found = jdbc.queryForList("select (to_jsonb(t) - 'owner_id')::text from " + table.name() + " t where owner_id=? and " + table.id() + "=?",
        String.class, owner, id);
    if (found.isEmpty()) throw new SweProblem(404, "not_found");
    return read(found.get(0));
  }

  public void delete(Table table, long owner, String enclave, UUID id) {
    if (jdbc.update("delete from " + table.name() + " where owner_id=? and custody_tier=? and " + table.id() + "=?", owner, enclave, id) == 0) {
      throw new SweProblem(404, "not_found");
    }
  }

  /** Changes of one user that depend on each other wait here. */
  public void lock(long owner) {
    jdbc.query("select pg_advisory_xact_lock(hashtext('swe'), ?::int)", row -> { }, (int) (owner % Integer.MAX_VALUE));
  }

  /** @param next a query for the identifiers that follow {@code c.id} */
  public boolean cyclic(String next, UUID from) {
    return Boolean.TRUE.equals(jdbc.queryForObject("with recursive c(id, first) as (select ?::uuid, true union select n.id, false from c cross join lateral ("
        + next + ") n(id) where n.id is not null) select exists(select 1 from c where id = ? and not first)", Boolean.class, from, from));
  }

  /**
   * Writes the columns that the body names. True when the row is new.
   *
   * @param fixed columns of a new row that the server decides
   */
  public boolean save(Table table, long owner, String enclave, Object scope, UUID id, JsonNode body, Map<String, Object> fixed) {
    if (!body.isObject()) throw new SweProblem(400, "invalid_record");
    Map<String, Object> values = new LinkedHashMap<>();
    List<String> holders = new ArrayList<>();
    table.columns().forEach((column, kind) -> {
      if (!body.has(column)) return;
      values.put(column, value(column, kind, body.get(column)));
      holders.add(kind == Kind.JSON ? "?::jsonb" : "?");
    });
    List<Object> key = new ArrayList<>(List.of(owner, enclave, id));
    if (table.scope() != null) key.add(scope);
    boolean exists = Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from " + table.name() + " where owner_id=? and custody_tier=? and "
        + table.id() + "=?" + (table.scope() == null ? "" : " and " + table.scope() + "=?") + ")", Boolean.class, key.toArray()));
    try {
      if (exists) {
        if (values.isEmpty()) return false;
        List<String> sets = new ArrayList<>();
        int i = 0;
        for (String column : values.keySet()) sets.add(column + "=" + holders.get(i++));
        if (!table.touch().isEmpty()) sets.add(table.touch());
        List<Object> arguments = new ArrayList<>(values.values());
        arguments.add(owner);
        arguments.add(id);
        jdbc.update("update " + table.name() + " set " + String.join(",", sets) + " where owner_id=? and " + table.id() + "=?", arguments.toArray());
        return false;
      }
      Map<String, Object> given = new LinkedHashMap<>();
      given.put(table.id(), id);
      given.put("owner_id", owner);
      given.put("custody_tier", enclave);
      if (table.scope() != null) given.put(table.scope(), scope);
      given.putAll(fixed);
      List<String> names = new ArrayList<>(given.keySet());
      List<Object> arguments = new ArrayList<>(given.values());
      List<String> marks = new ArrayList<>(java.util.Collections.nCopies(names.size(), "?"));
      names.addAll(values.keySet());
      arguments.addAll(values.values());
      marks.addAll(holders);
      jdbc.update("insert into " + table.name() + "(" + String.join(",", names) + ") values (" + String.join(",", marks) + ")", arguments.toArray());
      return true;
    } catch (DataIntegrityViolationException refused) {
      throw refused(refused);
    }
  }

  static SweProblem refused(DataIntegrityViolationException refused) {
    Matcher constraint = Pattern.compile("constraint \"(\\w+)\"").matcher(String.valueOf(refused.getMostSpecificCause().getMessage()));
    String name = constraint.find() ? constraint.group(1) : "";
    // The identifier exists, but not here: another user, enclave or scope has it.
    if (refused instanceof DuplicateKeyException && name.endsWith("_pkey")) return new SweProblem(404, "not_found");
    return new SweProblem(422, "invalid_record", Map.of("rule", name));
  }

  private static Object value(String column, Kind kind, JsonNode value) {
    if (value.isNull()) return null;
    try {
      return switch (kind) {
        case TEXT -> {
          if (!value.isTextual() || value.asText().length() > MOST_TEXT || value.asText().indexOf(0) >= 0) throw invalid(column);
          yield value.asText().isBlank() && EMPTY_IS_NULL.contains(column) ? null : value.asText().trim();
        }
        case INT -> {
          if (!value.isIntegralNumber() || !value.canConvertToInt()) throw invalid(column);
          yield value.asInt();
        }
        case LONG -> {
          if (!value.isIntegralNumber() || !value.canConvertToLong()) throw invalid(column);
          yield value.asLong();
        }
        case NUMBER -> {
          if (!value.isNumber()) throw invalid(column);
          yield value.decimalValue();
        }
        case BOOL -> {
          if (!value.isBoolean()) throw invalid(column);
          yield value.asBoolean();
        }
        case JSON -> {
          String text = value.toString();
          if (text.length() > MOST_JSON || text.contains("\\u0000")) throw invalid(column);
          yield text;
        }
        case DATE -> LocalDate.parse(value.asText());
        case UUID -> UUID.fromString(value.asText());
      };
    } catch (DateTimeParseException | IllegalArgumentException wrong) {
      throw invalid(column);
    }
  }

  public static SweProblem invalid(String column) {
    return new SweProblem(422, "invalid_record", Map.of("rule", column));
  }
}
