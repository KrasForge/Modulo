package com.modulo.swe.deploy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.swe.SweSource;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.Deque;
import java.util.HashMap;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Deterministic wave compiler for SWE Agent Wave Deployment (PR #168-C).
 *
 * <p>Enforces DEPLOY-INV-02 (downhill, EARS-backed, open-question-free, DSM-cycle-free) and
 * DEPLOY-INV-03 (disjoint predicted mutable file touch-sets per wave, bounded by
 * {@code maxActiveWorktrees}, ordered by descending WSJF and PDM dependencies).
 */
public final class SweWavePartitioner {
  public static final int CREST = 50;
  public static final int DEFAULT_MAX_WORKTREES = 4;

  private static final Pattern FILE_TOKEN = Pattern.compile(
      "(?<![A-Za-z0-9_.-])([A-Za-z0-9_.-]+(?:/[A-Za-z0-9_.-]+)+\\.(?:java|ts|tsx|js|jsx|mjs|cjs|py|rs|sql|json|md|yml|yaml|toml|go|kt|c|h|cpp|hpp|sh|css|html))");
  private static final Pattern NON_SLUG = Pattern.compile("[^a-z0-9]+");

  private SweWavePartitioner() {}

  public record BlockedPackage(
      String packageId,
      String wbsCode,
      String title,
      int hillPositionPct,
      String component,
      List<String> reasons,
      List<String> cycleModules) {}

  public record PlannedCell(
      String packageId,
      String wbsCode,
      String title,
      int waveIndex,
      double wsjf,
      boolean expedite,
      String component,
      List<String> predictedFiles,
      String worktreeBranch,
      String parentBranch,
      List<String> stackedAfterWbsCodes,
      List<String> dependencyWbsCodes) {}

  public record CompiledWave(
      int waveIndex,
      String label,
      List<PlannedCell> cells) {}

  public record Compilation(
      String planId,
      String repo,
      String baseCommitSha,
      String capsuleSha256,
      List<CompiledWave> waves,
      List<BlockedPackage> heldBack,
      List<List<String>> dsmCycles) {}

  /** Finds all strongly connected components of size >= 2 in a DSM module graph (Tarjan's SCC). */
  public static List<List<String>> findDsmCycles(SweSource.Graph graph) {
    if (graph == null || graph.modules().isEmpty() || graph.edges().isEmpty()) {
      return List.of();
    }
    int n = graph.modules().size();
    List<List<Integer>> adj = new ArrayList<>(n);
    for (int i = 0; i < n; i++) adj.add(new ArrayList<>());
    for (SweSource.Edge edge : graph.edges()) {
      if (edge.from() >= 0 && edge.from() < n && edge.to() >= 0 && edge.to() < n) {
        adj.get(edge.from()).add(edge.to());
      }
    }

    int[] index = new int[n];
    int[] lowlink = new int[n];
    boolean[] onStack = new boolean[n];
    for (int i = 0; i < n; i++) index[i] = -1;
    Deque<Integer> stack = new ArrayDeque<>();
    List<List<String>> cycles = new ArrayList<>();
    int[] currentIndex = {0};

    for (int v = 0; v < n; v++) {
      if (index[v] == -1) {
        strongConnect(v, adj, index, lowlink, onStack, stack, currentIndex, graph.modules(), cycles);
      }
    }
    return cycles;
  }

  private static void strongConnect(
      int v,
      List<List<Integer>> adj,
      int[] index,
      int[] lowlink,
      boolean[] onStack,
      Deque<Integer> stack,
      int[] currentIndex,
      List<SweSource.Module> modules,
      List<List<String>> cycles) {
    index[v] = currentIndex[0];
    lowlink[v] = currentIndex[0];
    currentIndex[0]++;
    stack.push(v);
    onStack[v] = true;

    for (int w : adj.get(v)) {
      if (index[w] == -1) {
        strongConnect(w, adj, index, lowlink, onStack, stack, currentIndex, modules, cycles);
        lowlink[v] = Math.min(lowlink[v], lowlink[w]);
      } else if (onStack[w]) {
        lowlink[v] = Math.min(lowlink[v], index[w]);
      }
    }

    if (lowlink[v] == index[v]) {
      List<String> component = new ArrayList<>();
      int w;
      do {
        w = stack.pop();
        onStack[w] = false;
        component.add(modules.get(w).name());
      } while (w != v);
      if (component.size() >= 2) {
        component.sort(String::compareTo);
        cycles.add(List.copyOf(component));
      }
    }
  }

  /**
   * Compiles a deterministic wave deployment plan from WBS packages, PDM links, and optional DSM cycles.
   */
  public static Compilation compile(
      ObjectMapper json,
      String repo,
      String releaseSlice,
      String baseCommitSha,
      List<JsonNode> allPackages,
      List<JsonNode> allLinks,
      Set<String> requestedPackageIds,
      List<List<String>> dsmCycles,
      int maxActiveWorktrees) {
    int maxSlots = Math.max(1, Math.min(8, maxActiveWorktrees <= 0 ? DEFAULT_MAX_WORKTREES : maxActiveWorktrees));
    String safeCommit = (baseCommitSha == null || baseCommitSha.isBlank()) ? "head" : baseCommitSha.trim();
    String planSlug = slug((releaseSlice == null || releaseSlice.isBlank()) ? repo : repo + "-" + releaseSlice);
    String planId = planSlug.isEmpty() ? "plan" : planSlug;

    Set<String> parentIds = new HashSet<>();
    Map<String, JsonNode> byId = new LinkedHashMap<>();
    for (JsonNode pkg : allPackages) {
      String id = pkg.path("package_id").asText("");
      if (!id.isEmpty()) byId.put(id, pkg);
      String parentId = pkg.path("parent_id").asText("");
      if (!parentId.isEmpty()) parentIds.add(parentId);
    }

    boolean explicitSelection = requestedPackageIds != null && !requestedPackageIds.isEmpty();
    List<JsonNode> candidates = new ArrayList<>();
    for (JsonNode pkg : allPackages) {
      String id = pkg.path("package_id").asText("");
      if (explicitSelection) {
        if (!requestedPackageIds.contains(id)) continue;
      } else {
        if (parentIds.contains(id)) continue;
        if (pkg.path("milestone").asBoolean(false)) continue;
        if ("merged".equals(pkg.path("status").asText(""))) continue;
        if (releaseSlice != null && !releaseSlice.isBlank()
            && !releaseSlice.equals(pkg.path("release_slice").asText(""))) {
          continue;
        }
      }
      candidates.add(pkg);
    }

    Set<String> cyclicModules = new LinkedHashSet<>();
    if (dsmCycles != null) {
      for (List<String> cycle : dsmCycles) {
        cyclicModules.addAll(cycle);
      }
    }

    List<JsonNode> ready = new ArrayList<>();
    List<BlockedPackage> heldBack = new ArrayList<>();
    for (JsonNode pkg : candidates) {
      List<String> reasons = new ArrayList<>();
      int hill = pkg.path("hill_position_pct").asInt(0);
      if (hill < CREST) reasons.add("uphill");
      if (pkg.path("acceptance_ears_json").isEmpty()) reasons.add("missing_ears");
      if (!pkg.path("open_questions").isEmpty()) reasons.add("open_questions");

      String component = pkg.path("pbs_component_ref").asText("").trim();
      List<String> matchedCycles = matchingCycleModules(component, cyclicModules);
      if (!matchedCycles.isEmpty()) reasons.add("dsm_cycle");

      if (!reasons.isEmpty()) {
        heldBack.add(new BlockedPackage(
            pkg.path("package_id").asText(""),
            pkg.path("wbs_code").asText(""),
            pkg.path("title").asText(""),
            hill,
            component,
            List.copyOf(reasons),
            matchedCycles));
      } else {
        ready.add(pkg);
      }
    }

    // Map PDM dependencies among ready packages
    Set<String> readyIds = new HashSet<>();
    for (JsonNode pkg : ready) readyIds.add(pkg.path("package_id").asText(""));
    Map<String, List<DepEdge>> preds = new HashMap<>();
    for (JsonNode link : allLinks) {
      String pred = link.path("predecessor_id").asText("");
      String succ = link.path("successor_id").asText("");
      String rel = link.path("relation_type").asText("FS");
      if (readyIds.contains(pred) && readyIds.contains(succ)) {
        preds.computeIfAbsent(succ, k -> new ArrayList<>()).add(new DepEdge(pred, rel));
      }
    }

    // Compute predicted mutable file sets F(p)
    Map<String, List<String>> touchSets = new HashMap<>();
    for (JsonNode pkg : ready) {
      touchSets.put(pkg.path("package_id").asText(""), predictMutableFiles(pkg));
    }

    // Sort ready packages topologically with descending WSJF tie-breaking
    Map<String, Integer> inDegree = new HashMap<>();
    Map<String, List<String>> succs = new HashMap<>();
    for (String id : readyIds) inDegree.put(id, 0);
    for (Map.Entry<String, List<DepEdge>> entry : preds.entrySet()) {
      String succ = entry.getKey();
      for (DepEdge edge : entry.getValue()) {
        succs.computeIfAbsent(edge.predecessorId(), k -> new ArrayList<>()).add(succ);
        inDegree.merge(succ, 1, Integer::sum);
      }
    }

    Comparator<JsonNode> byPriority = Comparator
        .comparing((JsonNode p) -> p.path("expedite").asBoolean(false), Comparator.reverseOrder())
        .thenComparingDouble((JsonNode p) -> wsjf(p)).reversed()
        .thenComparing(p -> p.path("wbs_code").asText(""));

    List<JsonNode> ordered = new ArrayList<>();
    List<JsonNode> available = new ArrayList<>();
    for (JsonNode pkg : ready) {
      if (inDegree.getOrDefault(pkg.path("package_id").asText(""), 0) == 0) {
        available.add(pkg);
      }
    }
    Set<String> emitted = new HashSet<>();
    while (!available.isEmpty()) {
      available.sort(byPriority);
      JsonNode next = available.remove(0);
      String id = next.path("package_id").asText("");
      ordered.add(next);
      emitted.add(id);
      for (String succId : succs.getOrDefault(id, List.of())) {
        int left = inDegree.merge(succId, -1, Integer::sum);
        if (left == 0 && byId.containsKey(succId)) {
          available.add(byId.get(succId));
        }
      }
    }
    // Defensive fallback if PDM had any unexpected cycle
    for (JsonNode pkg : ready) {
      if (!emitted.contains(pkg.path("package_id").asText(""))) {
        ordered.add(pkg);
      }
    }

    // Greedy wave packing with DEPLOY-INV-03 disjoint write-sets and maxSlots cap
    List<List<PlannedCell>> waveBuckets = new ArrayList<>();
    Map<String, PlannedCell> assigned = new HashMap<>();

    for (JsonNode pkg : ordered) {
      String id = pkg.path("package_id").asText("");
      String wbsCode = pkg.path("wbs_code").asText("");
      String title = pkg.path("title").asText("");
      List<String> files = touchSets.getOrDefault(id, List.of());

      int minWave = 0;
      List<String> depWbs = new ArrayList<>();
      for (DepEdge edge : preds.getOrDefault(id, List.of())) {
        PlannedCell predCell = assigned.get(edge.predecessorId());
        if (predCell != null) {
          depWbs.add(predCell.wbsCode());
          int required = "SS".equals(edge.relationType()) ? predCell.waveIndex() : predCell.waveIndex() + 1;
          minWave = Math.max(minWave, required);
        }
      }

      int chosenWave = minWave;
      List<String> stackedAfter = new ArrayList<>();
      String parentBranch = "main";

      while (true) {
        while (waveBuckets.size() <= chosenWave) {
          waveBuckets.add(new ArrayList<>());
        }
        List<PlannedCell> bucket = waveBuckets.get(chosenWave);
        List<PlannedCell> collisions = new ArrayList<>();
        for (PlannedCell existing : bucket) {
          if (touchSetsOverlap(files, existing.predictedFiles())) {
            collisions.add(existing);
          }
        }
        if (bucket.size() < maxSlots && collisions.isEmpty()) {
          break;
        }
        if (!collisions.isEmpty()) {
          for (PlannedCell col : collisions) {
            if (!stackedAfter.contains(col.wbsCode())) {
              stackedAfter.add(col.wbsCode());
            }
          }
          parentBranch = collisions.get(0).worktreeBranch();
        }
        chosenWave++;
      }

      String changeSlug = changeId(pkg);
      String branch = chosenWave == 0
          ? "agent/" + changeSlug
          : "stack/" + planId + "/wave-" + chosenWave + "/" + changeSlug;
      if (chosenWave > 0 && "main".equals(parentBranch) && !depWbs.isEmpty()) {
        for (DepEdge edge : preds.getOrDefault(id, List.of())) {
          PlannedCell predCell = assigned.get(edge.predecessorId());
          if (predCell != null) {
            parentBranch = predCell.worktreeBranch();
            break;
          }
        }
      }

      PlannedCell cell = new PlannedCell(
          id,
          wbsCode,
          title,
          chosenWave,
          Math.round(wsjf(pkg) * 100.0) / 100.0,
          pkg.path("expedite").asBoolean(false),
          pkg.path("pbs_component_ref").asText("").trim(),
          files,
          branch,
          parentBranch,
          List.copyOf(stackedAfter),
          List.copyOf(depWbs));
      waveBuckets.get(chosenWave).add(cell);
      assigned.put(id, cell);
    }

    List<CompiledWave> waves = new ArrayList<>();
    for (int i = 0; i < waveBuckets.size(); i++) {
      if (!waveBuckets.get(i).isEmpty()) {
        String label = i == 0 ? "Wave 0 — Immediate parallel worktrees" : "Wave " + i + " — Stacked follow-up";
        waves.add(new CompiledWave(i, label, List.copyOf(waveBuckets.get(i))));
      }
    }

    String capsuleSha256 = computeCapsuleSha256(json, repo, safeCommit, ready);
    return new Compilation(
        planId,
        repo,
        safeCommit,
        capsuleSha256,
        List.copyOf(waves),
        List.copyOf(heldBack),
        dsmCycles == null ? List.of() : List.copyOf(dsmCycles));
  }

  /** Extracts predicted mutable file / folder paths for a WBS package. */
  public static List<String> predictMutableFiles(JsonNode pkg) {
    Set<String> paths = new TreeSet<>();
    String component = pkg.path("pbs_component_ref").asText("").trim();
    if (!component.isEmpty()) {
      for (String part : component.split("[,;\\n]+")) {
        String normalized = normalizePath(part);
        if (!normalized.isEmpty()) paths.add(normalized);
      }
    }
    extractFileTokens(pkg.path("design_note").asText(""), paths);
    extractFileTokens(pkg.path("preconditions").asText(""), paths);
    for (JsonNode clause : pkg.path("acceptance_ears_json")) {
      extractFileTokens(clause.path("text").asText(""), paths);
    }
    if (paths.isEmpty()) {
      String code = pkg.path("wbs_code").asText("pkg").trim();
      paths.add("wbs/" + (code.isEmpty() ? "unknown" : code));
    }
    return List.copyOf(paths);
  }

  private static void extractFileTokens(String text, Set<String> out) {
    if (text == null || text.isBlank()) return;
    Matcher matcher = FILE_TOKEN.matcher(text);
    while (matcher.find()) {
      String normalized = normalizePath(matcher.group(1));
      if (!normalized.isEmpty()) out.add(normalized);
    }
  }

  static String normalizePath(String raw) {
    if (raw == null) return "";
    String cleaned = raw.trim().replace('\\', '/');
    while (cleaned.startsWith("./")) cleaned = cleaned.substring(2);
    while (cleaned.startsWith("/")) cleaned = cleaned.substring(1);
    return cleaned;
  }

  /** Returns true if two predicted file/folder touch-sets intersect or nest under the same folder prefix. */
  public static boolean touchSetsOverlap(List<String> first, List<String> second) {
    for (String a : first) {
      for (String b : second) {
        if (pathsCollide(a, b)) return true;
      }
    }
    return false;
  }

  private static boolean pathsCollide(String a, String b) {
    if (a.equalsIgnoreCase(b)) return true;
    String aDir = a.endsWith("/") ? a : a + "/";
    String bDir = b.endsWith("/") ? b : b + "/";
    return b.startsWith(aDir) || a.startsWith(bDir);
  }

  private static List<String> matchingCycleModules(String component, Set<String> cyclicModules) {
    if (component.isEmpty() || cyclicModules.isEmpty()) return List.of();
    List<String> hits = new ArrayList<>();
    for (String part : component.split("[,;\\n]+")) {
      String norm = normalizePath(part);
      if (norm.isEmpty()) continue;
      for (String mod : cyclicModules) {
        String normMod = normalizePath(mod);
        if (pathsCollide(norm, normMod)) {
          if (!hits.contains(mod)) hits.add(mod);
        }
      }
    }
    return List.copyOf(hits);
  }

  public static double wsjf(JsonNode pkg) {
    double bv = pkg.path("wsjf_business_value").asDouble(5);
    double tc = pkg.path("wsjf_time_criticality").asDouble(5);
    double rr = pkg.path("wsjf_risk_reduction").asDouble(5);
    double opt = pkg.path("pert_optimistic_min").asDouble(30);
    double likely = pkg.path("pert_likely_min").asDouble(60);
    double pess = pkg.path("pert_pessimistic_min").asDouble(120);
    double expectedHours = Math.max(0.25, ((opt + 4.0 * likely + pess) / 6.0) / 60.0);
    return (bv + tc + rr) / expectedHours;
  }

  public static String changeId(JsonNode pkg) {
    String explicit = pkg.path("change_capsule_id").asText("").trim();
    if (!explicit.isEmpty()) return explicit;
    String code = pkg.path("wbs_code").asText("pkg").replace('.', '-');
    String title = slug(pkg.path("title").asText("work"));
    String combined = "wbs-" + code + (title.isEmpty() ? "" : "-" + title);
    return combined.length() > 64 ? combined.substring(0, 64).replaceAll("-+$", "") : combined;
  }

  private static String slug(String raw) {
    if (raw == null) return "";
    String s = NON_SLUG.matcher(raw.toLowerCase(Locale.ROOT)).replaceAll("-");
    s = s.replaceAll("^-+|-+$", "");
    return s.length() > 48 ? s.substring(0, 48).replaceAll("-+$", "") : s;
  }

  public static String computeCapsuleSha256(ObjectMapper json, String repo, String baseCommitSha, List<JsonNode> packages) {
    ObjectNode root = json.createObjectNode();
    root.put("repo", repo);
    root.put("base_commit_sha", baseCommitSha);
    ArrayNode arr = root.putArray("packages");
    packages.stream()
        .sorted(Comparator.comparing(p -> p.path("package_id").asText("")))
        .forEach(p -> {
          ObjectNode item = arr.addObject();
          item.put("package_id", p.path("package_id").asText(""));
          item.put("wbs_code", p.path("wbs_code").asText(""));
          item.put("title", p.path("title").asText(""));
          item.put("revision", p.path("revision").asLong(1));
          item.put("hill_position_pct", p.path("hill_position_pct").asInt(0));
          item.put("pbs_component_ref", p.path("pbs_component_ref").asText(""));
          item.put("design_note", p.path("design_note").asText(""));
          item.set("acceptance_ears_json", p.path("acceptance_ears_json"));
          item.set("open_questions", p.path("open_questions"));
        });
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      byte[] digest = md.digest(json.writeValueAsString(root).getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(digest);
    } catch (Exception e) {
      throw new IllegalStateException("Failed to hash deployment capsule", e);
    }
  }

  private record DepEdge(String predecessorId, String relationType) {}
}
