package com.modulo.hw;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.swe.SweProblem;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import javax.xml.parsers.DocumentBuilderFactory;
import org.w3c.dom.Element;
import org.w3c.dom.NodeList;

/**
 * Reads what hardware tools write: KiCad, nextpnr, Vivado, OpenSTA, SymbiYosys, Yosys, Verilator, LibreLane and Morphe. A report that
 * leaves something out that it would have to say is refused, because an incomplete report must not look like a good one.
 */
final class HwReports {
  static final int MOST_ROWS = 300;

  /** @param result pass, warn, fail, or none for something that has no verdict */
  record Report(String tool, String result, ObjectNode summary) {}

  private final ObjectMapper json;

  HwReports(ObjectMapper json) {
    this.json = json;
  }

  Report read(String kind, String name, byte[] content) {
    return switch (kind) {
      case "erc", "drc" -> kicad(kind, object(content));
      case "netlist" -> netlist(content);
      case "bom" -> bom(text(content));
      case "timing" -> timing(content);
      case "formal" -> formal(text(content));
      case "lint" -> lint(text(content));
      case "physical" -> physical(object(content));
      case "physics" -> physics(object(content));
      case "rdl" -> {
        ObjectNode map = HwRegisters.parse(json, text(content));
        yield new Report("SystemRDL", "none", map);
      }
      case "regmap" -> new Report("generated file", "none", HwRegisters.generated(json, name, text(content)));
      case "rtl" -> new Report("source", "none", json.valueToTree(HwRtl.read(name, text(content))));
      case "capture", "simulation" -> new HwSignals(json).capture(content);
      case "audio" -> new HwSignals(json).audio(content);
      case "dsp" -> dsp(object(content));
      default -> throw new SweProblem(400, "unknown_kind");
    };
  }

  static SweProblem unreadable(String why) {
    return new SweProblem(422, "report_unreadable", Map.of("reason", why));
  }

  static String text(byte[] content) {
    String text = new String(content, StandardCharsets.UTF_8);
    if (text.indexOf(0) >= 0) throw unreadable("not_text");
    return text.startsWith("\uFEFF") ? text.substring(1) : text;
  }

  private JsonNode object(byte[] content) {
    try {
      JsonNode read = json.readTree(content);
      if (read == null || !read.isObject()) throw unreadable("not_an_object");
      return read;
    } catch (IOException broken) {
      throw unreadable("not_json");
    }
  }

  // ------------------------------------------------------------------- KiCad

  private Report kicad(String kind, JsonNode data) {
    if (!data.path("$schema").asText().equals("https://schemas.kicad.org/" + kind + ".v1.json")) throw unreadable("not_a_kicad_" + kind + "_report");
    Set<String> severities = new TreeSet<>();
    data.path("included_severities").forEach(one -> severities.add(one.asText()));
    if (!severities.containsAll(Set.of("error", "warning", "exclusion"))) throw unreadable("severities_left_out");
    List<JsonNode> found = new ArrayList<>();
    List<String> places = new ArrayList<>();
    if (kind.equals("erc")) {
      if (data.path("sheets").isEmpty()) throw unreadable("no_sheets");
      for (JsonNode sheet : data.path("sheets")) {
        for (JsonNode one : sheet.path("violations")) {
          found.add(one);
          places.add(sheet.path("path").asText());
        }
      }
    } else {
      for (String list : List.of("violations", "unconnected_items", "schematic_parity")) {
        if (!data.path(list).isArray()) throw unreadable("no_" + list);
        for (JsonNode one : data.path(list)) {
          found.add(one);
          places.add(list);
        }
      }
    }
    ObjectNode summary = json.createObjectNode().put("source", data.path("source").asText()).put("date", data.path("date").asText());
    ArrayNode rows = json.createArrayNode();
    int errors = 0;
    int warnings = 0;
    int excluded = 0;
    for (int i = 0; i < found.size(); i++) {
      JsonNode one = found.get(i);
      boolean out = one.path("excluded").asBoolean();
      boolean warning = one.path("severity").asText().equals("warning");
      if (out) excluded++;
      else if (warning) warnings++;
      else errors++;
      if (rows.size() < MOST_ROWS) {
        rows.addObject().put("type", one.path("type").asText()).put("text", one.path("description").asText())
            .put("severity", out ? "excluded" : warning ? "warning" : "error").put("place", places.get(i))
            .put("item", one.path("items").path(0).path("description").asText());
      }
    }
    summary.put("errors", errors).put("warnings", warnings).put("excluded", excluded);
    ArrayNode ignored = summary.putArray("ignored");
    data.path("ignored_checks").forEach(one -> ignored.add(one.path("description").asText()));
    summary.set("violations", rows);
    return new Report("KiCad " + data.path("kicad_version").asText(), errors > 0 ? "fail" : warnings + excluded > 0 ? "warn" : "pass", summary);
  }

