package com.modulo.hw;

import static com.modulo.swe.EnclaveRecords.UPDATED;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisStartCheck;
import com.modulo.swe.EnclaveRecords;
import com.modulo.swe.EnclaveRecords.Table;
import com.modulo.swe.SweGovernanceService;
import com.modulo.swe.SweProblem;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;

/** Records of hardware systems: blocks, tool reports, bench runs, errata, FMEA, fabrication schedule and instruments. */
@Service
public class HwGovernanceService implements PraxisStartCheck {
  static final String AIRGAP = "pdk_nda_airgap";
  static final Table SYSTEMS = new Table("hw_systems", "system_id", null, "name repo revision target start_on:DATE promised_on:DATE", UPDATED);
  static final Table BLOCKS = new Table("hw_pbs_blocks", "block_id", "system_id", "parent_id:UUID code name block_kind stage_gate voltage_domain clock_domain "
      + "rdl_or_sheet_path pin_budget:INT address_base:LONG address_size:LONG clauses_json:JSON tpm_budgets_json:JSON", UPDATED);
  static final Table RUNS = new Table("hw_bench_runs", "run_id", "system_id", "revision serial steps_json:JSON notes", UPDATED);
  static final Table ERRATA = new Table("hw_revision_errata", "erratum_id", "system_id",
      "board found_in_rev target_fix_rev severity title bench_bodge_notes fix_verified_in_cad:BOOL linked_bench_run_id:UUID", UPDATED);
  static final Table DFMEA = new Table("hw_dfmea_items", "dfmea_id", "system_id", "block_id:UUID failure_mode failure_effect severity_1_10:INT occurrence_1_10:INT "
      + "detection_1_10:INT design_mitigation verification_test_ref status", UPDATED);
  static final Table TASKS = new Table("hw_tasks", "task_id", "system_id", "title task_kind optimistic_days:NUMBER likely_days:NUMBER pessimistic_days:NUMBER done_on:DATE", UPDATED);
  static final Table TASK_LINKS = new Table("hw_task_links", "link_id", "system_id", "predecessor_id:UUID successor_id:UUID relation_type lag_days:NUMBER", "");
  /** Kept in the tables of the software workbench, with the system as their scope. */
  private static final Set<String> REGISTERS = Set.of("raid", "daci", "postmortems", "baselines", "traces");
  static final Table REVIEWS = new Table("hw_gate_reviews", "review_id", "system_id", "gate", "");
  private static final Table EVIDENCE = new Table("hw_evidence", "evidence_id", "system_id", "name", "");
  private static final Table INSTRUMENTS = new Table("hw_instruments", "instrument_id", null, "name kind serial interval_days:INT notes", UPDATED);
  private static final Table CHECKS = new Table("hw_instrument_checks", "check_id", null, "instrument_id:UUID checked_on:DATE kind passed:BOOL note", "");
  /** What the browser may write as it is. Reports and gate reviews have rules of their own. */
  private static final Map<String, Table> RECORDS = Map.of("blocks", BLOCKS, "runs", RUNS, "errata", ERRATA, "dfmea", DFMEA, "tasks", TASKS, "links", TASK_LINKS,
      "instruments", INSTRUMENTS, "checks", CHECKS);
  private static final int MOST_REPORT = 24 << 20;
  private static final int MOST_SUMMARY = 4 << 20;
  private static final Pattern REVISION = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,15}");
  /** After the Gerber freeze, the board of that revision is what was sent to the fab. */
  private static final Set<String> FROZEN = Set.of("erc", "drc", "netlist", "bom");
  private static final String DETAILS = "channels modules registers constants shared lines violations findings properties";

  private final JdbcTemplate jdbc;
  private final EnclaveRecords records;
  private final HwReports reports;
  private final ObjectMapper json;

  public HwGovernanceService(JdbcTemplate jdbc, PlatformTransactionManager transactions, ObjectMapper json) {
    this.jdbc = jdbc;
    this.records = new EnclaveRecords(jdbc, transactions, json);
    this.reports = new HwReports(json);
    this.json = json;
  }

  /** The name under which RAID, DACI, 8D reports, baselines and traces of a system are kept in the tables of V63. */
  static String register(UUID system) {
    return "hw:" + system;
  }

  EnclaveRecords records() {
    return records;
  }

  // ------------------------------------------------------------------- board

  public ObjectNode board(long owner, String enclave, UUID system) {
    return records.inside(enclave, () -> {
      ObjectNode board = json.createObjectNode();
      board.set("systems", records.rows(SYSTEMS, owner, enclave, null, "name"));
      board.set("instruments", records.rows(INSTRUMENTS, owner, enclave, null, "name"));
      board.set("checks", records.rows(CHECKS, owner, enclave, null, "checked_on desc"));
      if (system == null) return board;
      system(owner, enclave, system);
      board.set("blocks", records.rows(BLOCKS, owner, enclave, system, "code"));
      board.set("runs", records.rows(RUNS, owner, enclave, system, "started_at desc"));
      board.set("errata", records.rows(ERRATA, owner, enclave, system, "found_in_rev, title"));
      board.set("dfmea", records.rows(DFMEA, owner, enclave, system, "rpn_score desc"));
      board.set("tasks", records.rows(TASKS, owner, enclave, system, "title"));
      board.set("links", records.rows(TASK_LINKS, owner, enclave, system, "link_id"));
      board.set("reviews", records.rows(REVIEWS, owner, enclave, system, "decided_at"));
      // Long lists of a report come with the report itself.
      board.set("evidence", records.array(jdbc.queryForList("select (to_jsonb(t) - 'owner_id' - 'custody_tier' || jsonb_build_object('summary', t.summary - string_to_array('"
          + DETAILS + "', ' ')))::text from hw_evidence t where owner_id=? and custody_tier=? and system_id=? order by created_at desc limit 500", String.class, owner, enclave, system)));
      for (String register : List.of("raid", "daci", "postmortems")) {
        board.set(register, records.rows(SweGovernanceService.register(register), owner, enclave, register(system), "updated_at desc"));
      }
      board.set("baselines", records.rows(SweGovernanceService.register("baselines"), owner, enclave, register(system), "created_at desc"));
      board.set("rollup", rollup(owner, enclave, system, null));
      return board;
    });
  }

  /** @param revision of the measurements, or null for the one the system is at */
  ArrayNode rollup(long owner, String enclave, UUID system, String revision) {
    String at = revision != null ? revision : records.one(SYSTEMS, owner, system).path("revision").asText();
    ArrayNode reports = records.array(jdbc.queryForList("select distinct on (block_id, kind, name) to_jsonb(t)::text from hw_evidence t where owner_id=? and custody_tier=? and system_id=? "
        + "and revision=? and block_id is not null and kind in ('timing', 'physics', 'physical') order by block_id, kind, name, created_at desc", String.class, owner, enclave, system, at));
    return HwBudgets.rollup(json, records.rows(BLOCKS, owner, enclave, system, "code"), reports);
  }

  JsonNode system(long owner, String enclave, UUID id) {
    JsonNode one = records.one(SYSTEMS, owner, id);
    if (!one.path("custody_tier").asText().equals(enclave)) throw new SweProblem(404, "not_found");
    return one;
  }

  // ----------------------------------------------------------------- records

  public JsonNode saveSystem(long owner, String enclave, UUID id, JsonNode body) {
    return records.inside(enclave, () -> {
      records.save(SYSTEMS, owner, enclave, null, id, body, Map.of());
      return records.one(SYSTEMS, owner, id);
    });
  }

  public void deleteSystem(long owner, String enclave, UUID id) {
    records.inside(enclave, () -> {
      records.delete(SYSTEMS, owner, enclave, id);
      for (String table : List.of("swe_schedule_baselines", "swe_raid_register", "swe_daci_matrix", "swe_postmortems", "swe_requirement_traces")) {
        jdbc.update("delete from " + table + " where owner_id=? and custody_tier=? and repo=?", owner, enclave, register(id));
      }
      return null;
    });
  }

  private static Table table(String name) {
    Table table = RECORDS.get(name);
    if (table == null) throw new SweProblem(404, "not_found");
    return table;
  }

  /** @param system the system of the record, or null for instruments and their checks */
  public JsonNode save(long owner, String enclave, UUID system, String name, UUID id, JsonNode body) {
    if (REGISTERS.contains(name)) {
      if (system == null) throw new SweProblem(400, "no_system");
      return records.inside(enclave, () -> {
        system(owner, enclave, system);
        return SweGovernanceService.writeRegister(records, jdbc, owner, enclave, register(system), name, id, body);
      });
    }
    Table table = table(name);
    if (table.scope() != null && system == null) throw new SweProblem(400, "no_system");
    return records.inside(enclave, () -> {
      records.lock(owner);
      if (table.scope() != null) system(owner, enclave, system);
      JsonNode written = table == RUNS ? judged(body) : body;
      records.save(table, owner, enclave, system, id, written, Map.of());
      if (table == RUNS && written.has("steps_json")) jdbc.update("update hw_bench_runs set result=? where run_id=? and owner_id=?", result(written.path("steps_json")), id, owner);
      if (table == BLOCKS && records.cyclic("select parent_id from hw_pbs_blocks where block_id = c.id", id)) throw new SweProblem(409, "parent_cycle");
      if (table == TASK_LINKS) {
        UUID from = UUID.fromString(records.one(TASK_LINKS, owner, id).path("predecessor_id").asText());
        if (records.cyclic("select successor_id from hw_task_links where predecessor_id = c.id", from)) throw new SweProblem(409, "schedule_cycle");
      }
      return records.one(table, owner, id);
    });
  }

  public void delete(long owner, String enclave, String name, UUID id) {
    Table table = name.equals("evidence") ? EVIDENCE : REGISTERS.contains(name) ? SweGovernanceService.register(name) : table(name);
    records.inside(enclave, () -> {
      if (table == EVIDENCE) refuseFrozen(owner, enclave, records.one(EVIDENCE, owner, id));
      records.delete(table, owner, enclave, id);
      return null;
    });
  }

  // -------------------------------------------------------------- bench runs

  /** The same record with the outcome of each step as the numbers give it, whatever the browser says about it. */
  JsonNode judged(JsonNode body) {
    if (!body.path("steps_json").isArray()) return body;
    ObjectNode copy = body.deepCopy();
    for (JsonNode step : copy.path("steps_json")) {
      if (!step.isObject()) throw EnclaveRecords.invalid("steps_json");
      ((ObjectNode) step).put("outcome", outcome(step));
    }
    return copy;
  }

  static String outcome(JsonNode step) {
    if (step.path("expected").isNumber()) {
      if (!step.path("observed").isNumber()) return "open";
      double wanted = step.path("expected").asDouble();
      double seen = step.path("observed").asDouble();
      double slack = Math.abs(wanted) * Math.max(0, step.path("tolerance_pct").asDouble()) / 100;
      // 3.30 V ± 3 % includes 3.399 V, which a sum of doubles would miss by the last bit.
      double hair = 1e-9 * Math.max(1, Math.abs(wanted));
      boolean ok = switch (step.path("limit").asText("around")) {
        case "at_most" -> seen <= wanted + hair;
        case "at_least" -> seen >= wanted - hair;
        default -> Math.abs(seen - wanted) <= slack + hair;
      };
      return ok ? "pass" : "fail";
    }
    String seen = step.path("observed_text").asText("").trim();
    if (seen.isEmpty()) return "open";
    return seen.replaceAll("[\\s_]", "").equalsIgnoreCase(step.path("expected_text").asText("").replaceAll("[\\s_]", "")) ? "pass" : "fail";
  }

  static String result(JsonNode steps) {
    boolean open = steps.isEmpty();
    for (JsonNode step : steps) {
      if (step.path("outcome").asText().equals("fail")) return "fail";
      open |= !step.path("outcome").asText().equals("pass");
    }
    return open ? "open" : "pass";
  }

  // ---------------------------------------------------------------- evidence

  /** Reads what a tool wrote. The result comes from the content, so nobody can call a report good. */
  public JsonNode upload(long owner, String enclave, UUID system, UUID block, String revision, String kind, String name, byte[] content) {
    if (!EnclaveRecords.ENCLAVES.contains(enclave)) throw new SweProblem(400, "unknown_enclave");
    if (content == null || content.length == 0) throw HwReports.unreadable("empty");
    if (content.length > MOST_REPORT) throw new SweProblem(413, "report_too_large");
    if (!REVISION.matcher(revision).matches()) throw EnclaveRecords.invalid("revision");
    if (name.isBlank() || name.length() > 300) throw EnclaveRecords.invalid("name");
    records.inside(enclave, () -> system(owner, enclave, system));
    HwReports.Report report = reports.read(kind, name, content);
    String summary = report.summary().toString();
    if (summary.length() > MOST_SUMMARY) throw new SweProblem(413, "report_too_large");
    if (summary.contains("\\u0000")) throw HwReports.unreadable("not_text");
    UUID id = UUID.randomUUID();
    return records.inside(enclave, () -> {
      records.lock(owner);
      system(owner, enclave, system);
      refuseFrozen(owner, enclave, json.createObjectNode().put("system_id", system.toString()).put("revision", revision).put("kind", kind));
      if (block != null && !records.one(BLOCKS, owner, block).path("system_id").asText().equals(system.toString())) throw new SweProblem(404, "not_found");
      jdbc.update("insert into hw_evidence(evidence_id, owner_id, custody_tier, system_id, block_id, revision, kind, name, sha256, tool, result, summary) "
              + "values (?,?,?,?,?,?,?,?,?,?,?,?::jsonb)", id, owner, enclave, system, block, revision, kind, name.trim(), HwRegisters.sha256(content), report.tool(), report.result(), summary);
      return records.one(EVIDENCE, owner, id);
    });
  }

  private void refuseFrozen(long owner, String enclave, JsonNode evidence) {
    if (!FROZEN.contains(evidence.path("kind").asText())) return;
    if (Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from hw_gate_reviews where owner_id=? and custody_tier=? and system_id=?::uuid and revision=? and gate='GERBER_FREEZE')",
        Boolean.class, owner, enclave, evidence.path("system_id").asText(), evidence.path("revision").asText()))) throw new SweProblem(409, "revision_frozen");
  }

  public JsonNode evidence(long owner, String enclave, UUID id) {
    return records.inside(enclave, () -> records.one(EVIDENCE, owner, id));
  }

  /** The newest report of each name, with everything in it. */
  ArrayNode latest(long owner, String enclave, UUID system, String kind) {
    return records.array(jdbc.queryForList("select distinct on (name) (to_jsonb(t) - 'owner_id' - 'custody_tier')::text from hw_evidence t "
        + "where owner_id=? and custody_tier=? and system_id=? and kind=? order by name, created_at desc", String.class, owner, enclave, system, kind));
  }

  // ----------------------------------------------------------------- custody

  private static final Pattern RUN = Pattern.compile("task:hw:([^:]*):.*");

  /** Work on a system runs in the enclave of the system, and work under a PDK agreement only where the harness keeps cloud models out. */
  @Override
  public void check(long owner, String idempotencyKey, String enclave, String executor) {
    boolean contained = "harness".equals(executor);
    if (AIRGAP.equals(enclave) && !contained) throw denied(executor);
    Matcher run = RUN.matcher(idempotencyKey);
    if (!run.matches()) return;
    String found;
    try {
      UUID id = UUID.fromString(run.group(1));
      found = jdbc.queryForList("select custody_tier from hw_pbs_blocks where owner_id=? and block_id=? union all select custody_tier from hw_systems where owner_id=? and system_id=?",
          String.class, owner, id, owner, id).stream().findFirst().orElse(null);
    } catch (IllegalArgumentException wrong) {
      found = null;
    }
    if (found == null) throw new SweProblem(404, "not_found");
    if (found.equals(enclave)) return;
    throw found.equals(AIRGAP) ? denied(executor) : new SweProblem(409, "wrong_enclave");
  }

  private static SweProblem denied(String executor) {
    Map<String, Object> details = new LinkedHashMap<>();
    details.put("enclave", AIRGAP);
    details.put("executor", executor);
    return new SweProblem(409, "CUSTODY_EGRESS_DENIED", details);
  }
}
