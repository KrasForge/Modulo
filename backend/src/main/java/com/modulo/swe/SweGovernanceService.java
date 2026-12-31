package com.modulo.swe;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisStartCheck;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.UUID;
import java.util.function.Supplier;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.dao.DuplicateKeyException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Records and rules of the workbench "Software Engineering". Everything belongs to one user, one enclave and one repository. */
@Service
public class SweGovernanceService implements PraxisStartCheck {
  static final Set<String> ENCLAVES = Set.of("personal_vault", "internal_eng", "engagement_airgap", "pdk_nda_airgap");
  static final List<String> STAGES = List.of("framing", "ready", "in_progress", "verifying", "arbitration", "merged");
  static final Map<String, Integer> WIP = Map.of("in_progress", 3, "verifying", 4);
  /** From here on, a package is understood well enough to be built. */
  static final int CREST = 50;
  private static final int MOST_JSON = 64 << 10;
  private static final int MOST_TEXT = 8_000;

  private enum Kind { TEXT, INT, BOOL, JSON, DATE, UUID }

  /** A table, and the columns that the browser may write. */
  private record Table(String name, String id, Map<String, Kind> columns) {}

  private static final Table PACKAGES = new Table("swe_wbs_packages", "package_id", columns(
      "mission_id parent_id:UUID wbs_code title pbs_component_ref story_backbone_step release_slice preconditions out_of_scope design_note "
          + "open_questions:JSON acceptance_ears_json:JSON hill_position_pct:INT wsjf_business_value:INT wsjf_time_criticality:INT "
          + "wsjf_risk_reduction:INT pert_optimistic_min:INT pert_likely_min:INT pert_pessimistic_min:INT resource expedite:BOOL "
          + "milestone:BOOL change_capsule_id pr_number:INT"));
  private static final Table LINKS = new Table("swe_pdm_links", "link_id",
      columns("predecessor_id:UUID successor_id:UUID relation_type lag_minutes:INT"));
  private static final Map<String, Table> REGISTERS = Map.of(
      "baselines", new Table("swe_schedule_baselines", "baseline_id", columns("label snapshot_json:JSON")),
      "raid", new Table("swe_raid_register", "raid_id",
          columns("raid_kind title likelihood_1_5:INT impact_1_5:INT mitigation_or_test owner_daci_driver due_at:DATE status")),
      "daci", new Table("swe_daci_matrix", "daci_id", columns("topic driver contributors:JSON informed:JSON")),
      "postmortems", new Table("swe_postmortems", "postmortem_id",
          columns("kind title occurred_on:DATE source_ref whys:JSON causes:JSON regression_rule status")),
      "traces", new Table("swe_requirement_traces", "trace_id", columns("requirement_key design_ref code_refs:JSON test_refs:JSON")));

  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final SweGitHub github;
  private final ObjectMapper json;