  private static final Pattern POWER = Pattern.compile("(?i)^/?([+-]?\\d+V\\d*|[+-]?V\\d+V?\\d*|(A|D|P)?(VCC|VDD|VSS|VEE|GND)\\w*|VIN\\w*|VBUS\\w*|VREF\\w*|V\\d+V\\d+\\w*|\\w*_(\\d+V\\d*|FUSED|GND))$");
  private static final Pattern BUS = Pattern.compile("(?i)(^|[/_])(SCL|SDA|SCK|SCLK|MOSI|MISO|COPI|CIPO|CS\\w*|TX\\w*|RX\\w*|CAN[HL]\\w*|BCLK|LRCK|WS|SD(IN|OUT)?|MCLK|D[PM+-]|USB\\w*|TCK|TMS|TDI|TDO|SWDIO|SWCLK)$|[\\[_]?\\d+\\]?$");

  /** The nets between the sheets of a schematic. A net inside one sheet is no interface. */
  private Report netlist(byte[] content) {
    Element root;
    try {
      DocumentBuilderFactory factory = DocumentBuilderFactory.newInstance();
      factory.setFeature("http://apache.org/xml/features/disallow-doctype-decl", true);
      factory.setExpandEntityReferences(false);
      var builder = factory.newDocumentBuilder();
      builder.setErrorHandler(null);
      root = builder.parse(new ByteArrayInputStream(content)).getDocumentElement();
    } catch (Exception broken) {
      throw unreadable("not_a_kicad_xml_netlist");
    }
    NodeList components = root.getElementsByTagName("comp");
    NodeList nets = root.getElementsByTagName("net");
    if (!root.getTagName().equals("export") || nets.getLength() == 0) throw unreadable("not_a_kicad_xml_netlist");
    Map<String, String> sheetOf = new LinkedHashMap<>();
    Map<String, Integer> counts = new TreeMap<>();
    for (int i = 0; i < components.getLength(); i++) {
      Element one = (Element) components.item(i);
      NodeList path = one.getElementsByTagName("sheetpath");
      String sheet = path.getLength() == 0 ? "/" : ((Element) path.item(0)).getAttribute("names");
      sheetOf.put(one.getAttribute("ref"), sheet);
      counts.merge(sheet, 1, Integer::sum);
    }
    ObjectNode summary = json.createObjectNode().put("components", components.getLength()).put("nets", nets.getLength());
    ArrayNode sheets = summary.putArray("sheets");
    counts.forEach((sheet, count) -> sheets.addObject().put("name", sheet).put("components", count));
    ArrayNode shared = summary.putArray("shared");
    for (int i = 0; i < nets.getLength(); i++) {
      Element net = (Element) nets.item(i);
      Set<String> touched = new TreeSet<>();
      NodeList pins = net.getElementsByTagName("node");
      for (int k = 0; k < pins.getLength(); k++) {
        String sheet = sheetOf.get(((Element) pins.item(k)).getAttribute("ref"));
        if (sheet != null) touched.add(sheet);
      }
      if (touched.size() < 2 || shared.size() >= 2000) continue;
      String name = net.getAttribute("name");
      ObjectNode one = shared.addObject().put("net", name)
          .put("kind", POWER.matcher(name).matches() || net.getAttribute("class").contains("Power") ? "power" : BUS.matcher(name).find() ? "bus" : "signal");
      touched.forEach(one.putArray("sheets")::add);
    }
    NodeList tool = root.getElementsByTagName("tool");
    return new Report(tool.getLength() == 0 ? "KiCad" : tool.item(0).getTextContent().trim(), "none", summary);
  }

  // --------------------------------------------------------------------- BOM

