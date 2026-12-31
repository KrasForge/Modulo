package com.modulo.hw;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.swe.EnclaveRecords;
import com.modulo.swe.SweProblem;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * The stage gates of a board revision: SRR, PDR, CDR, Gerber freeze and PRR. The server looks at the records and says what is missing.
 * A missing item can be waived with a reason. A gate that was passed keeps what it was judged by, and nothing changes it later.
 */
@Service
public class HwGateService {
  static final List<String> GATES = List.of("SRR", "PDR", "CDR", "GERBER_FREEZE", "PRR");
  /** What no report shows, so that a person has to look. */
  private static final List<String> LOOKED_AT = List.of("pin_mux", "decoupling", "test_points", "polarity", "keepouts");
  private static final int RPN = 100;
  private static final int MOST_REASON = 500;
  private static final Pattern REVISION = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,15}");

  private final JdbcTemplate jdbc;
  private final HwGovernanceService hardware;
  private final EnclaveRecords records;
  private final ApprovalSigningService signing;
  private final ObjectMapper json;

  public HwGateService(JdbcTemplate jdbc, HwGovernanceService hardware, ApprovalSigningService signing, ObjectMapper json) {
    this.jdbc = jdbc;
    this.hardware = hardware;
    this.records = hardware.records();
    this.signing = signing;
    this.json = json;
  }

  /** @param state met, unmet, or look: a person has to confirm it */
  private record Item(String id, String state, List<String> about) {
    static Item of(String id, List<String> missing) {
      return new Item(id, missing.isEmpty() ? "met" : "unmet", missing);
    }

    static Item of(String id, boolean met) {
      return new Item(id, met ? "met" : "unmet", List.of());
    }
  }

  public ArrayNode gates(long owner, String enclave, UUID system, String revision) {
    if (!REVISION.matcher(revision).matches()) throw EnclaveRecords.invalid("revision");
    return records.inside(enclave, () -> {
      hardware.system(owner, enclave, system);
      ArrayNode all = json.createArrayNode();
      for (String gate : GATES) {
        ObjectNode one = all.addObject().put("gate", gate);
        one.set("review", review(owner, enclave, system, revision, gate));
        one.set("items", json.valueToTree(items(owner, enclave, system, revision, gate)));
      }
      return all;
    });
  }

  private JsonNode review(long owner, String enclave, UUID system, String revision, String gate) {
    for (JsonNode one : records.rows(HwGovernanceService.REVIEWS, owner, enclave, system, "decided_at")) {
      if (one.path("revision").asText().equals(revision) && one.path("gate").asText().equals(gate)) return one;
    }
    return null;
  }

  private List<Item> items(long owner, String enclave, UUID system, String revision, String gate) {
    List<Item> items = new ArrayList<>();
    int index = GATES.indexOf(gate);
    if (index > 0) items.add(Item.of("previous_gate", review(owner, enclave, system, revision, GATES.get(index - 1)) != null));
    switch (gate) {
      case "SRR" -> {
        List<JsonNode> leaves = leaves(owner, enclave, system);
        items.add(Item.of("blocks", !leaves.isEmpty()));
        items.add(Item.of("clauses", leaves.stream().filter(one -> one.path("clauses_json").isEmpty()).map(HwGateService::code).toList()));
      }
      case "PDR" -> {
        items.add(Item.of("budgets", leaves(owner, enclave, system).stream().filter(one -> {
          for (JsonNode budget : one.path("tpm_budgets_json")) if (budget.path("allocated").isNumber()) return false;
          return true;
        }).map(HwGateService::code).toList()));
        items.add(Item.of("within_budget", over(owner, enclave, system, revision)));
      }
      case "CDR" -> {
        List<String> risks = new ArrayList<>();
        for (JsonNode one : records.rows(HwGovernanceService.DFMEA, owner, enclave, system, "rpn_score desc")) {
          if (one.path("status").asText().equals("open") && one.path("rpn_score").asInt() >= RPN) risks.add(one.path("failure_mode").asText() + " (" + one.path("rpn_score").asInt() + ")");
        }
        items.add(Item.of("failure_modes", risks));
        // A proof whose cover was never reached proves nothing, and the reader already calls it a failure.
        items.add(Item.of("proofs", failed(reports(owner, enclave, system, revision, "formal"))));
        items.add(Item.of("within_budget", over(owner, enclave, system, revision)));
      }
      case "GERBER_FREEZE" -> {
        for (String kind : List.of("erc", "drc")) {
          List<JsonNode> reports = reports(owner, enclave, system, revision, kind);
          items.add(reports.isEmpty() ? new Item(kind, "unmet", List.of()) : Item.of(kind, failed(reports)));
        }
        List<String> errata = new ArrayList<>();
        for (JsonNode one : records.rows(HwGovernanceService.ERRATA, owner, enclave, system, "found_in_rev, title")) {
          if (one.path("target_fix_rev").asText().equals(revision) && !one.path("fix_verified_in_cad").asBoolean()) errata.add(one.path("title").asText());
        }
        items.add(Item.of("errata", errata));
        LOOKED_AT.forEach(id -> items.add(new Item(id, "look", List.of())));
      }
      default -> {
        Map<String, String> newest = new TreeMap<>();
        for (JsonNode one : records.rows(HwGovernanceService.RUNS, owner, enclave, system, "started_at")) {
          if (one.path("revision").asText().equals(revision)) newest.put(one.path("serial").asText(), one.path("result").asText());
        }
        items.add(newest.isEmpty() ? new Item("boards", "unmet", List.of()) : Item.of("boards", newest.entrySet().stream().filter(one -> !one.getValue().equals("pass")).map(Map.Entry::getKey).toList()));
        List<String> critical = new ArrayList<>();
        for (JsonNode one : records.rows(HwGovernanceService.ERRATA, owner, enclave, system, "title")) {
          if (one.path("found_in_rev").asText().equals(revision) && one.path("severity").asText().equals("critical_respin")) critical.add(one.path("title").asText());
        }
        items.add(Item.of("critical_errata", critical));
      }
    }
    return items;
  }

  private static String code(JsonNode block) {
    return block.path("code").asText();
  }

  private List<JsonNode> leaves(long owner, String enclave, UUID system) {
    List<JsonNode> blocks = new ArrayList<>();
    records.rows(HwGovernanceService.BLOCKS, owner, enclave, system, "code").forEach(blocks::add);
    Set<String> parents = new HashSet<>();
    blocks.forEach(one -> parents.add(one.path("parent_id").asText()));
    return blocks.stream().filter(one -> !parents.contains(one.path("block_id").asText())).toList();
  }

  private List<String> over(long owner, String enclave, UUID system, String revision) {
    Map<String, String> codes = new HashMap<>();
    records.rows(HwGovernanceService.BLOCKS, owner, enclave, system, "code").forEach(one -> codes.put(one.path("block_id").asText(), code(one)));
    List<String> found = new ArrayList<>();
    for (JsonNode one : hardware.rollup(owner, enclave, system, revision)) if (one.path("over").asBoolean()) found.add(codes.get(one.path("block_id").asText()) + " " + one.path("metric").asText());
    return found;
  }

  /** The newest report of each name for one revision. */
  private List<JsonNode> reports(long owner, String enclave, UUID system, String revision, String kind) {
    List<JsonNode> found = new ArrayList<>();
    records.array(jdbc.queryForList("select distinct on (kind, name) json_build_object('kind', kind, 'name', name, 'sha256', sha256, 'tool', tool, 'result', result)::text from hw_evidence "
        + "where owner_id=? and custody_tier=? and system_id=? and revision=? and (kind=? or ?='') order by kind, name, created_at desc", String.class, owner, enclave, system, revision, kind, kind))
        .forEach(found::add);
    return found;
  }

  private static List<String> failed(List<JsonNode> reports) {
    return reports.stream().filter(one -> one.path("result").asText().equals("fail")).map(one -> one.path("name").asText()).toList();
  }

  // ----------------------------------------------------------------- passing

  /**
   * @param body {@code {"looked_at": ["pin_mux", ...], "waivers": {"drc": "why it may pass"}}}
   */
  public JsonNode pass(long owner, String enclave, UUID system, String revision, String gate, JsonNode body) {
    if (!GATES.contains(gate)) throw new SweProblem(404, "not_found");
    if (!REVISION.matcher(revision).matches()) throw EnclaveRecords.invalid("revision");
    return records.inside(enclave, () -> {
      records.lock(owner);
      JsonNode about = hardware.system(owner, enclave, system);
      if (review(owner, enclave, system, revision, gate) != null) throw new SweProblem(409, "gate_already_passed");
      Set<String> seen = new TreeSet<>();
      body.path("looked_at").forEach(one -> seen.add(one.asText()));
      ObjectNode waivers = json.createObjectNode();
      List<Map<String, Object>> open = new ArrayList<>();
      ArrayNode judged = json.createArrayNode();
      for (Item one : items(owner, enclave, system, revision, gate)) {
        boolean met = one.state().equals("met") || one.state().equals("look") && seen.contains(one.id());
        String why = body.path("waivers").path(one.id()).asText("").trim();
        if (!met && why.isEmpty()) open.add(Map.of("id", one.id(), "about", one.about()));
        if (!met && !why.isEmpty()) waivers.put(one.id(), why.substring(0, Math.min(MOST_REASON, why.length())));
        ObjectNode kept = judged.addObject().put("id", one.id()).put("state", met ? one.state().equals("look") ? "looked_at" : "met" : "waived");
        kept.set("about", json.valueToTree(one.about()));
      }
      if (!open.isEmpty()) throw new SweProblem(409, "gate_unmet", Map.of("gate", gate, "unmet", open));

      ObjectNode record = json.createObjectNode().put("format", "modulo.hw-gate-v1").put("gate", gate).put("revision", revision);
      record.putObject("system").put("id", system.toString()).put("name", about.path("name").asText()).put("target", about.path("target").asText());
      record.set("items", judged);
      record.set("waivers", waivers);
      record.set("reports", json.valueToTree(reports(owner, enclave, system, revision, "")));
      record.set("budgets", hardware.rollup(owner, enclave, system, revision));
      ArrayNode codes = record.putArray("blocks");
      records.rows(HwGovernanceService.BLOCKS, owner, enclave, system, "code").forEach(one -> codes.addObject().put("block_id", one.path("block_id").asText()).put("code", code(one)));
      String text = canonical(record);
      String digest = HwRegisters.sha256(text.getBytes(StandardCharsets.UTF_8));
      String receipt = null;
      if (signing.configured()) {
        Map<String, String> statement = new LinkedHashMap<>();
        statement.put("format", "modulo.hw-gate-receipt-v1");
        statement.put("gate", gate);
        statement.put("package_sha256", digest);
        statement.put("revision", revision);
        statement.put("system_id", system.toString());
        receipt = canonical(json.valueToTree(signing.signText(canonical(json.valueToTree(statement)))));
      }
      jdbc.update("insert into hw_gate_reviews(review_id, owner_id, custody_tier, system_id, revision, gate, package_json, package_sha256, waivers_json, receipt_json) "
          + "values (gen_random_uuid(),?,?,?,?,?,?::jsonb,?,?::jsonb,?::jsonb)", owner, enclave, system, revision, gate, text, digest, waivers.toString(), receipt);
      return review(owner, enclave, system, revision, gate);
    });
  }

  /** The same text for the same content: sorted names and no spaces. */
  private String canonical(JsonNode node) {
    try {
      return json.copy().configure(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS, true).disable(SerializationFeature.INDENT_OUTPUT)
          .writeValueAsString(json.convertValue(node, Object.class));
    } catch (JsonProcessingException broken) {
      throw new IllegalStateException(broken);
    }
  }
}
