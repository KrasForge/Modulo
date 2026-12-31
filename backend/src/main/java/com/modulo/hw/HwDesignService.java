package com.modulo.hw;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.swe.EnclaveRecords;
import com.modulo.swe.SweGitHub;
import com.modulo.swe.SweGovernanceService;
import com.modulo.swe.SweProblem;
import com.modulo.swe.SweSource;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * What the design files say: hierarchy and clock domains of the RTL, register maps against the files generated from them, and which
 * requirement has a design and a proof. Files come from what the user uploaded, and for internal_eng also from the public repository.
 */
@Service
public class HwDesignService {
  private static final int MOST_FINDINGS = 1_000;

  private final JdbcTemplate jdbc;
  private final HwGovernanceService hardware;
  private final EnclaveRecords records;
  private final SweGitHub github;
  private final ObjectMapper json;

  public HwDesignService(JdbcTemplate jdbc, HwGovernanceService hardware, SweGitHub github, ObjectMapper json) {
    this.jdbc = jdbc;
    this.hardware = hardware;
    this.records = hardware.records();
    this.github = github;
    this.json = json;
  }

  /** @param problem why the repository was not read, or null */
  private record Files(String commit, Map<String, String> texts, String problem) {}

  /** The name of a repository leaves this server only from the enclave whose work is public anyway. */
  private Files files(long owner, String enclave, UUID system) {
    String repo = records.inside(enclave, () -> hardware.system(owner, enclave, system)).path("repo").asText();
    if (repo.isEmpty()) return new Files(null, Map.of(), "no_repository");
    if (!enclave.equals("internal_eng")) return new Files(null, Map.of(), "enclave_stays_inside");
    try {
      SweGitHub.Source source = github.source(repo);
      return new Files(source.commit(), source.files(), null);
    } catch (SweProblem unreadable) {
      return new Files(null, Map.of(), unreadable.getMessage());
    }
  }

  private ObjectNode said(Files files) {
    return json.createObjectNode().put("commit", files.commit()).put("source_problem", files.problem());
  }

  // --------------------------------------------------------------------- RTL

  public ObjectNode rtl(long owner, String enclave, UUID system, String top) {
    Files files = files(owner, enclave, system);
    Map<String, HwRtl.Source> sources = new TreeMap<>();
    files.texts().forEach((path, text) -> {
      if (!HwRtl.isRtl(path)) return;
      try {
        sources.put(path, HwRtl.read(path, text));
      } catch (SweProblem tooLarge) {
        // One generated netlist does not hide the rest of the design.
      }
    });
    // What was uploaded is newer than the repository.
    for (JsonNode one : records.inside(enclave, () -> hardware.latest(owner, enclave, system, "rtl"))) sources.put(one.path("name").asText(), source(one.path("summary")));
    List<HwRtl.Module> modules = sources.values().stream().flatMap(one -> one.modules().stream()).toList();
    ObjectNode said = said(files).put("files", sources.size()).put("modules", modules.size());
    said.set("matrix", json.valueToTree(HwRtl.matrix(modules, top == null || top.isBlank() ? null : top)));
    ArrayNode findings = said.putArray("findings");
    for (HwRtl.Module module : modules) {
      for (HwRtl.Finding one : module.findings()) if (findings.size() < MOST_FINDINGS) findings.add(((ObjectNode) json.valueToTree(one)).put("module", module.name()));
    }
    return said;
  }