  private static final Map<String, List<String>> COLUMNS = Map.of(
      "references", List.of("reference(s)", "references", "reference", "refs", "designator", "designators"), "quantity", List.of("qty", "quantity", "quantity per pcb", "qnty"),
      "value", List.of("value", "comment", "val"), "footprint", List.of("footprint", "package"), "manufacturer", List.of("manufacturer", "mfr"),
      "mpn", List.of("mpn", "manufacturer part number", "mfr. part #", "mpn_or_selection_gate", "manufacturer_part_number", "part number"),
      "lifecycle", List.of("lifecycle", "life cycle", "lifecycle status", "part status"), "moq", List.of("moq", "minimum order", "min. order"),
      "msl", List.of("msl", "moisture sensitivity level"), "alternates", List.of("alternates", "alternate", "alternate mpn", "alternate mpns", "second source", "alt mpn"));
  private static final List<String> BOM_FIELDS = List.of("references", "quantity", "value", "footprint", "manufacturer", "mpn", "lifecycle", "moq", "msl", "alternates");

  private Report bom(String text) {
    List<List<String>> table = csv(text);
    int head = 0;
    Map<String, Integer> at = new LinkedHashMap<>();
    for (; head < Math.min(table.size(), 12) && !at.containsKey("references"); head++) {
      at.clear();
      List<String> names = table.get(head).stream().map(one -> one.trim().toLowerCase(Locale.ROOT)).toList();
      COLUMNS.forEach((field, known) -> known.stream().filter(names::contains).findFirst().ifPresent(name -> at.put(field, names.indexOf(name))));
    }
    if (!at.containsKey("references")) throw unreadable("no_reference_column");
    int dnp = table.get(head - 1).stream().map(one -> one.trim().toLowerCase(Locale.ROOT)).toList().indexOf("dnp");
    // A file with one row for each part is joined to one line for each part number.
    Map<String, ObjectNode> lines = new LinkedHashMap<>();
    for (List<String> row : table.subList(head, table.size())) {
      Map<String, String> cell = new LinkedHashMap<>();
      at.forEach((field, column) -> cell.put(field, column < row.size() ? row.get(column).trim() : ""));
      List<String> references = List.of(cell.get("references").split("[,;\\s]+")).stream().filter(one -> !one.isBlank()).toList();
      if (references.isEmpty() || dnp >= 0 && dnp < row.size() && Set.of("true", "yes", "1", "dnp", "x").contains(row.get(dnp).trim().toLowerCase(Locale.ROOT))) continue;
      String key = String.join("\u0001", cell.getOrDefault("mpn", ""), cell.getOrDefault("value", ""), cell.getOrDefault("footprint", ""));
      ObjectNode line = lines.computeIfAbsent(key, k -> {
        ObjectNode fresh = json.createObjectNode();
        fresh.putArray("references");
        for (String field : BOM_FIELDS) if (!Set.of("references", "quantity").contains(field)) fresh.put(field, cell.getOrDefault(field, ""));
        return fresh;
      });
      ArrayNode refs = (ArrayNode) line.path("references");
      references.forEach(refs::add);
      line.put("quantity", refs.size());
    }
    if (lines.isEmpty()) throw unreadable("no_parts");
    ObjectNode summary = json.createObjectNode();
    ArrayNode known = summary.putArray("columns");
    BOM_FIELDS.stream().filter(at::containsKey).forEach(known::add);
    ArrayNode rows = summary.putArray("lines");
    lines.values().stream().limit(2000).forEach(rows::add);
    return new Report("BOM", "none", summary);
  }

