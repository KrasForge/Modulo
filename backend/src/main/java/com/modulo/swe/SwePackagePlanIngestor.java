package com.modulo.swe;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisFinishHook;
import com.modulo.integrations.praxis.PraxisSubmissions;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * Automatically applies completed {@code task:swe-plan:<packageId>:<nonce>} Praxis planning agent
 * runs back onto their WBS package: records the resolved design notes, merges proposed EARS
 * acceptance clauses, clears answered {@code open_questions}, advances {@code hill_position_pct}
 * over the crest (>= 50%), and moves {@code framing} packages to {@code ready}.
 */
@Component
public class SwePackagePlanIngestor implements PraxisFinishHook {
  private static final Logger log = LoggerFactory.getLogger(SwePackagePlanIngestor.class);
  private static final Pattern PLAN_KEY =
      Pattern.compile("^task:swe-plan:([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}):.*");
  private static final Pattern FENCED_JSON =
      Pattern.compile("```(?:json)?\\s*(\\{[\\s\\S]*?\\})\\s*```", Pattern.CASE_INSENSITIVE);
  private static final Pattern MD_CLAUSE_LINE = Pattern.compile(
      "^\\s*(?:[-*]\\s+)?(?:\\*\\*)?(?:REQ|AC)-([0-9]{1,4})(?:\\s*\\([^)]+\\))?(?:\\*\\*)?\\s*[:\\-–]\\s*(?:\\*\\*)?(.{8,800})$",
      Pattern.MULTILINE);
  private static final int MAX_DESIGN_NOTE_LEN = 3900;
  private static final int CREST_DOWNHILL_PCT = 55;

  private final PraxisSubmissions submissions;
  private final SweGovernanceService governance;
  private final EnclaveRecords records;
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;

  public SwePackagePlanIngestor(
      PraxisSubmissions submissions,
      SweGovernanceService governance,
      JdbcTemplate jdbc,
      PlatformTransactionManager transactions,
      ObjectMapper json) {
    this.submissions = submissions;
    this.governance = governance;
    this.records = new EnclaveRecords(jdbc, transactions, json);
    this.jdbc = jdbc;
    this.json = json;
  }

  @Override
  public void onFinished(long ownerId, String processId, JsonNode process) {
    if (process == null || !"completed".equals(process.path("state").asText())) return;
    String key = submissions.idempotencyKey(ownerId, processId).orElse("");
    Matcher matcher = PLAN_KEY.matcher(key);
    if (!matcher.matches()) return;

    // Ignore capsule PR runs that share the swe-plan source prefix
    String objective = process.path("spec").path("objective").asText("");
    if (objective.startsWith("Put the specification of ")) return;

    String stdout = process.path("result").path("outcome").path("stdout").asText("").trim();
    if (stdout.isEmpty()) return;

    UUID packageId;
    try {
      packageId = UUID.fromString(matcher.group(1));
    } catch (IllegalArgumentException invalid) {
      return;
    }

    String enclave = resolveEnclave(process);
    JsonNode existing = loadPackage(ownerId, enclave, packageId);
    if (existing == null) return;

    String marker = "[Planned by Praxis " + processId + "]";
    String existingDesign = existing.path("design_note").asText("");
    if (existingDesign.contains(marker)) return;

    String repo = existing.path("repo").asText("");
    if (repo.isBlank()) return;

    ParsedResolution parsed = parseResolution(stdout);
    ObjectNode patch = json.createObjectNode();

    // 1. Merge or keep EARS clauses
    ArrayNode mergedClauses = buildClauses(existing.path("acceptance_ears_json"), parsed.clauses());
    if (!mergedClauses.isEmpty()) {
      patch.set("acceptance_ears_json", mergedClauses);
    }

    // 2. Clear answered open questions (unless structured JSON explicitly reports remaining blockers)
    ArrayNode remainingQuestions = json.createArrayNode();
    for (String q : parsed.remainingOpenQuestions()) {
      if (!q.isBlank()) remainingQuestions.add(q);
    }
    patch.set("open_questions", remainingQuestions);

    // 3. Record evidence-backed planning summary in design_note with idempotency marker
    String nextDesign = mergeDesignNote(existingDesign, parsed.designSummary(), marker);
    patch.put("design_note", nextDesign);

    if (parsed.preconditions() != null && !parsed.preconditions().isBlank()) {
      patch.put("preconditions", truncate(parsed.preconditions(), 2000));
    }
    if (parsed.outOfScope() != null && !parsed.outOfScope().isBlank()) {
      patch.put("out_of_scope", truncate(parsed.outOfScope(), 2000));
    }

    // 4. Advance over the crest once understood (0 open questions + >= 1 EARS clause)
    int currentHill = existing.path("hill_position_pct").asInt(0);
    boolean understood = remainingQuestions.isEmpty() && !mergedClauses.isEmpty();
    if (understood && currentHill < SweGovernanceService.CREST) {
      patch.put("hill_position_pct", Math.max(currentHill, CREST_DOWNHILL_PCT));
    }

    governance.savePackage(ownerId, enclave, repo, packageId, patch);

    // 5. Move framing -> ready when over the crest so Deploy agents picks it up immediately
    if (understood && "framing".equals(existing.path("status").asText(""))) {
      try {
        governance.move(ownerId, enclave, packageId, "ready", null);
      } catch (RuntimeException moveErr) {
        log.debug("Could not auto-move planned package {} to ready: {}", packageId, moveErr.getMessage());
      }
    }

    log.info("Applied completed planning run {} to WBS package {} (understood={}, clauses={})",
        processId, packageId, understood, mergedClauses.size());
  }

