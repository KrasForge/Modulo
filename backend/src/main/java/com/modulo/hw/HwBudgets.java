package com.modulo.hw;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;

/**
 * Technical budgets from the leaves of the product up to the system. A block with children has what its children have together; what
 * somebody wrote as its own estimate counts only while no child says anything about that metric.
 */
final class HwBudgets {
  /** How the parts of a block come together. LEAST and MOST take the worst part; only for LEAST is a small number the bad one. */
  enum Rule { SUM, LEAST, MOST }

  /** Every other metric is a sum with an upper limit: current, area, cost, LUT, pins. */
  private static final Map<String, Rule> RULES = Map.of("fmax_mhz", Rule.LEAST, "slack_ns", Rule.LEAST, "jitter_ps", Rule.MOST, "junction_c", Rule.MOST, "droop_mv", Rule.MOST);
  private static final double HAIR = 1e-9;

  private HwBudgets() {}

  /** What the blocks need, with one row for each block and metric. */
  static ArrayNode rollup(ObjectMapper json, ArrayNode blocks, ArrayNode reports) {
    Map<String, Map<String, Double>> measured = measured(reports);
    Map<String, List<JsonNode>> children = new HashMap<>();
    Set<String> known = new HashSet<>();
    blocks.forEach(one -> known.add(one.path("block_id").asText()));
    List<JsonNode> roots = new ArrayList<>();
    for (JsonNode one : blocks) {
      String parent = one.path("parent_id").asText("");
      if (known.contains(parent)) children.computeIfAbsent(parent, k -> new ArrayList<>()).add(one);
      else roots.add(one);
    }
    ArrayNode rows = json.createArrayNode();
    roots.forEach(one -> walk(one, children, measured, rows));
    return rows;
  }

  /** The estimate and the measurement of one metric. A sum of measurements counts as one only when every part was measured. */
  private record Now(Double value, boolean measured) {}

  private static Map<String, Now> walk(JsonNode block, Map<String, List<JsonNode>> children, Map<String, Map<String, Double>> measured, ArrayNode rows) {
    String id = block.path("block_id").asText();
    Map<String, List<Now>> parts = new TreeMap<>();
    for (JsonNode child : children.getOrDefault(id, List.of())) {
      walk(child, children, measured, rows).forEach((metric, now) -> parts.computeIfAbsent(metric, k -> new ArrayList<>()).add(now));
    }
    Map<String, JsonNode> own = new TreeMap<>();
    block.path("tpm_budgets_json").forEach(one -> own.put(one.path("metric").asText(), one));
    Map<String, Double> tools = measured.getOrDefault(id, Map.of());
    Set<String> metrics = new TreeSet<>(own.keySet());
    metrics.addAll(parts.keySet());
    metrics.addAll(tools.keySet());
    Map<String, Now> result = new TreeMap<>();
    for (String metric : metrics) {
      Rule rule = RULES.getOrDefault(metric, Rule.SUM);
      JsonNode budget = own.get(metric);
      Double allocated = number(budget, "allocated");
      Double estimated = number(budget, "estimated");
      Double seen = tools.getOrDefault(metric, number(budget, "measured"));
      List<Now> below = parts.getOrDefault(metric, List.of());
      String from = "own";
      Now now = seen != null ? new Now(seen, true) : null;
      if (now != null && tools.containsKey(metric)) from = "report";
      if (now == null && !below.isEmpty()) {
        now = together(rule, below);
        from = "parts";
      }
      if (now == null && estimated != null) now = new Now(estimated, false);
      // Without a figure of its own, a part needs what it was given.
      Double needs = now != null ? now.value() : allocated;
      Double limit = allocated != null ? allocated : number(budget, "hard_max");
      ObjectNode row = rows.addObject().put("block_id", id).put("metric", metric).put("rule", rule.name().toLowerCase(java.util.Locale.ROOT));
      row.put("unit", budget == null ? unit(metric) : budget.path("unit").asText(""));
      row.put("allocated", allocated).put("hard_max", number(budget, "hard_max")).put("estimated", estimated);
      row.put("current", now == null ? null : now.value()).put("measured", now != null && now.measured()).put("from", now == null ? null : from);
      if (now != null && limit != null) {
        double margin = rule == Rule.LEAST ? now.value() - limit : limit - now.value();
        row.put("margin", margin).put("margin_pct", limit == 0 ? null : Double.valueOf(100 * margin / Math.abs(limit)));
      }
      row.put("over", now != null && (over(rule, now.value(), allocated) || over(rule, now.value(), number(budget, "hard_max"))));
      if (needs != null) result.put(metric, new Now(needs, now != null && now.measured()));
    }
    return result;
  }

  private static Now together(Rule rule, List<Now> parts) {
    double value = switch (rule) {
      case SUM -> parts.stream().mapToDouble(Now::value).sum();
      case LEAST -> parts.stream().mapToDouble(Now::value).min().orElseThrow();
      case MOST -> parts.stream().mapToDouble(Now::value).max().orElseThrow();
    };
    return new Now(value, parts.stream().allMatch(Now::measured));
  }

  private static boolean over(Rule rule, double value, Double limit) {
    if (limit == null) return false;
    double hair = HAIR * Math.max(1, Math.abs(limit));
    return rule == Rule.LEAST ? value < limit - hair : value > limit + hair;
  }

  private static Double number(JsonNode budget, String name) {
    return budget != null && budget.path(name).isNumber() ? budget.path(name).asDouble() : null;
  }

  private static String unit(String metric) {
    int at = metric.lastIndexOf('_');
    return at < 0 ? "" : Map.of("mhz", "MHz", "ns", "ns", "c", "°C", "mv", "mV", "um2", "µm²", "mw", "mW").getOrDefault(metric.substring(at + 1), "");
  }

  /** What the reports of a block say, as metrics. Of several reports, the worst figure counts. */
  private static Map<String, Map<String, Double>> measured(ArrayNode reports) {
    Map<String, Map<String, Double>> found = new HashMap<>();
    for (JsonNode one : reports) {
      Map<String, Double> own = found.computeIfAbsent(one.path("block_id").asText(), k -> new TreeMap<>());
      JsonNode said = one.path("summary");
      said.path("utilization").fields().forEachRemaining(use -> {
        if (use.getValue().path("used").isNumber()) own.merge(use.getKey().toLowerCase(java.util.Locale.ROOT), use.getValue().path("used").asDouble(), Math::max);
      });
      for (JsonNode clock : said.path("clocks")) if (clock.path("achieved_mhz").isNumber()) own.merge("fmax_mhz", clock.path("achieved_mhz").asDouble(), Math::min);
      if (said.path("wns_ns").isNumber()) own.merge("slack_ns", said.path("wns_ns").asDouble(), Math::min);
      if (said.path("peak_junction_c").isNumber()) own.merge("junction_c", said.path("peak_junction_c").asDouble(), Math::max);
      if (said.path("worst_droop_mv").isNumber()) own.merge("droop_mv", said.path("worst_droop_mv").asDouble(), Math::max);
      if (said.path("area_um2").isNumber()) own.merge("area_um2", said.path("area_um2").asDouble(), Math::max);
      if (said.path("power_w").isNumber()) own.merge("power_mw", said.path("power_w").asDouble() * 1000, Math::max);
    }
    return found;
  }
}