  /** RFC 4180, with a comma, a semicolon or a tab between the cells. */
  static List<List<String>> csv(String text) {
    String first = text.lines().filter(line -> !line.isBlank()).findFirst().orElse("");
    char comma = List.of(',', ';', '\t').stream().max(java.util.Comparator.comparingLong(one -> first.chars().filter(c -> c == one).count())).get();
    List<List<String>> rows = new ArrayList<>();
    List<String> row = new ArrayList<>();
    StringBuilder cell = new StringBuilder();
    boolean quoted = false;
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if (quoted) {
        if (c != '"') cell.append(c);
        else if (i + 1 < text.length() && text.charAt(i + 1) == '"') cell.append(text.charAt(i++));
        else quoted = false;
      } else if (c == '"') quoted = true;
      else if (c == comma || c == '\n') {
        row.add(cell.toString());
        cell.setLength(0);
        if (c == '\n') {
          rows.add(row);
          row = new ArrayList<>();
        }
      } else if (c != '\r') cell.append(c);
    }
    if (cell.length() > 0 || !row.isEmpty()) {
      row.add(cell.toString());
      rows.add(row);
    }
    return rows;
  }

  // ------------------------------------------------------------------ timing

  private static final Pattern RESOURCE = Pattern.compile("(?i)(slice )?(luts?|clb luts|lut4s?|lcs?|ice40_lc|trellis_comb|registers|slice registers|clb registers|ffs?|dffs?|trellis_ff|"
      + "block ram tile|bram|icestorm_ram|dp16kd|bsram|dsps?|dsp48\\w*|icestorm_dsp|mult18x18d?|bonded iob|io|ios|sb_io|trellis_io|iob)\\*?");

  private static String resource(String name) {
    if (!RESOURCE.matcher(name.trim()).matches()) return null;
    String low = name.toLowerCase(Locale.ROOT);
    if (low.contains("io")) return "io";
    if (low.contains("dsp") || low.contains("mult")) return "dsp";
    if (low.contains("ram") || low.contains("dp16")) return "bram";
    return low.contains("reg") || low.contains("ff") ? "ff" : "lut";
  }

  private Report timing(byte[] content) {
    ObjectNode summary = json.createObjectNode();
    summary.putArray("clocks");
    summary.putArray("paths");
    summary.putObject("utilization");
    String text = text(content);
    String tool;
    if (text.stripLeading().startsWith("{")) tool = nextpnr(object(content), summary);
    else tool = staReport(text, summary);
    boolean hasSlack = summary.hasNonNull("wns_ns");
    if (!hasSlack && summary.path("clocks").isEmpty() && summary.path("utilization").isEmpty()) throw unreadable("no_timing_and_no_utilization");
    boolean missed = hasSlack && summary.path("wns_ns").asDouble() < 0 || hasSlack && summary.path("whs_ns").asDouble(0) < 0;
    boolean bounded = hasSlack;
    for (JsonNode clock : summary.path("clocks")) {
      if (!clock.hasNonNull("constraint_mhz")) continue;
      bounded = true;
      missed |= clock.path("achieved_mhz").asDouble() < clock.path("constraint_mhz").asDouble();
    }
    return new Report(tool, missed ? "fail" : bounded ? "pass" : "none", summary);
  }

  private String nextpnr(JsonNode data, ObjectNode summary) {
    if (!data.has("fmax") && !data.has("utilization") && !data.has("critical_paths")) throw unreadable("not_a_nextpnr_report");
    Double worst = null;
    ArrayNode clocks = (ArrayNode) summary.path("clocks");
    for (var one : iterable(data.path("fmax"))) {
      double achieved = one.getValue().path("achieved").asDouble();
      double wanted = one.getValue().path("constraint").asDouble();
      ObjectNode clock = clocks.addObject().put("name", one.getKey()).put("achieved_mhz", achieved);
      if (wanted > 0 && achieved > 0) {
        clock.put("constraint_mhz", wanted);
        double slack = 1000 / wanted - 1000 / achieved;
        worst = worst == null ? slack : Math.min(worst, slack);
      }
    }
    if (worst != null) summary.put("wns_ns", round(worst));
    List<ObjectNode> paths = new ArrayList<>();
    for (JsonNode path : data.path("critical_paths")) {
      double delay = 0;
      JsonNode steps = path.path("path");
      for (JsonNode step : steps) delay += step.path("delay").asDouble();
      String start = steps.path(0).path("from").path("cell").asText();
      String end = steps.path(Math.max(0, steps.size() - 1)).path("to").path("cell").asText();
      paths.add(json.createObjectNode().put("from", start.isEmpty() ? path.path("from").asText() : start).put("to", end.isEmpty() ? path.path("to").asText() : end)
          .put("clock", path.path("from").asText()).put("delay_ns", round(delay)).put("levels", steps.size()));
    }
    paths.sort((a, b) -> Double.compare(b.path("delay_ns").asDouble(), a.path("delay_ns").asDouble()));
    paths.stream().limit(10).forEach(((ArrayNode) summary.path("paths"))::add);
    for (var one : iterable(data.path("utilization"))) use(summary, resource(one.getKey()), one.getValue().path("used").asDouble(), one.getValue().path("available").asDouble());
    return "nextpnr";
  }

  private static void use(ObjectNode summary, String resource, double used, double available) {
    if (resource == null || available <= 0) return;
    ObjectNode all = (ObjectNode) summary.path("utilization");
    // Of several rows for one resource, the first is the whole and the others are its parts.
    if (!all.has(resource)) all.putObject(resource).put("used", used).put("available", available);
  }

  private static Iterable<Map.Entry<String, JsonNode>> iterable(JsonNode object) {
    return object::fields;
  }

  private static final Pattern SLACK = Pattern.compile("^Slack \\((?:MET|VIOLATED)\\) ?:\\s*(-?[\\d.]+)ns.*");
  private static final Pattern STA_SLACK = Pattern.compile("^(-?[\\d.]+)\\s+slack \\((?:MET|VIOLATED)\\).*");
  private static final Pattern CLOCK = Pattern.compile("^(\\S+)\\s+\\{[\\d. ]+\\}\\s+([\\d.]+)\\s+([\\d.]+)$");

  /** report_timing_summary and report_utilization of Vivado, and report_checks of OpenSTA, line by line. */
  private String staReport(String text, ObjectNode summary) {
    List<ObjectNode> paths = new ArrayList<>();
    Map<String, Double> clocks = new LinkedHashMap<>();
    ObjectNode open = null;
    boolean vivado = false;
    boolean header = false;
    for (String raw : text.split("\\R")) {
      String line = raw.trim();
      Matcher match;
      if (line.startsWith("|")) {
        String[] cells = line.split("\\|");
        if (cells.length >= 5 && isNumber(cells[2]) && isNumber(cells[cells.length - 2])) {
          use(summary, resource(cells[1].trim()), Double.parseDouble(cells[2].trim()), Double.parseDouble(cells[cells.length - 2].trim()));
        }
      } else if (line.startsWith("WNS(ns)") && !summary.has("wns_ns")) header = true;
      else if (header && !line.startsWith("-------") && !line.isEmpty()) {
        header = false;
        String[] cells = line.split("\\s+");
        if (cells.length < 5 || !isNumber(cells[0]) || !isNumber(cells[4])) continue;
        vivado = true;
        summary.put("wns_ns", Double.parseDouble(cells[0])).put("tns_ns", Double.parseDouble(cells[1])).put("failing_endpoints", (int) Double.parseDouble(cells[2]))
            .put("whs_ns", Double.parseDouble(cells[4]));
      } else if ((match = CLOCK.matcher(line)).matches()) clocks.put(match.group(1), Double.parseDouble(match.group(3)));
      else if ((match = SLACK.matcher(line)).matches()) {
        open = json.createObjectNode().put("slack_ns", Double.parseDouble(match.group(1)));
        paths.add(open);
      } else if (line.startsWith("Startpoint:")) open = json.createObjectNode().put("from", word(line));
      else if (open != null && line.startsWith("Endpoint:")) open.put("to", word(line));
      else if (open != null && (match = STA_SLACK.matcher(line)).matches()) {
        open.put("slack_ns", Double.parseDouble(match.group(1)));
        paths.add(open);
        open = null;
      } else if (open != null && line.startsWith("Source:")) open.put("from", word(line));
      else if (open != null && line.startsWith("Destination:")) open.put("to", word(line));
      else if (open != null && line.startsWith("Data Path Delay:")) open.put("delay_ns", Double.parseDouble(word(line).replaceAll("[^\\d.]", "")));
    }
    paths.sort(java.util.Comparator.comparingDouble(one -> one.path("slack_ns").asDouble()));
    paths.stream().limit(10).forEach(((ArrayNode) summary.path("paths"))::add);
    if (!vivado && !paths.isEmpty()) summary.put("wns_ns", paths.get(0).path("slack_ns").asDouble());
    // With several clocks, the report does not say whose slack the worst one is.
    if (vivado && clocks.size() == 1) {
      clocks.forEach((name, wanted) -> ((ArrayNode) summary.path("clocks")).addObject().put("name", name).put("constraint_mhz", wanted)
          .put("achieved_mhz", round(1000 / (1000 / wanted - summary.path("wns_ns").asDouble()))));
    }
    return vivado || paths.isEmpty() ? "Vivado" : "OpenSTA";
  }

  private static boolean isNumber(String text) {
    return text.trim().matches("-?\\d+(\\.\\d+)?");
  }

  private static String word(String line) {
    return line.substring(line.indexOf(':') + 1).trim().split("\\s+")[0];
  }

  private static double round(double value) {
    return Math.round(value * 1000) / 1000.0;
  }

  // ------------------------------------------------------------------ formal

  private static final Pattern REACHED = Pattern.compile("(?i)\\breached cover statement(?: in step (\\d+))? (?:at|in) (.+?)(?: in step (\\d+))?\\.?$");
  private static final Pattern UNREACHED = Pattern.compile("(?i)\\bunreached cover statement (?:at|in) (.+?)\\.?$");
  private static final Pattern FAILED = Pattern.compile("(?i)\\bassert(?:ion)? failed (?:in|at) (.+?)\\.?$");
  private static final Pattern DONE = Pattern.compile("\\[([^\\]]+)\\] DONE \\((\\w+), rc=(-?\\d+)\\)");
  private static final Pattern PROPERTY = Pattern.compile("(?:^|: )(\\S+?:\\d+)[\\d.-]* \\(([^)]+)\\)");
  /** What a run says itself about how far it proved. */
  private static final Pattern INDUCTION = Pattern.compile("(?i)engine for induction: pass|successful proof by k-induction|proof: pass");

  /**
   * A property counts as proven only when the assertions passed and a cover statement showed that the case can happen at all. An
   * assertion about something that never happens passes always and says nothing.
   */
  private Report formal(String text) {
    if (text.stripLeading().startsWith("{")) return morpheFormal(object(text.getBytes(StandardCharsets.UTF_8)));
    Set<String> reached = new TreeSet<>();
    Set<String> unreached = new TreeSet<>();
    Set<String> failed = new TreeSet<>();
    ObjectNode summary = json.createObjectNode();
    ArrayNode tasks = summary.putArray("tasks");
    boolean induction = false;
    boolean done = true;
    boolean coverFailed = false;
    boolean broken = false;
    for (String raw : text.split("\\R")) {
      String line = raw.trim();
      Matcher match = UNREACHED.matcher(line);
      if (match.find()) unreached.add(property(match.group(1)));
      else if ((match = REACHED.matcher(line)).find()) reached.add(property(match.group(2)));
      else if ((match = FAILED.matcher(line)).find()) failed.add(property(match.group(1)));
      else if ((match = DONE.matcher(line)).find()) {
        tasks.addObject().put("name", match.group(1)).put("status", match.group(2));
        boolean pass = match.group(2).equals("PASS");
        done &= pass;
        if (!pass && match.group(1).toLowerCase(Locale.ROOT).contains("cover")) coverFailed = true;
        if (!pass && !match.group(2).equals("FAIL")) broken = true;
      }
      if (INDUCTION.matcher(line).find()) induction = true;
    }
    if (tasks.isEmpty()) throw unreadable("no_finished_sby_task");
    unreached.removeAll(reached);
    String verdict = !failed.isEmpty() ? "COUNTEREXAMPLE" : !unreached.isEmpty() || coverFailed ? "VACUOUS_PASS_BLOCKED"
        : broken ? "NOT_FINISHED" : !done ? "COUNTEREXAMPLE" : reached.isEmpty() ? "VACUOUS_PASS_BLOCKED" : "PROVEN";
    ArrayNode properties = summary.putArray("properties");
    failed.forEach(name -> properties.addObject().put("name", name).put("verdict", "COUNTEREXAMPLE"));
    unreached.forEach(name -> properties.addObject().put("name", name).put("verdict", "VACUOUS_PASS_BLOCKED"));
    reached.forEach(name -> properties.addObject().put("name", name).put("verdict", "COVER_WITNESSED"));
    return verdict(summary, verdict, induction, verdict.equals("VACUOUS_PASS_BLOCKED") && unreached.isEmpty() && !coverFailed ? "no_cover_statement" : null, "SymbiYosys");
  }

  private static String property(String place) {
    Matcher named = PROPERTY.matcher(place);
    return named.find() ? named.group(2) + " (" + named.group(1) + ")" : place;
  }

  private static Report verdict(ObjectNode summary, String verdict, boolean unbounded, String reason, String tool) {
    summary.put("verdict", verdict).put("unbounded", unbounded);
    if (reason != null) summary.put("reason", reason);
    return new Report(tool, verdict.equals("PROVEN") ? "pass" : "fail", summary);
  }

  /** FormalRunResult of Morphe. Its own word "passed" is not enough: each property needs a cover that was hit. */
  private Report morpheFormal(JsonNode data) {
    if (!data.path("outcomes").isArray() || !data.has("status")) throw unreadable("not_a_formal_result");
    ObjectNode summary = json.createObjectNode();
    ArrayNode properties = summary.putArray("properties");
    Set<String> verdicts = new TreeSet<>();
    for (JsonNode one : data.path("outcomes")) {
      String verdict = one.path("status").asText().equals("falsified") ? "COUNTEREXAMPLE" : one.path("cover_hits").asInt() > 0 && one.path("status").asText().equals("proved") ? "COVER_WITNESSED"
          : "VACUOUS_PASS_BLOCKED";
      verdicts.add(verdict);
      if (properties.size() < MOST_ROWS) properties.addObject().put("name", one.path("name").asText()).put("verdict", verdict).put("text", one.path("message").asText());
    }
    String verdict = verdicts.contains("COUNTEREXAMPLE") || data.path("status").asText().equals("falsified") ? "COUNTEREXAMPLE"
        : verdicts.contains("VACUOUS_PASS_BLOCKED") || data.path("cover_vacuity_failures").asInt() > 0 || data.path("status").asText().equals("vacuous_fail") ? "VACUOUS_PASS_BLOCKED"
        : verdicts.isEmpty() || !data.path("passed").asBoolean() ? "NOT_FINISHED" : "PROVEN";
    return verdict(summary, verdict, data.path("status").asText().equals("proved_unbounded"), null, "Morphe " + data.path("engine").asText());
  }

  // -------------------------------------------------------------------- lint

  private static final Pattern VERILATOR = Pattern.compile("^%(Warning|Error)(?:-(\\w+))?: (\\S+?):(\\d+):(?:\\d+:)? (.*)$");
  private static final Pattern YOSYS_LATCH = Pattern.compile("^Latch inferred for signal `(.+?)' from process");
  private static final Pattern YOSYS_WARNING = Pattern.compile("^(Warning|ERROR): (.*)$");

  private Report lint(String text) {
    ObjectNode summary = json.createObjectNode();
    ArrayNode rows = summary.putArray("findings");
    int errors = 0;
    int warnings = 0;
    boolean verilator = false;
    boolean yosys = text.contains("Yosys");
    for (String raw : text.split("\\R")) {
      String line = raw.trim();
      Matcher match = VERILATOR.matcher(line);
      String rule = null;
      String message = null;
      String place = "";
      boolean error = false;
      if (match.matches()) {
        verilator = true;
        error = match.group(1).equals("Error");
        String code = String.valueOf(match.group(2));
        rule = switch (code) {
          case "UNOPTFLAT", "ALWCOMBORDER" -> "comb_loop";
          case "LATCH", "NOLATCH" -> "latch";
          case "CASEINCOMPLETE", "ENUMVALUE" -> "fsm_default";
          case "CDCRSTLOGIC", "MULTIDRIVEN" -> "cdc";
          case "SYNCASYNCNET" -> "async_reset";
          default -> code.equals("null") ? "error" : code.toLowerCase(Locale.ROOT);
        };
        message = match.group(5);
        place = match.group(3) + ":" + match.group(4);
      } else if ((match = YOSYS_LATCH.matcher(line)).find()) {
        rule = "latch";
        message = line;
        place = match.group(1);
      } else if ((match = YOSYS_WARNING.matcher(line)).matches()) {
        error = match.group(1).equals("ERROR");
        message = match.group(2);
        rule = message.contains("logic loop") ? "comb_loop" : message.contains("multiple conflicting drivers") ? "cdc" : message.contains("no driver") ? "undriven" : "warning";
      }
      if (rule == null) continue;
      if (error) errors++;
      else warnings++;
      if (rows.size() < MOST_ROWS) rows.addObject().put("rule", rule).put("severity", error ? "error" : "warning").put("place", place).put("text", message);
    }
    // An empty log can come from a tool that never ran.
    if (!verilator && !yosys && !text.contains("erilator")) throw unreadable("not_a_yosys_or_verilator_log");
    summary.put("errors", errors).put("warnings", warnings);
    return new Report(verilator || !yosys ? "Verilator" : "Yosys", errors > 0 ? "fail" : warnings > 0 ? "warn" : "pass", summary);
  }

  // ---------------------------------------------------------- tapeout, physics

  private static JsonNode any(JsonNode data, String... names) {
    for (String name : names) if (data.path(name).isNumber()) return data.path(name);
    return com.fasterxml.jackson.databind.node.NullNode.instance;
  }

  /** metrics.json of LibreLane or OpenROAD, or PhysicalFlowResult of Morphe. */
  private Report physical(JsonNode data) {
    ObjectNode summary = json.createObjectNode();
    summary.set("drc", any(data, "magic__drc_error__count", "klayout__drc_error__count", "route__drc_errors", "drc_violations"));
    summary.set("lvs", any(data, "design__lvs_error__count", "design__lvs_errors__count", "lvs_mismatches"));
    summary.set("antenna", any(data, "antenna__violating__nets", "route__antenna_violation__count"));
    summary.set("area_um2", any(data, "design__instance__area", "design__die__area"));
    summary.set("power_w", any(data, "power__total"));
    summary.set("utilization", any(data, "design__instance__utilization"));
    summary.set("wns_ns", any(data, "timing__setup__ws", "timing__setup__wns"));
    summary.set("whs_ns", any(data, "timing__hold__ws", "timing__hold__wns"));
    if (summary.path("wns_ns").isNull()) summary.set("wns_ns", any(data.path("derated_sta"), "sta_worst_setup_slack_ns"));
    if (summary.path("drc").isNull() || summary.path("lvs").isNull()) throw unreadable("no_drc_or_lvs_count");
    boolean clean = true;
    boolean complete = true;
    for (String count : List.of("drc", "lvs", "antenna")) {
      clean &= summary.path(count).asDouble() == 0;
      complete &= !summary.path(count).isNull();
    }
    for (String slack : List.of("wns_ns", "whs_ns")) clean &= summary.path(slack).asDouble() >= 0;
    complete &= !summary.path("wns_ns").isNull();
    return new Report(data.has("pdk") ? "Morphe" : "LibreLane", clean ? complete ? "pass" : "warn" : "fail", summary);
  }

  /** aristoteles.chora.witness-v1: droop and junction temperature. */
  private Report physics(JsonNode data) {
    if (!data.path("schema").asText(data.path("schema_name").asText()).equals("aristoteles.chora.witness-v1")) throw unreadable("not_a_chora_witness");
    ObjectNode summary = json.createObjectNode();
    if (data.path("status").asText().equals("needs-parameters")) {
      summary.set("missing", data.path("missing_parameters"));
      return new Report("Chora", "none", summary);
    }
    if (!data.path("worst_droop_mv").isNumber() || !data.path("peak_junction_c").isNumber()) throw unreadable("no_droop_or_temperature");
    for (String name : List.of("worst_corner", "worst_droop_mv", "peak_junction_c", "derated_vdd_v", "droop_margin_ok", "thermal_margin_ok")) summary.set(name, data.path(name));
    boolean ok = data.path("status").asText().equals("pass") && data.path("droop_margin_ok").asBoolean() && data.path("thermal_margin_ok").asBoolean();
    return new Report("Chora", ok ? "pass" : "fail", summary);
  }

  // --------------------------------------------------------------------- DSP

  static final List<String> DSP = List.of("cycles_per_sample", "buffer_cpu_pct", "latency_us", "jitter_us", "thdn_db", "snr_db");

  /** {"kernel", "board", "commit", "cycles_per_sample", "buffer_cpu_pct", "latency_us", "jitter_us", "thdn_db", "snr_db"}: what a benchmark on the target prints. */
  private Report dsp(JsonNode data) {
    ObjectNode summary = json.createObjectNode();
    for (String name : List.of("kernel", "board", "commit")) summary.put(name, data.path(name).asText("").substring(0, Math.min(100, data.path(name).asText("").length())));
    int found = 0;
    for (String name : DSP) {
      if (!data.path(name).isNumber()) continue;
      summary.set(name, data.path(name));
      found++;
    }
    if (found == 0 || summary.path("kernel").asText().isBlank()) throw unreadable("no_kernel_or_no_figure");
    return new Report("benchmark", "none", summary);
  }
}
