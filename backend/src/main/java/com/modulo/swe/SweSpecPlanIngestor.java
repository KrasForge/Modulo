package com.modulo.swe;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisFinishHook;
import com.modulo.integrations.praxis.PraxisSubmissions;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;

/**
 * Materializes completed {@code task:spec:<specId>:<nonce>} Praxis planning agent runs directly into the
 * Software Engineering Plan board ({@code swe_wbs_packages}, {@code swe_pdm_links}, {@code swe_raid_register}).
 */
@Component
public class SweSpecPlanIngestor implements PraxisFinishHook {
  private static final Logger log = LoggerFactory.getLogger(SweSpecPlanIngestor.class);
  private static final Pattern SPEC_KEY = Pattern.compile("^task:spec:([^:]+):.*");
  private static final Pattern WBS_CODE = Pattern.compile("^[0-9]{1,3}(?:\\.[0-9]{1,3}){0,5}$");
  private static final Pattern CAPSULE_ID = Pattern.compile("^[a-z0-9][a-z0-9-]{0,79}$");
  private static final Pattern FENCED_JSON = Pattern.compile("```(?:json)?\\s*(\\{[\\s\\S]*?\\})\\s*```", Pattern.CASE_INSENSITIVE);
  private static final Pattern OBJECTIVE_REPO = Pattern.compile("Target repository:\\s*([A-Za-z0-9-]{1,39}/(?!\\.{1,2}\\b)[A-Za-z0-9._-]{1,100})");
  private static final Pattern MD_WBS_LINE = Pattern.compile(
      "^(?:#{1,4}\\s+|[-*]\\s+\\*{0,2}|\\*{0,2})(?:WBS\\s+)?([0-9]{1,3}(?:\\.[0-9]{1,3}){0,5})[.):\\s*]+\\s*([^\\n*`]{2,260})",
      Pattern.MULTILINE);
  private static final Pattern MD_REQ_LINE = Pattern.compile(
      "(REQ-[0-9]{2,4})\\s*[:\\-–]\\s*([^\\n]{5,500})");
  private static final Set<String> RAID_KINDS = Set.of("risk", "assumption", "issue", "dependency");

  private final PraxisSubmissions submissions;
  private final SweGovernanceService governance;
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;

  public SweSpecPlanIngestor(
      PraxisSubmissions submissions,
      SweGovernanceService governance,
      JdbcTemplate jdbc,
      ObjectMapper json) {
    this.submissions = submissions;
    this.governance = governance;
    this.jdbc = jdbc;
    this.json = json;
  }

  @Override
  public void onFinished(long ownerId, String processId, JsonNode process) {
    if (process == null || !"completed".equals(process.path("state").asText())) return;
    String key = submissions.idempotencyKey(ownerId, processId).orElse("");
    Matcher matcher = SPEC_KEY.matcher(key);
    if (!matcher.matches()) return;

    String specId = matcher.group(1);
    String stdout = process.path("result").path("outcome").path("stdout").asText("").trim();
    if (stdout.isEmpty()) return;

    String enclave = resolveEnclave(process);
    String specTitle = process.path("spec").path("inputs").path("spec_title").asText("").trim();
    String repo = resolveRepo(process, specTitle, specId);

    UUID firstId = deterministicUuid(processId, repo, "pkg", 0);
    if (alreadyIngested(ownerId, firstId)) return;

    ParsedPlan parsed = parsePlan(stdout, specTitle.isEmpty() ? "Imported specification" : specTitle);
    if (parsed.packages().isEmpty()) return;

    ingestPlan(ownerId, processId, enclave, repo, parsed);
  }

  private boolean alreadyIngested(long ownerId, UUID firstPackageId) {
    Boolean exists = jdbc.queryForObject(
        "SELECT EXISTS(SELECT 1 FROM swe_wbs_packages WHERE owner_id=? AND package_id=?)",
        Boolean.class, ownerId, firstPackageId);
    return Boolean.TRUE.equals(exists);
  }