  private HwRtl.Source source(JsonNode summary) {
    try {
      return json.treeToValue(summary, HwRtl.Source.class);
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }

  // --------------------------------------------------------------- registers

  /** Every register map with the files that were generated from it, and what they say differently. */
  public ObjectNode registers(long owner, String enclave, UUID system) {
    Files files = files(owner, enclave, system);
    ObjectNode said = said(files);
    said.setAll(records.inside(enclave, () -> maps(owner, enclave, system, files)));
    return said;
  }

  private ObjectNode maps(long owner, String enclave, UUID system, Files files) {
    Map<String, JsonNode> maps = new TreeMap<>();
    Map<String, JsonNode> generated = new TreeMap<>();
    ObjectNode said = json.createObjectNode();
    ArrayNode unread = said.putArray("unread");
    files.texts().forEach((path, text) -> {
      boolean map = path.endsWith(".rdl");
      if (!map && !HwRegisters.isGenerated(text)) return;
      try {
        if (map) maps.put(path, HwRegisters.parse(json, text));
        else generated.put(path, HwRegisters.generated(json, path, text));
      } catch (SweProblem unreadable) {
        unread.addObject().put("file", path).put("reason", String.valueOf(unreadable.details().get("reason")));
      }
    });
    hardware.latest(owner, enclave, system, "rdl").forEach(one -> maps.put(one.path("name").asText(), one.path("summary")));
    hardware.latest(owner, enclave, system, "regmap").forEach(one -> generated.put(one.path("name").asText(), one.path("summary")));
    ArrayNode all = said.putArray("maps");
    Map<String, ArrayNode> lists = new LinkedHashMap<>();
    maps.forEach((name, map) -> {
      ObjectNode one = all.addObject().put("file", name);
      one.set("map", map);
      lists.put(name, one.putArray("files"));
    });
    ArrayNode orphans = said.putArray("orphans");
    generated.forEach((name, file) -> {
      String best = null;
      ArrayNode least = null;
      // A file belongs to the map that it says the least against. The current one says nothing.
      for (Map.Entry<String, JsonNode> map : maps.entrySet()) {
        ArrayNode drifts = HwRegisters.drifts(json, map.getValue(), file);
        if (least == null || drifts.size() < least.size()) {
          best = map.getKey();
          least = drifts;
        }
      }
      if (best == null) {
        orphans.add(name);
        return;
      }
      ObjectNode one = lists.get(best).addObject().put("file", name).put("language", file.path("language").asText()).put("made_from", file.path("made_from").asText(null));
      one.set("drifts", least);
    });
    return said;
  }

  // --------------------------------------------------------------------- HTM

  private static final Set<String> USES_REGISTERS = Set.of("digital_rtl", "fpga_die", "firmware_pac");
  /** Reports on a block that say pass or fail about its design. */
  private static final Set<String> PROOFS = Set.of("erc", "drc", "timing", "formal", "lint", "physical", "physics");

  /**
   * Each clause of each block with its design and its proof. A confirmed row keeps the digests of both, and another digest today is a
   * drift. So is a register map that was changed without generating its files again.
   */
  public ObjectNode htm(long owner, String enclave, UUID system) {
    Files files = files(owner, enclave, system);
    return records.inside(enclave, () -> htm(owner, enclave, system, files));
  }

  private ObjectNode htm(long owner, String enclave, UUID system, Files files) {
    String revision = hardware.system(owner, enclave, system).path("revision").asText();
    ObjectNode said = said(files).put("revision", revision);
    List<String> stale = new ArrayList<>();
    for (JsonNode map : maps(owner, enclave, system, files).path("maps")) for (JsonNode file : map.path("files")) if (!file.path("drifts").isEmpty()) stale.add("register_map:" + file.path("file").asText());
    said.set("stale_registers", json.valueToTree(stale));
    Map<String, JsonNode> proofs = proofs(owner, enclave, system, revision);
    Map<String, JsonNode> traces = new LinkedHashMap<>();
    records.rows(SweGovernanceService.register("traces"), owner, enclave, HwGovernanceService.register(system), "requirement_key").forEach(one -> traces.put(one.path("requirement_key").asText(), one));
    ArrayNode rows = said.putArray("rows");
    for (JsonNode block : records.rows(HwGovernanceService.BLOCKS, owner, enclave, system, "code")) {
      for (JsonNode clause : block.path("clauses_json")) {
        String key = block.path("code").asText() + "/" + clause.path("id").asText();
        ObjectNode row = rows.addObject().put("key", key).put("text", clause.path("text").asText()).put("block_id", block.path("block_id").asText());
        judge(row, block, traces.get(key), proofs, files, USES_REGISTERS.contains(block.path("block_kind").asText()) ? stale : List.of());
      }
    }
    said.set("proofs", json.valueToTree(proofs.values()));
    return said;
  }

  /** The newest reports and the bench steps of a revision, by the name with which a requirement refers to them. */
  private Map<String, JsonNode> proofs(long owner, String enclave, UUID system, String revision) {
    Map<String, JsonNode> found = new TreeMap<>();
    for (JsonNode one : records.array(jdbc.queryForList("select distinct on (kind, name) json_build_object('kind', kind, 'name', name, 'block_id', block_id, 'sha256', sha256, 'result', result, "
        + "'verdict', summary->>'verdict')::text from hw_evidence where owner_id=? and custody_tier=? and system_id=? and revision=? order by kind, name, created_at desc",
        String.class, owner, enclave, system, revision))) {
      if (!PROOFS.contains(one.path("kind").asText())) continue;
      String ref = one.path("kind").asText() + ":" + one.path("name").asText();
      found.put(ref, ((ObjectNode) one).put("ref", ref));
    }
    // A step of the bring-up counts for every board: the newest run of each one.
    Map<String, JsonNode> newest = new TreeMap<>();
    for (JsonNode run : records.rows(HwGovernanceService.RUNS, owner, enclave, system, "started_at")) if (run.path("revision").asText().equals(revision)) newest.put(run.path("serial").asText(), run);
    Map<String, StringBuilder> texts = new TreeMap<>();
    Map<String, String> results = new TreeMap<>();
    newest.forEach((serial, run) -> run.path("steps_json").forEach(step -> {
      String ref = "bench:" + step.path("name").asText();
      texts.computeIfAbsent(ref, k -> new StringBuilder()).append(serial).append(' ').append(step).append('\n');
      String outcome = step.path("outcome").asText("open");
      results.merge(ref, outcome, (a, b) -> a.equals("fail") || b.equals("fail") ? "fail" : a.equals("open") || b.equals("open") ? "open" : "pass");
    }));
    results.forEach((ref, result) -> found.put(ref, json.createObjectNode().put("ref", ref).put("kind", "bench").put("name", ref.substring(6)).put("result", result)
        .put("sha256", HwRegisters.sha256(texts.get(ref).toString().getBytes(StandardCharsets.UTF_8)))));
    return found;
  }

  private void judge(ObjectNode row, JsonNode block, JsonNode trace, Map<String, JsonNode> proofs, Files files, List<String> stale) {
    Set<String> design = new TreeSet<>();
    Set<String> tests = new TreeSet<>();
    if (!block.path("rdl_or_sheet_path").asText().isBlank()) design.add(block.path("rdl_or_sheet_path").asText());
    // A report on the block itself needs no link by hand.
    proofs.forEach((ref, one) -> {
      if (one.path("block_id").asText("").equals(block.path("block_id").asText())) tests.add(ref);
    });
    if (trace != null) {
      trace.path("code_refs").forEach(one -> design.add(one.asText()));
      trace.path("test_refs").forEach(one -> tests.add(one.asText()));
      row.put("trace_id", trace.path("trace_id").asText());
      for (String name : List.of("verified_at", "verified_commit", "verified_note")) row.set(name, trace.path(name));
    }
    row.set("design", json.valueToTree(design));
    ArrayNode proven = row.putArray("proofs");
    ArrayNode reasons = row.putArray("reasons");
    boolean failed = false;
    boolean open = false;
    for (String ref : tests) {
      JsonNode one = proofs.get(ref);
      String result = one == null ? "missing" : one.path("result").asText();
      proven.addObject().put("ref", ref).put("result", result).put("verdict", one == null ? null : one.path("verdict").asText(null));
      if (result.equals("fail")) {
        failed = true;
        reasons.add((one.path("verdict").asText("").equals("VACUOUS_PASS_BLOCKED") ? "vacuous:" : "failed:") + ref);
      } else if (!result.equals("pass") && !result.equals("warn")) {
        open = true;
        reasons.add((result.equals("missing") ? "missing:" : "open:") + ref);
      }
    }
    if (design.isEmpty()) reasons.add("no_design");
    if (tests.isEmpty()) reasons.add("no_test");
    Map<String, String> now = digests(row, proofs, files);
    JsonNode confirmed = trace == null ? json.nullNode() : trace.path("verified_digests");
    List<String> changed = new ArrayList<>(stale);
    if (confirmed.isObject()) {
      Set<String> names = new TreeSet<>(now.keySet());
      confirmed.fieldNames().forEachRemaining(names::add);
      // A file that cannot be read today is unknown, not changed.
      for (String name : names) if (!"unread".equals(now.get(name)) && !confirmed.path(name).asText("").equals(now.getOrDefault(name, ""))) changed.add("changed:" + name);
    }
    changed.forEach(reasons::add);
    if (!changed.isEmpty()) row.put("status", "drift").put("code_name", "ArtifactDrift");
    else if (failed) row.put("status", "failed");
    else if (open || design.isEmpty() || tests.isEmpty()) row.put("status", "unverified").put("code_name", "UNVERIFIED_REQUIREMENT");
    else if (!confirmed.isObject()) {
      reasons.add("not_confirmed");
      row.put("status", "unverified").put("code_name", "UNVERIFIED_REQUIREMENT");
    } else row.put("status", "verified");
  }

  private static Map<String, String> digests(JsonNode row, Map<String, JsonNode> proofs, Files files) {
    Map<String, String> found = new LinkedHashMap<>();
    found.put("clause", HwRegisters.sha256(row.path("text").asText().getBytes(StandardCharsets.UTF_8)));
    for (JsonNode one : row.path("design")) found.put(one.asText(), design(one.asText(), files));
    for (JsonNode one : row.path("proofs")) {
      JsonNode proof = proofs.get(one.path("ref").asText());
      found.put(one.path("ref").asText(), proof == null ? "missing" : proof.path("sha256").asText());
    }
    return found;
  }

  /** The digest of a file, or of the name alone when it names no file, such as a sheet of the schematic. */
  private static String design(String reference, Files files) {
    String path = reference.contains("#") ? reference.substring(0, reference.indexOf('#')) : reference;
    if (!path.matches(".*\\.\\w{1,5}$")) return HwRegisters.sha256(reference.getBytes(StandardCharsets.UTF_8));
    if (files.commit() == null) return "unread";
    // Of a file in a hardware language, a module and its architecture lie apart. So the whole file counts.
    return SweSource.digest(files.texts(), HwRtl.isRtl(path) || path.endsWith(".rdl") ? path : reference).orElse("missing");
  }

  /** The user confirms that the proofs of a requirement hold for the design as it is now. */
  public JsonNode confirm(long owner, String enclave, UUID system, String key, String note) {
    Files files = files(owner, enclave, system);
    return records.inside(enclave, () -> {
      records.lock(owner);
      ObjectNode row = row(htm(owner, enclave, system, files), key);
      List<String> against = new ArrayList<>();
      row.path("reasons").forEach(one -> {
        if (!one.asText().equals("not_confirmed") && !one.asText().startsWith("changed:")) against.add(one.asText());
      });
      if (!against.isEmpty()) throw new SweProblem(409, "UNVERIFIED_REQUIREMENT", Map.of("reasons", against));
      Map<String, String> digests = digests(row, proofs(owner, enclave, system, hardware.system(owner, enclave, system).path("revision").asText()), files);
      List<String> missing = digests.entrySet().stream().filter(one -> one.getValue().equals("missing")).map(Map.Entry::getKey).toList();
      if (!missing.isEmpty()) throw new SweProblem(409, "reference_not_found", Map.of("missing", missing));
      String why = note == null || note.isBlank() ? null : note.trim().substring(0, Math.min(500, note.trim().length()));
      jdbc.update("insert into swe_requirement_traces(trace_id, owner_id, custody_tier, repo, requirement_key, verified_digests, verified_commit, verified_note, verified_at) "
          + "values (gen_random_uuid(),?,?,?,?,?::jsonb,?,?,clock_timestamp()) on conflict (owner_id, custody_tier, repo, requirement_key) do update set "
          + "verified_digests=excluded.verified_digests, verified_commit=excluded.verified_commit, verified_note=excluded.verified_note, verified_at=excluded.verified_at",
          owner, enclave, HwGovernanceService.register(system), key, json.valueToTree(digests).toString(), files.commit(), why);
      return row(htm(owner, enclave, system, files), key);
    });
  }

  private static ObjectNode row(JsonNode matrix, String key) {
    for (JsonNode one : matrix.path("rows")) if (one.path("key").asText().equals(key)) return (ObjectNode) one;
    throw new SweProblem(404, "not_found");
  }

  /** The matrix for others. With a drift in it, it would claim something that is no longer true. */
  public ObjectNode export(long owner, String enclave, UUID system) {
    ObjectNode matrix = htm(owner, enclave, system);
    Set<String> drifted = new TreeSet<>();
    matrix.path("stale_registers").forEach(one -> drifted.add(one.asText()));
    matrix.path("rows").forEach(row -> {
      if (row.path("status").asText().equals("drift")) drifted.add(row.path("key").asText());
    });
    if (!drifted.isEmpty()) throw new SweProblem(409, "ArtifactDrift", Map.of("requirements", drifted));
    return matrix;
  }
}