  private JsonNode loadPackage(long ownerId, String enclave, UUID packageId) {
    return records.inside(enclave, () -> {
      List<String> rows = jdbc.queryForList(
          "select to_jsonb(t)::text from swe_wbs_packages t where owner_id=? and custody_tier=? and package_id=?",
          String.class, ownerId, enclave, packageId);
      return rows.isEmpty() ? null : records.read(rows.get(0));
    });
  }

  private ArrayNode buildClauses(JsonNode existingClauses, List<ClauseDraft> proposed) {
    if (!proposed.isEmpty()) {
      ArrayNode out = json.createArrayNode();
      int idx = 1;
      for (ClauseDraft c : proposed) {
        ObjectNode node = out.addObject();
        node.put("id", String.format("REQ-%03d", idx++));
        node.put("text", c.text());
      }
      return out;
    }
    ArrayNode copy = json.createArrayNode();
    if (existingClauses != null && existingClauses.isArray()) {
      for (JsonNode item : existingClauses) {
        copy.add(item.deepCopy());
      }
    }
    return copy;
  }

  private static String mergeDesignNote(String existing, String summary, String marker) {
    String header = marker + "\n" + summary.trim();
    String combined = existing == null || existing.isBlank()
        ? header
        : existing.trim() + "\n\n---\n" + header;
    return truncate(combined, MAX_DESIGN_NOTE_LEN);
  }

  static ParsedResolution parseResolution(String stdout) {
    JsonNode jsonRoot = extractStructuredJson(stdout);
    if (jsonRoot != null) {
      List<ClauseDraft> clauses = new ArrayList<>();
      JsonNode rawClauses = jsonRoot.has("acceptance_ears")
          ? jsonRoot.path("acceptance_ears")
          : jsonRoot.path("acceptance_ears_json");
      if (rawClauses.isArray()) {
        int idx = 1;
        for (JsonNode entry : rawClauses) {
          String text = entry.isObject() ? entry.path("text").asText("") : entry.asText("");
          text = cleanClauseText(text);
          if (!text.isEmpty()) {
            clauses.add(new ClauseDraft(String.format("REQ-%03d", idx++), normalizeEars(text)));
          }
        }
      }
      List<String> openQs = new ArrayList<>();
      if (jsonRoot.path("open_questions").isArray()) {
        for (JsonNode q : jsonRoot.path("open_questions")) {
          String cleaned = cleanText(q.asText(""), 500);
          if (!cleaned.isEmpty()) openQs.add(cleaned);
        }
      }
      String summary = cleanText(jsonRoot.path("design_note").asText(""), 3200);
      if (summary.isEmpty()) summary = extractMarkdownSummary(stdout);
      String pre = jsonRoot.has("preconditions") ? cleanText(jsonRoot.path("preconditions").asText(""), 2000) : null;
      String oos = jsonRoot.has("out_of_scope") ? cleanText(jsonRoot.path("out_of_scope").asText(""), 2000) : null;
      return new ParsedResolution(summary, clauses, openQs, pre, oos);
    }

    // Markdown fallback (extracts REQ-NNN / AC-NNN EARS clauses and concise summary)
    Map<String, ClauseDraft> seen = new LinkedHashMap<>();
    Matcher m = MD_CLAUSE_LINE.matcher(stdout);
    while (m.find() && seen.size() < 20) {
      String text = cleanClauseText(m.group(2));
      if (text.length() < 12) continue;
      String normalized = normalizeEars(text);
      seen.putIfAbsent(normalized.toLowerCase(), new ClauseDraft("REQ-" + m.group(1), normalized));
    }
    return new ParsedResolution(extractMarkdownSummary(stdout), List.copyOf(seen.values()), List.of(), null, null);
  }

  private static JsonNode extractStructuredJson(String stdout) {
    ObjectMapper mapper = new ObjectMapper();
    Matcher m = FENCED_JSON.matcher(stdout);
    while (m.find()) {
      try {
        JsonNode node = mapper.readTree(m.group(1));
        if (node.isObject() && (node.has("design_note") || node.has("acceptance_ears") || node.has("open_questions"))) {
          return node;
        }
      } catch (Exception ignored) {
        // continue scanning
      }
    }
    return null;
  }

  private static String extractMarkdownSummary(String stdout) {
    String stripped = stdout.replace("\r\n", "\n").trim();
    return truncate(stripped, 3000);
  }

  private static String cleanClauseText(String raw) {
    if (raw == null) return "";
    String cleaned = raw.replaceAll("\\*\\*", "").replaceAll("\\s+", " ").trim();
    return truncate(cleaned, 800);
  }

  private static String normalizeEars(String text) {
    return text.toLowerCase().contains("shall")
        ? text
        : "WHEN implemented, the system SHALL " + text;
  }

  private static String cleanText(String raw, int maxLen) {
    if (raw == null) return "";
    String cleaned = raw.replace("\0", "").trim();
    return truncate(cleaned, maxLen);
  }

  private static String truncate(String text, int maxLen) {
    if (text == null || text.length() <= maxLen) return text == null ? "" : text;
    return text.substring(0, Math.max(0, maxLen - 1)).trim() + "…";
  }

  private static String resolveEnclave(JsonNode process) {
    String raw = process.path("metadata").path("harness").path("enclave").asText("internal_eng");
    return EnclaveRecords.ENCLAVES.contains(raw) ? raw : "internal_eng";
  }

  record ClauseDraft(String id, String text) {}

  record ParsedResolution(
      String designSummary,
      List<ClauseDraft> clauses,
      List<String> remainingOpenQuestions,
      String preconditions,
      String outOfScope) {}
}