  private static String resolveEnclave(JsonNode process) {
    String raw = process.path("metadata").path("harness").path("enclave").asText("internal_eng");
    return EnclaveRecords.ENCLAVES.contains(raw) ? raw : "internal_eng";
  }

  private static String resolveRepo(JsonNode process, String specTitle, String specId) {
    String inputRepo = process.path("spec").path("inputs").path("target_repo").asText("").trim();
    if (SweGitHub.REPO.matcher(inputRepo).matches()) return inputRepo;

    String objective = process.path("spec").path("objective").asText("");
    Matcher m = OBJECTIVE_REPO.matcher(objective);
    if (m.find() && SweGitHub.REPO.matcher(m.group(1)).matches()) return m.group(1);

    return defaultSpecRepo(specTitle, specId);
  }

  public static String defaultSpecRepo(String title, String fallbackId) {
    String base = (title == null || title.isBlank() ? fallbackId : title)
        .toLowerCase(Locale.ROOT)
        .replaceAll("[^a-z0-9]+", "-")
        .replaceAll("^-+|-+$", "");
    if (base.isEmpty()) base = "plan";
    if (base.length() > 72) base = base.substring(0, 72).replaceAll("-+$", "");
    return "specs/" + base;
  }

  /** Byte-for-byte identical to {@code deterministicPlanUuid} in {@code swePlanImport.ts}. */
  public static UUID deterministicUuid(String processId, String repo, String kind, int index) {
    try {
      MessageDigest sha = MessageDigest.getInstance("SHA-256");
      byte[] hash = sha.digest(("swe-spec-plan:" + processId + ":" + repo + ":" + kind + ":" + index).getBytes(StandardCharsets.UTF_8));
      hash[6] = (byte) ((hash[6] & 0x0f) | 0x50);
      hash[8] = (byte) ((hash[8] & 0x3f) | 0x80);
      long msb = 0;
      long lsb = 0;
      for (int i = 0; i < 8; i++) msb = (msb << 8) | (hash[i] & 0xffL);
      for (int i = 8; i < 16; i++) lsb = (lsb << 8) | (hash[i] & 0xffL);
      return new UUID(msb, lsb);
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  record ClauseDraft(String id, String text) {}

  record PackageDraft(
      String wbsCode,
      String title,
      String componentRef,
      String storyStep,
      String releaseSlice,
      String preconditions,
      String outOfScope,
      String designNote,
      int optimisticMin,
      int likelyMin,
      int pessimisticMin,
      int businessValue,
      int timeCriticality,
      int riskReduction,
      String resource,
      boolean milestone,
      boolean expedite,
      String changeCapsuleId,
      List<String> openQuestions,
      List<ClauseDraft> acceptanceEars,
      List<String> dependsOn) {}

  record RaidDraft(
      String kind,
      String title,
      int likelihood,
      int impact,
      String mitigation) {}

  record ParsedPlan(List<PackageDraft> packages, List<RaidDraft> risks) {}

  ParsedPlan parsePlan(String stdout, String fallbackTitle) {
    JsonNode root = extractJsonPlan(stdout);
    if (root != null && root.path("packages").isArray() && !root.path("packages").isEmpty()) {
      ParsedPlan fromJson = parseJsonNode(root);
      if (!fromJson.packages().isEmpty()) return fromJson;
    }
    return parseMarkdownFallback(stdout, fallbackTitle);
  }

  private JsonNode extractJsonPlan(String stdout) {
    Matcher fenced = FENCED_JSON.matcher(stdout);
    while (fenced.find()) {
      try {
        JsonNode candidate = json.readTree(fenced.group(1));
        if (candidate.isObject() && candidate.path("packages").isArray()) return candidate;
      } catch (Exception ignored) {
        // try next block
      }
    }
    int firstBrace = stdout.indexOf('{');
    int lastBrace = stdout.lastIndexOf('}');
    if (firstBrace >= 0 && lastBrace > firstBrace) {
      try {
        JsonNode candidate = json.readTree(stdout.substring(firstBrace, lastBrace + 1));
        if (candidate.isObject() && candidate.path("packages").isArray()) return candidate;
      } catch (Exception ignored) {
        // fall back to markdown
      }
    }
    return null;
  }

  private ParsedPlan parseJsonNode(JsonNode root) {
    String defaultSlice = cleanSlice(root.path("release_slice").asText("v1.0"));
    Map<String, PackageDraft> byCode = new LinkedHashMap<>();
    int fallbackIndex = 1;

    for (JsonNode item : root.path("packages")) {
      if (!item.isObject()) continue;
      String title = cleanText(item.path("title").asText(""), 300);
      if (title.isEmpty()) continue;

      String rawCode = item.path("wbs_code").asText(item.path("code").asText("")).trim();
      String code = WBS_CODE.matcher(rawCode).matches() ? rawCode : String.valueOf(fallbackIndex);
      while (byCode.containsKey(code)) {
        fallbackIndex++;
        code = String.valueOf(fallbackIndex);
      }
      fallbackIndex++;

      int opt = clampInt(item.path("pert_optimistic_min").asInt(10), 1, 100_000);
      int likely = clampInt(item.path("pert_likely_min").asInt(Math.max(opt, 20)), opt, 200_000);
      int pess = clampInt(item.path("pert_pessimistic_min").asInt(Math.max(likely, 35)), likely, 600_000);

      int bv = clampInt(item.path("wsjf_business_value").asInt(8), 1, 21);
      int tc = clampInt(item.path("wsjf_time_criticality").asInt(5), 1, 21);
      int rr = clampInt(item.path("wsjf_risk_reduction").asInt(5), 1, 21);

      String resource = "human".equalsIgnoreCase(item.path("resource").asText("agent")) ? "human" : "agent";
      String capsuleRaw = item.path("change_capsule_id").asText("").trim().toLowerCase(Locale.ROOT);
      String capsule = CAPSULE_ID.matcher(capsuleRaw).matches() ? capsuleRaw : null;

      List<String> openQuestions = new ArrayList<>();
      if (item.path("open_questions").isArray()) {
        for (JsonNode q : item.path("open_questions")) {
          String qt = cleanText(q.asText(""), 500);
          if (!qt.isEmpty()) openQuestions.add(qt);
        }
      }

      List<ClauseDraft> clauses = new ArrayList<>();
      JsonNode earsNode = item.has("acceptance_ears") ? item.path("acceptance_ears") : item.path("acceptance_ears_json");
      if (earsNode.isArray()) {
        int cIdx = 1;
        for (JsonNode c : earsNode) {
          String cId;
          String cText;
          if (c.isObject()) {
            cId = cleanText(c.path("id").asText(""), 24);
            cText = cleanText(c.path("text").asText(""), 800);
          } else {
            cId = "";
            cText = cleanText(c.asText(""), 800);
          }
          if (cText.isEmpty()) continue;
          if (!cId.matches("REQ-[0-9]{2,4}")) cId = String.format("REQ-%03d", cIdx);
          clauses.add(new ClauseDraft(cId, normalizeEarsText(cText)));
          cIdx++;
        }
      }

      List<String> deps = new ArrayList<>();
      if (item.path("depends_on").isArray()) {
        for (JsonNode d : item.path("depends_on")) {
          String dc = d.asText("").trim();
          if (WBS_CODE.matcher(dc).matches() && !dc.equals(code)) deps.add(dc);
        }
      }

      byCode.put(code, new PackageDraft(
          code,
          title,
          cleanText(item.path("pbs_component_ref").asText(item.path("component").asText("")), 300),
          cleanText(item.path("story_backbone_step").asText(item.path("step").asText("")), 120),
          cleanSlice(item.path("release_slice").asText(defaultSlice)),
          cleanText(item.path("preconditions").asText(""), 2000),
          cleanText(item.path("out_of_scope").asText(""), 2000),
          cleanText(item.path("design_note").asText(""), 4000),
          opt,
          likely,
          pess,
          bv,
          tc,
          rr,
          resource,
          item.path("milestone").asBoolean(false),
          item.path("expedite").asBoolean(false),
          capsule,
          openQuestions,
          clauses,
          deps));
    }

    List<RaidDraft> risks = new ArrayList<>();
    JsonNode raidArray = root.has("risks") ? root.path("risks") : root.path("raid");
    if (raidArray.isArray()) {
      for (JsonNode r : raidArray) {
        if (!r.isObject()) continue;
        String rTitle = cleanText(r.path("title").asText(""), 300);
        if (rTitle.isEmpty()) continue;
        String kindRaw = r.path("raid_kind").asText(r.path("kind").asText("risk")).toLowerCase(Locale.ROOT);
        String kind = RAID_KINDS.contains(kindRaw) ? kindRaw : "risk";
        int likelihood = clampInt(r.path("likelihood_1_5").asInt(3), 1, 5);
        int impact = clampInt(r.path("impact_1_5").asInt(3), 1, 5);
        String mitigation = cleanText(r.path("mitigation_or_test").asText(r.path("mitigation").asText("")), 2000);
        risks.add(new RaidDraft(kind, rTitle, likelihood, impact, mitigation));
      }
    }

    return new ParsedPlan(sortByWbs(byCode.values()), risks);
  }

  private ParsedPlan parseMarkdownFallback(String stdout, String fallbackTitle) {
    Map<String, PackageDraft> byCode = new LinkedHashMap<>();
    List<ClauseDraft> globalReqs = new ArrayList<>();
    Matcher reqMatcher = MD_REQ_LINE.matcher(stdout);
    while (reqMatcher.find() && globalReqs.size() < 20) {
      globalReqs.add(new ClauseDraft(reqMatcher.group(1), normalizeEarsText(cleanText(reqMatcher.group(2), 600))));
    }

    Matcher wbsMatcher = MD_WBS_LINE.matcher(stdout);
    while (wbsMatcher.find() && byCode.size() < 40) {
      String code = wbsMatcher.group(1).trim();
      String title = cleanText(wbsMatcher.group(2).replaceAll("\\s+[-–—]\\s+.*$", ""), 300);
      if (!WBS_CODE.matcher(code).matches() || title.length() < 3 || byCode.containsKey(code)) continue;
      ClauseDraft clause = new ClauseDraft(
          String.format("REQ-%03d", byCode.size() + 1),
          "WHEN work package " + code + " is delivered, the system SHALL satisfy " + title + ".");
      byCode.put(code, new PackageDraft(
          code, title, "", "Implementation", "v1.0", "", "", "",
          10, 20, 35, 8, 5, 5, "agent", false, false, null,
          List.of(), List.of(clause), List.of()));
    }

    if (byCode.isEmpty()) {
      List<ClauseDraft> clauses = globalReqs.isEmpty()
          ? List.of(new ClauseDraft("REQ-001", "WHEN the specification is implemented, the system SHALL fulfill " + cleanText(fallbackTitle, 200) + "."))
          : globalReqs.subList(0, Math.min(5, globalReqs.size()));
      byCode.put("1", new PackageDraft(
          "1", cleanText(fallbackTitle, 300), "", "Implementation", "v1.0", "", "",
          cleanText(stdout, 3500), 15, 30, 50, 8, 6, 5, "agent", false, false, null,
          List.of(), clauses, List.of()));
    }
    return new ParsedPlan(sortByWbs(byCode.values()), List.of());
  }

  private void ingestPlan(long ownerId, String processId, String enclave, String repo, ParsedPlan parsed) {
    try {
      ObjectNode board = governance.board(ownerId, enclave, repo);
      int maxExistingRoot = 0;
      for (JsonNode existing : board.path("packages")) {
        String code = existing.path("wbs_code").asText("");
        int dot = code.indexOf('.');
        String rootPart = dot > 0 ? code.substring(0, dot) : code;
        try {
          maxExistingRoot = Math.max(maxExistingRoot, Integer.parseInt(rootPart));
        } catch (NumberFormatException ignored) {
          // ignore
        }
      }

      // Map incoming root numbers (e.g., 1, 2) onto free roots after maxExistingRoot so multiple specs coexist cleanly.
      Map<String, String> rootMap = new LinkedHashMap<>();
      int nextRoot = maxExistingRoot + 1;
      for (PackageDraft pkg : parsed.packages()) {
        int dot = pkg.wbsCode().indexOf('.');
        String root = dot > 0 ? pkg.wbsCode().substring(0, dot) : pkg.wbsCode();
        if (!rootMap.containsKey(root)) {
          rootMap.put(root, maxExistingRoot == 0 ? root : String.valueOf(nextRoot++));
        }
      }

      Map<String, String> rebasedCodes = new LinkedHashMap<>();
      for (PackageDraft pkg : parsed.packages()) {
        int dot = pkg.wbsCode().indexOf('.');
        String root = dot > 0 ? pkg.wbsCode().substring(0, dot) : pkg.wbsCode();
        String suffix = dot > 0 ? pkg.wbsCode().substring(dot) : "";
        String candidate = rootMap.get(root) + suffix;
        if (!WBS_CODE.matcher(candidate).matches()) candidate = String.valueOf(nextRoot++);
        rebasedCodes.put(pkg.wbsCode(), candidate);
      }

      Set<String> parentCodes = new LinkedHashSet<>();
      for (String code : rebasedCodes.values()) {
        int dot = code.lastIndexOf('.');
        if (dot > 0) parentCodes.add(code.substring(0, dot));
      }

      Map<String, UUID> idByOriginalCode = new LinkedHashMap<>();
      Map<String, UUID> idByRebasedCode = new LinkedHashMap<>();

      for (int i = 0; i < parsed.packages().size(); i++) {
        PackageDraft pkg = parsed.packages().get(i);
        UUID pkgId = deterministicUuid(processId, repo, "pkg", i);
        String rebased = rebasedCodes.get(pkg.wbsCode());
        UUID parentId = findParentId(rebased, idByRebasedCode);
        boolean isParent = parentCodes.contains(rebased);
        boolean readyOverCrest = !isParent && pkg.openQuestions().isEmpty() && !pkg.acceptanceEars().isEmpty();

        ObjectNode body = json.createObjectNode();
        body.put("wbs_code", rebased);
        body.put("title", pkg.title());
        if (parentId != null) body.put("parent_id", parentId.toString());
        else body.putNull("parent_id");
        body.put("pbs_component_ref", pkg.componentRef());
        body.put("story_backbone_step", pkg.storyStep());
        body.put("release_slice", pkg.releaseSlice());
        body.put("preconditions", pkg.preconditions());
        body.put("out_of_scope", pkg.outOfScope());
        body.put("design_note", pkg.designNote());
        body.put("pert_optimistic_min", pkg.optimisticMin());
        body.put("pert_likely_min", pkg.likelyMin());
        body.put("pert_pessimistic_min", pkg.pessimisticMin());
        body.put("wsjf_business_value", pkg.businessValue());
        body.put("wsjf_time_criticality", pkg.timeCriticality());
        body.put("wsjf_risk_reduction", pkg.riskReduction());
        body.put("resource", pkg.resource());
        body.put("milestone", pkg.milestone());
        body.put("expedite", pkg.expedite());
        if (pkg.changeCapsuleId() != null) body.put("change_capsule_id", pkg.changeCapsuleId());
        body.put("hill_position_pct", readyOverCrest ? 55 : 25);

        ArrayNode openQs = body.putArray("open_questions");
        pkg.openQuestions().forEach(openQs::add);

        ArrayNode ears = body.putArray("acceptance_ears_json");
        for (ClauseDraft clause : pkg.acceptanceEars()) {
          ears.addObject().put("id", clause.id()).put("text", clause.text());
        }

        governance.savePackage(ownerId, enclave, repo, pkgId, body);
        idByOriginalCode.put(pkg.wbsCode(), pkgId);
        idByRebasedCode.put(rebased, pkgId);
      }

      int linkIndex = 0;
      Set<String> seenPairs = new LinkedHashSet<>();
      for (PackageDraft pkg : parsed.packages()) {
        UUID successor = idByOriginalCode.get(pkg.wbsCode());
        if (successor == null) continue;
        for (String depCode : pkg.dependsOn()) {
          UUID predecessor = idByOriginalCode.get(depCode);
          if (predecessor == null || predecessor.equals(successor)) continue;
          String pairKey = predecessor + "->" + successor;
          if (!seenPairs.add(pairKey)) continue;
          UUID linkId = deterministicUuid(processId, repo, "link", linkIndex++);
          ObjectNode linkBody = json.createObjectNode()
              .put("predecessor_id", predecessor.toString())
              .put("successor_id", successor.toString())
              .put("relation_type", "FS")
              .put("lag_minutes", 0);
          try {
            governance.saveLink(ownerId, enclave, repo, linkId, linkBody);
          } catch (SweProblem cycleOrDuplicate) {
            log.debug("Skipped PDM link {} in spec plan {}: {}", pairKey, processId, cycleOrDuplicate.getMessage());
          }
        }
      }

      for (int i = 0; i < parsed.risks().size(); i++) {
        RaidDraft risk = parsed.risks().get(i);
        UUID raidId = deterministicUuid(processId, repo, "raid", i);
        ObjectNode raidBody = json.createObjectNode()
            .put("raid_kind", risk.kind())
            .put("title", risk.title())
            .put("likelihood_1_5", risk.likelihood())
            .put("impact_1_5", risk.impact())
            .put("mitigation_or_test", risk.mitigation())
            .put("owner_daci_driver", "human")
            .put("status", "open");
        governance.saveRegister(ownerId, enclave, repo, "raid", raidId, raidBody);
      }
    } catch (RuntimeException failure) {
      log.warn("Failed to materialize spec plan for process {}: {}", processId, failure.toString());
    }
  }

  private static UUID findParentId(String code, Map<String, UUID> idByRebasedCode) {
    int dot = code.lastIndexOf('.');
    while (dot > 0) {
      String prefix = code.substring(0, dot);
      UUID found = idByRebasedCode.get(prefix);
      if (found != null) return found;
      dot = prefix.lastIndexOf('.');
    }
    return null;
  }

  private static List<PackageDraft> sortByWbs(java.util.Collection<PackageDraft> items) {
    List<PackageDraft> list = new ArrayList<>(items);
    list.sort(Comparator.comparing(PackageDraft::wbsCode, SweSpecPlanIngestor::compareWbs));
    return list;
  }

  private static int compareWbs(String a, String b) {
    String[] ap = a.split("\\.");
    String[] bp = b.split("\\.");
    int len = Math.min(ap.length, bp.length);
    for (int i = 0; i < len; i++) {
      int cmp = Integer.compare(Integer.parseInt(ap[i]), Integer.parseInt(bp[i]));
      if (cmp != 0) return cmp;
    }
    return Integer.compare(ap.length, bp.length);
  }

  private static String normalizeEarsText(String text) {
    String trimmed = text.replaceAll("\\s+", " ").trim();
    if (trimmed.toLowerCase(Locale.ROOT).contains("shall")) return trimmed;
    return "WHEN implemented, the system SHALL " + trimmed;
  }

  private static String cleanSlice(String raw) {
    String s = cleanText(raw, 40);
    return s.isEmpty() ? "v1.0" : s;
  }

  private static String cleanText(String raw, int maxLen) {
    if (raw == null) return "";
    String cleaned = raw.replace("\u0000", "").trim();
    return cleaned.length() <= maxLen ? cleaned : cleaned.substring(0, maxLen).trim();
  }

  private static int clampInt(int value, int min, int max) {
    return Math.max(min, Math.min(max, value));
  }
}