  public SweGovernanceService(JdbcTemplate jdbc, PlatformTransactionManager transactions, SweGitHub github, ObjectMapper json) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(transactions);
    this.github = github;
    this.json = json;
  }

  private static Map<String, Kind> columns(String list) {
    Map<String, Kind> found = new LinkedHashMap<>();
    for (String column : list.split(" ")) {
      String[] parts = column.split(":");
      found.put(parts[0], parts.length == 1 ? Kind.TEXT : Kind.valueOf(parts[1]));
    }
    return found;
  }

  /** Runs in one transaction in which the policies of the database show this enclave only. */
  private <T> T inside(String enclave, Supplier<T> work) {
    if (!ENCLAVES.contains(enclave)) throw new SweProblem(400, "unknown_enclave");
    return transaction.execute(status -> {
      jdbc.queryForObject("select set_config('modulo.active_enclave', ?, true)", String.class, enclave);
      return work.get();
    });
  }

  // ------------------------------------------------------------------- board

  public ObjectNode board(long owner, String enclave, String repo) {
    if (repo != null) SweGitHub.repo(repo);
    return inside(enclave, () -> {
      ObjectNode board = json.createObjectNode();
      board.set("repos", json.valueToTree(jdbc.queryForList(
          "select distinct repo from swe_wbs_packages where owner_id=? and custody_tier=? order by 1", String.class, owner, enclave)));
      board.set("wip", json.valueToTree(WIP));
      if (repo == null) return board;
      board.set("packages", rows(PACKAGES, owner, enclave, repo, "string_to_array(wbs_code, '.')::int[]"));
      board.set("links", rows(LINKS, owner, enclave, repo, "link_id"));
      board.set("baselines", rows(REGISTERS.get("baselines"), owner, enclave, repo, "created_at desc"));
      board.set("raid", rows(REGISTERS.get("raid"), owner, enclave, repo, "updated_at desc"));
      board.set("daci", rows(REGISTERS.get("daci"), owner, enclave, repo, "topic"));
      board.set("postmortems", rows(REGISTERS.get("postmortems"), owner, enclave, repo, "occurred_on desc"));
      board.set("transitions", array(jdbc.queryForList(
          "select (to_jsonb(t) - 'owner_id' - 'custody_tier')::text from swe_package_transitions t join swe_wbs_packages p using (package_id) "
              + "where t.owner_id=? and t.custody_tier=? and p.repo=? order by t.at, t.transition_id", String.class, owner, enclave, repo)));
      return board;
    });
  }

  private ArrayNode rows(Table table, long owner, String enclave, String repo, String order) {
    return array(jdbc.queryForList("select (to_jsonb(t) - 'owner_id' - 'custody_tier')::text from " + table.name()
        + " t where owner_id=? and custody_tier=? and repo=? order by " + order, String.class, owner, enclave, repo));
  }

  private ArrayNode array(List<String> rows) {
    ArrayNode found = json.createArrayNode();
    rows.forEach(row -> found.add(read(row)));
    return found;
  }

  private JsonNode read(String text) {
    try {
      return json.readTree(text);
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }

  private JsonNode one(Table table, long owner, UUID id) {
    List<String> found = jdbc.queryForList("select (to_jsonb(t) - 'owner_id')::text from " + table.name() + " t where owner_id=? and " + table.id() + "=?",
        String.class, owner, id);
    if (found.isEmpty()) throw new SweProblem(404, "not_found");
    return read(found.get(0));
  }

  // ----------------------------------------------------------------- records

  public JsonNode savePackage(long owner, String enclave, String repo, UUID id, JsonNode body) {
    if (body.has("status")) throw new SweProblem(400, "use_move_for_status");
    return inside(enclave, () -> {
      lock(owner);
      boolean fresh = save(PACKAGES, owner, enclave, repo, id, body);
      if (fresh) transition(owner, enclave, id, null, "framing", null);
      if (cyclic("select parent_id from swe_wbs_packages where package_id = c.id", id)) throw new SweProblem(409, "parent_cycle");
      JsonNode saved = one(PACKAGES, owner, id);
      if (saved.path("hill_position_pct").asInt() >= CREST && !understood(saved)) {
        if (body.has("hill_position_pct")) throw uphill(saved);
        // A new question sends a package back over the crest.
        jdbc.update("update swe_wbs_packages set hill_position_pct=? where package_id=? and owner_id=?", CREST - 5, id, owner);
      }
      return one(PACKAGES, owner, id);
    });
  }

  public JsonNode saveLink(long owner, String enclave, String repo, UUID id, JsonNode body) {
    return inside(enclave, () -> {
      lock(owner);
      save(LINKS, owner, enclave, repo, id, body);
      UUID from = UUID.fromString(one(LINKS, owner, id).path("predecessor_id").asText());
      if (cyclic("select successor_id from swe_pdm_links where predecessor_id = c.id", from)) throw new SweProblem(409, "schedule_cycle");
      return one(LINKS, owner, id);
    });
  }

  public JsonNode saveRegister(long owner, String enclave, String repo, String register, UUID id, JsonNode body) {
    Table table = register(register);
    if (register.equals("daci")) onlyTheHumanApproves(body);
    return inside(enclave, () -> {
      if (register.equals("daci")) save(table, owner, enclave, repo, id, body, Map.of("approver_id", owner));
      else save(table, owner, enclave, repo, id, body);
      if (register.equals("raid")) {
        jdbc.update("update swe_raid_register set history = history || jsonb_build_object('at', clock_timestamp(), 'exposure', "
            + "case when status='open' then coalesce(likelihood_1_5 * impact_1_5, 0) else 0 end) where raid_id=? and owner_id=?", id, owner);
      }
      return one(table, owner, id);
    });
  }

  /** The schema has no place for a second approver or an agent. A request that names one is refused, not silently corrected. */
  private static void onlyTheHumanApproves(JsonNode body) {
    for (String name : List.of("approver", "approvers", "approver_id", "approver_kind")) {
      if (body.has(name) && !"human".equals(body.path(name).asText())) throw new SweProblem(422, "single_human_approver");
    }
  }

  public void delete(long owner, String enclave, String register, UUID id) {
    Table table = register.equals("packages") ? PACKAGES : register.equals("links") ? LINKS : register(register);
    inside(enclave, () -> {
      if (jdbc.update("delete from " + table.name() + " where owner_id=? and custody_tier=? and " + table.id() + "=?", owner, enclave, id) == 0) {
        throw new SweProblem(404, "not_found");
      }
      return null;
    });
  }

  private static Table register(String name) {
    Table table = REGISTERS.get(name);
    if (table == null) throw new SweProblem(404, "not_found");
    return table;
  }

  private void lock(long owner) {
    jdbc.query("select pg_advisory_xact_lock(hashtext('swe'), ?::int)", row -> { }, (int) (owner % Integer.MAX_VALUE));
  }

  private boolean cyclic(String next, UUID from) {
    return Boolean.TRUE.equals(jdbc.queryForObject("with recursive c(id, first) as (select ?::uuid, true union select n.id, false from c cross join lateral ("
        + next + ") n(id) where n.id is not null) select exists(select 1 from c where id = ? and not first)", Boolean.class, from, from));
  }

  private boolean save(Table table, long owner, String enclave, String repo, UUID id, JsonNode body) {
    return save(table, owner, enclave, repo, id, body, Map.of());
  }

  /** Writes the columns that the body names. True when the row is new. */
  private boolean save(Table table, long owner, String enclave, String repo, UUID id, JsonNode body, Map<String, Object> fixed) {
    SweGitHub.repo(repo);
    if (!body.isObject()) throw new SweProblem(400, "invalid_record");
    Map<String, Object> values = new LinkedHashMap<>();
    List<String> holders = new ArrayList<>();
    table.columns().forEach((column, kind) -> {
      if (!body.has(column)) return;
      values.put(column, value(column, kind, body.get(column)));
      holders.add(kind == Kind.JSON ? "?::jsonb" : "?");
    });
    boolean exists = Boolean.TRUE.equals(jdbc.queryForObject("select exists(select 1 from " + table.name() + " where owner_id=? and custody_tier=? and repo=? and "
        + table.id() + "=?)", Boolean.class, owner, enclave, repo, id));
    try {
      if (exists) {
        if (values.isEmpty()) return false;
        List<String> sets = new ArrayList<>();
        int i = 0;
        for (String column : values.keySet()) sets.add(column + "=" + holders.get(i++));
        if (table == PACKAGES) sets.add("revision=revision+1");
        if (table == PACKAGES || Set.of("swe_raid_register", "swe_daci_matrix", "swe_postmortems").contains(table.name())) sets.add("updated_at=clock_timestamp()");
        List<Object> arguments = new ArrayList<>(values.values());
        arguments.add(owner);
        arguments.add(id);
        jdbc.update("update " + table.name() + " set " + String.join(",", sets) + " where owner_id=? and " + table.id() + "=?", arguments.toArray());
        return false;
      }
      List<String> names = new ArrayList<>(List.of(table.id(), "owner_id", "custody_tier", "repo"));
      List<Object> arguments = new ArrayList<>(List.of(id, owner, enclave, repo));
      List<String> marks = new ArrayList<>(List.of("?", "?", "?", "?"));
      fixed.forEach((name, value) -> {
        names.add(name);
        arguments.add(value);
        marks.add("?");
      });
      names.addAll(values.keySet());
      arguments.addAll(values.values());
      marks.addAll(holders);
      jdbc.update("insert into " + table.name() + "(" + String.join(",", names) + ") values (" + String.join(",", marks) + ")", arguments.toArray());
      return true;
    } catch (DataIntegrityViolationException refused) {
      Matcher constraint = Pattern.compile("constraint \"(\\w+)\"").matcher(String.valueOf(refused.getMostSpecificCause().getMessage()));
      String name = constraint.find() ? constraint.group(1) : "";
      // The identifier exists, but not here: another user, enclave or repository has it.
      if (refused instanceof DuplicateKeyException && name.endsWith("_pkey")) throw new SweProblem(404, "not_found");
      throw new SweProblem(422, "invalid_record", Map.of("rule", name));
    }
  }

  private Object value(String column, Kind kind, JsonNode value) {
    if (value.isNull()) return null;
    try {
      return switch (kind) {
        case TEXT -> {
          if (!value.isTextual() || value.asText().length() > MOST_TEXT || value.asText().indexOf(0) >= 0) throw invalid(column);
          yield value.asText().isBlank() && Set.of("mission_id", "change_capsule_id").contains(column) ? null : value.asText().trim();
        }
        case INT -> {
          if (!value.isIntegralNumber() || !value.canConvertToInt()) throw invalid(column);
          yield value.asInt();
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

  private static SweProblem invalid(String column) {
    return new SweProblem(422, "invalid_record", Map.of("rule", column));
  }

  // -------------------------------------------------------------------- hill

  static boolean understood(JsonNode one) {
    return one.path("open_questions").isEmpty() && !one.path("acceptance_ears_json").isEmpty();
  }

  private static SweProblem uphill(JsonNode one) {
    List<String> missing = new ArrayList<>();
    if (one.path("acceptance_ears_json").isEmpty()) missing.add("no_acceptance_clause");
    if (!one.path("open_questions").isEmpty()) missing.add("open_questions");
    if (one.path("hill_position_pct").asInt() < CREST) missing.add("hill_below_crest");
    return new SweProblem(409, "package_is_uphill", Map.of("missing", missing));
  }

  private static final Pattern RUN = Pattern.compile("task:(swe|swe-plan):([^:]*):.*");

  /** An agent may build only what is understood, and only in the enclave of the package. To plan or research is always allowed. */
  @Override
  public void check(long owner, String idempotencyKey, String enclave) {
    Matcher run = RUN.matcher(idempotencyKey);
    if (!run.matches()) return;
    UUID id;
    try {
      id = UUID.fromString(run.group(2));
    } catch (IllegalArgumentException wrong) {
      throw new SweProblem(404, "not_found");
    }
    JsonNode one = one(PACKAGES, owner, id);
    if (!one.path("custody_tier").asText().equals(enclave)) throw new SweProblem(409, "wrong_enclave");
    if (run.group(1).equals("swe") && (one.path("hill_position_pct").asInt() < CREST || !understood(one))) throw uphill(one);
  }

  // ------------------------------------------------------------------ kanban

  /** What a package lacks for each stage between where it is and where it should go. */
  List<String> unmet(JsonNode one, String to, String enclave) {
    int from = STAGES.indexOf(one.path("status").asText());
    int until = STAGES.indexOf(to);
    Set<String> unmet = new TreeSet<>();
    if (from < 1 && until >= 1 && (one.path("hill_position_pct").asInt() < CREST || !understood(one))) unmet.add("spec_not_anchored");
    if (from < 3 && until >= 3 && !one.hasNonNull("pr_number")) unmet.add("no_pull_request");
    if (until >= 4) {
      if (!one.hasNonNull("pr_number")) unmet.add("no_pull_request");
      else if (!enclave.equals("internal_eng")) unmet.add("repository_not_read");
      else unmet.addAll(unmetOnGitHub(one, from, until));
    }
    return List.copyOf(unmet);
  }

  private Set<String> unmetOnGitHub(JsonNode one, int from, int until) {
    Set<String> unmet = new TreeSet<>();
    String repo = one.path("repo").asText();
    try {
      JsonNode pull = github.pull(repo, one.path("pr_number").asInt());
      if (from < 4) {
        Map<String, String> checks = github.checks(repo, pull.path("head").path("sha").asText());
        if (checks.isEmpty()) unmet.add("no_checks");
        checks.forEach((name, state) -> {
          if (!state.equals("success")) unmet.add("check:" + name);
        });
      }
      if (until >= 5 && !pull.path("merged").asBoolean()) unmet.add("not_merged");
    } catch (SweProblem unreadable) {
      unmet.add(unreadable.getMessage());
    }
    return unmet;
  }

  public JsonNode move(long owner, String enclave, UUID id, String to, String reason) {
    if (!STAGES.contains(to)) throw new SweProblem(400, "unknown_stage");
    JsonNode before = inside(enclave, () -> one(PACKAGES, owner, id));
    String from = before.path("status").asText();
    // GitHub is asked outside of the transaction, so a slow answer holds no connection.
    List<String> unmet = new ArrayList<>(STAGES.indexOf(to) > STAGES.indexOf(from) ? unmet(before, to, enclave) : List.of());
    String why = reason == null || reason.isBlank() ? null : reason.trim().substring(0, Math.min(500, reason.trim().length()));
    return inside(enclave, () -> {
      lock(owner);
      JsonNode now = one(PACKAGES, owner, id);
      if (now.path("revision").asLong() != before.path("revision").asLong()) throw new SweProblem(409, "changed_meanwhile");
      if (from.equals(to)) return now;
      Integer limit = WIP.get(to);
      Integer there = jdbc.queryForObject("select count(*) from swe_wbs_packages where owner_id=? and custody_tier=? and repo=? and status=?",
          Integer.class, owner, enclave, now.path("repo").asText(), to);
      if (limit != null && there != null && there >= limit) unmet.add("wip_limit");
      if (!unmet.isEmpty() && why == null) throw new SweProblem(409, "exit_criteria_unmet", Map.of("unmet", unmet));
      jdbc.update("update swe_wbs_packages set status=?, revision=revision+1, updated_at=clock_timestamp(), "
          + "hill_position_pct=case when ?='merged' then 100 else hill_position_pct end where package_id=? and owner_id=?", to, to, id, owner);
      transition(owner, enclave, id, from, to, unmet.isEmpty() ? null : why + " (" + String.join(", ", unmet) + ")");
      return one(PACKAGES, owner, id);
    });
  }

  private void transition(long owner, String enclave, UUID id, String from, String to, String reason) {
    jdbc.update("insert into swe_package_transitions(owner_id, custody_tier, package_id, from_status, to_status, override_reason) values (?,?,?,?,?,?)",
        owner, enclave, id, from, to, reason);
  }

  // -------------------------------------------------------------- repository

  /** GitHub learns the name of the repository. For work under custody that is already too much. */
  private static void mayAsk(String enclave) {
    if (!ENCLAVES.contains(enclave)) throw new SweProblem(400, "unknown_enclave");
    if (!enclave.equals("internal_eng")) throw new SweProblem(409, "enclave_is_offline");
  }

  public JsonNode delivery(String enclave, String repo) {
    mayAsk(enclave);
    return github.delivery(repo);
  }

  public Map<String, String> checks(String enclave, String repo, String sha) {
    mayAsk(enclave);
    return github.checks(repo, sha);
  }

  SweSource.Graph modules(String enclave, String repo, String prefix) {
    mayAsk(enclave);
    if (prefix.length() > 300) throw new SweProblem(400, "invalid_record");
    return SweSource.graph(github.source(repo), prefix.isEmpty() || prefix.endsWith("/") ? prefix : prefix + "/");
  }

  // --------------------------------------------------------------------- RTM

  /**
   * Every requirement with what implements and tests it. References come from the files that name the requirement and from the user.
   * A confirmed row keeps the digest of its clause and of each reference; another digest today is a drift.
   */
  public ObjectNode rtm(long owner, String enclave, String repo) {
    SweGitHub.repo(repo);
    SweGitHub.Source source = null;
    String problem = null;
    try {
      mayAsk(enclave);
      source = github.source(repo);
    } catch (SweProblem unreadable) {
      problem = unreadable.getMessage();
    }
    ObjectNode said = json.createObjectNode();
    said.put("commit", source == null ? null : source.commit());
    said.put("source_problem", problem);
    ArrayNode rows = said.putArray("rows");
    SweGitHub.Source files = source;
    inside(enclave, () -> {
      requirements(owner, enclave, repo, files).values().forEach(rows::add);
      return null;
    });
    return said;
  }

  private Map<String, ObjectNode> requirements(long owner, String enclave, String repo, SweGitHub.Source source) {
    Map<String, ObjectNode> rows = new LinkedHashMap<>();
    if (source != null) {
      for (SweSource.Clause clause : SweSource.clauses(source.files())) {
        rows.put(clause.key(), json.createObjectNode().put("key", clause.key()).put("text", clause.text()).put("source", "repository"));
      }
    }
    for (JsonNode one : rows(PACKAGES, owner, enclave, repo, "string_to_array(wbs_code, '.')::int[]")) {
      String change = one.hasNonNull("change_capsule_id") ? one.path("change_capsule_id").asText() : "wbs-" + one.path("wbs_code").asText();
      for (JsonNode clause : one.path("acceptance_ears_json")) {
        String key = change + "/" + clause.path("id").asText();
        rows.computeIfAbsent(key, k -> json.createObjectNode().put("key", k).put("text", clause.path("text").asText()).put("source", "package"))
            .put("package_id", one.path("package_id").asText()).put("design", one.path("design_note").asText());
      }
    }
    Map<String, JsonNode> traces = new LinkedHashMap<>();
    rows(REGISTERS.get("traces"), owner, enclave, repo, "requirement_key").forEach(trace -> traces.put(trace.path("requirement_key").asText(), trace));
    rows.forEach((key, row) -> judge(row, traces.get(key), source));
    return rows;
  }

  private void judge(ObjectNode row, JsonNode trace, SweGitHub.Source source) {
    Set<String> code = new TreeSet<>();
    Set<String> tests = new TreeSet<>();
    if (trace != null) {
      trace.path("code_refs").forEach(one -> code.add(one.asText()));
      trace.path("test_refs").forEach(one -> tests.add(one.asText()));
      row.put("trace_id", trace.path("trace_id").asText());
      if (!trace.path("design_ref").asText().isEmpty()) row.put("design", trace.path("design_ref").asText());
      for (String name : List.of("verified_at", "verified_commit", "verified_checks", "verified_note")) row.set(name, trace.path(name));
    }
    if (source != null) SweSource.mentions(source.files(), row.path("key").asText()).forEach(path -> (SweSource.isTest(path) ? tests : code).add(path));
    row.set("code", json.valueToTree(code));
    row.set("tests", json.valueToTree(tests));
    ArrayNode reasons = row.putArray("reasons");
    if (source == null) {
      row.put("status", "unknown");
      return;
    }
    JsonNode confirmed = trace == null ? json.nullNode() : trace.path("verified_digests");
    if (tests.isEmpty()) reasons.add("no_test");
    if (code.isEmpty()) reasons.add("no_code");
    if (!confirmed.isObject()) reasons.add("not_confirmed");
    if (!reasons.isEmpty()) {
      row.put("status", "unverified").put("code_name", "UNVERIFIED_REQUIREMENT");
      return;
    }
    Map<String, String> now = digests(row, source);
    Set<String> names = new TreeSet<>(now.keySet());
    confirmed.fieldNames().forEachRemaining(names::add);
    for (String name : names) if (!confirmed.path(name).asText("").equals(now.getOrDefault(name, ""))) reasons.add("changed:" + name);
    if (reasons.isEmpty()) row.put("status", "verified");
    else row.put("status", "drift").put("code_name", "ArtifactDrift");
  }

  private static Map<String, String> digests(JsonNode row, SweGitHub.Source source) {
    Map<String, String> found = new LinkedHashMap<>();
    found.put("clause", SweSource.sha256(row.path("text").asText()));
    for (String list : List.of("code", "tests")) {
      row.path(list).forEach(one -> found.put(one.asText(), SweSource.digest(source.files(), one.asText()).orElse("missing")));
    }
    return found;
  }

  /** The user confirms that the tests of a requirement passed for the code as it is on the default branch now. */
  public JsonNode confirm(long owner, String enclave, String repo, String key, String note) {
    mayAsk(enclave);
    SweGitHub.Source source = github.source(repo);
    ObjectNode row = inside(enclave, () -> requirements(owner, enclave, repo, source).get(key));
    if (row == null) throw new SweProblem(404, "not_found");
    if (row.path("code").isEmpty() || row.path("tests").isEmpty()) throw new SweProblem(409, "UNVERIFIED_REQUIREMENT", Map.of("reasons", row.path("reasons")));
    Map<String, String> digests = digests(row, source);
    List<String> missing = digests.entrySet().stream().filter(e -> e.getValue().equals("missing")).map(Map.Entry::getKey).toList();
    if (!missing.isEmpty()) throw new SweProblem(409, "reference_not_found", Map.of("missing", missing));
    Map<String, String> checks = github.checks(repo, source.commit());
    String state = checks.isEmpty() ? "none" : checks.containsValue("failure") ? "failure" : checks.containsValue("pending") ? "pending" : "success";
    String why = note == null || note.isBlank() ? null : note.trim().substring(0, Math.min(500, note.trim().length()));
    if (!state.equals("success") && why == null) throw new SweProblem(409, "checks_not_green", Map.of("checks", state));
    inside(enclave, () -> jdbc.update("insert into swe_requirement_traces(trace_id, owner_id, custody_tier, repo, requirement_key, verified_digests, verified_commit, "
        + "verified_checks, verified_note, verified_at) values (gen_random_uuid(),?,?,?,?,?::jsonb,?,?,?,clock_timestamp()) "
        + "on conflict (owner_id, custody_tier, repo, requirement_key) do update set verified_digests=excluded.verified_digests, verified_commit=excluded.verified_commit, "
        + "verified_checks=excluded.verified_checks, verified_note=excluded.verified_note, verified_at=excluded.verified_at",
        owner, enclave, repo, key, json.valueToTree(digests).toString(), source.commit(), state, why));
    return inside(enclave, () -> requirements(owner, enclave, repo, source).get(key));
  }

  /** The matrix for others. With a drift in it, it would claim something that is no longer true. */
  public ObjectNode export(long owner, String enclave, String repo) {
    ObjectNode matrix = rtm(owner, enclave, repo);
    if (matrix.path("commit").isNull()) throw new SweProblem(409, matrix.path("source_problem").asText());
    List<String> drifted = new ArrayList<>();
    matrix.path("rows").forEach(row -> {
      if (row.path("status").asText().equals("drift")) drifted.add(row.path("key").asText());
    });
    if (!drifted.isEmpty()) throw new SweProblem(409, "ArtifactDrift", Map.of("requirements", drifted));
    return matrix;
  }
}
