package com.modulo.hw;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.math.BigInteger;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.util.HashSet;
import java.util.HexFormat;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * The register map in SystemRDL, and whether the files generated from it still say the same. It reads the same part of SystemRDL that
 * Morphe lowers: one address map with registers at fixed offsets. Everything else in a file is refused, never skipped.
 */
final class HwRegisters {
  private static final Pattern COMMENT = Pattern.compile("//[^\\n]*|/\\*[\\s\\S]*?\\*/");
  private static final Pattern MAP = Pattern.compile("\\baddrmap\\s+([A-Za-z_]\\w*)\\s*\\{([\\s\\S]*)\\}\\s*;");
  private static final Pattern REGISTER = Pattern.compile("\\breg\\s*(?:[A-Za-z_]\\w*\\s*)?\\{((?:[^{}]|\\{[^{}]*\\})*)\\}\\s*([A-Za-z_]\\w*)\\s*@\\s*(0[xX][0-9a-fA-F_]+|\\d+)\\s*;");
  private static final Pattern FIELD = Pattern.compile("\\bfield\\s*\\{([^{}]*)\\}\\s*([A-Za-z_]\\w*)\\s*\\[\\s*(\\d+)(?:\\s*:\\s*(\\d+))?\\s*\\](?:\\s*=\\s*([^;]+))?\\s*;");
  private static final Pattern BASE = Pattern.compile("\\bbase_address\\s*=\\s*(0[xX][0-9a-fA-F_]+|\\d+)\\s*;");
  private static final Pattern DIGEST = Pattern.compile("(?i)systemrdl_sha256\\b[^\\n]{0,40}?(?:sha256:)?([0-9a-f]{64})");
  private static final Pattern RUST = Pattern.compile("\\bpub\\s+const\\s+([A-Z0-9_]+(?:_OFFSET|_SHIFT|_MASK|_RESET)|BASE_ADDR)\\s*:\\s*\\w+\\s*=\\s*(0[xX][0-9a-fA-F_]+|[\\d_]+)\\s*;");
  private static final Pattern C = Pattern.compile("(?m)^\\s*#define\\s+([A-Z0-9_]+(?:_OFFSET|_SHIFT|_MASK|_RESET|_BASE_ADDR))\\s+\\(?(0[xX][0-9a-fA-F]+|\\d+)[uUlL]*\\)?");
  private static final Pattern SV = Pattern.compile("\\b(?:localparam|parameter)\\b[^=;]*?\\b([A-Z0-9_]+(?:_OFFSET|_SHIFT|_MASK|_RESET|BASE_ADDR))\\s*=\\s*(?:\\d+)?('[hdb])?([0-9a-fA-F_]+)\\s*[;,]");
  private static final int MOST_DRIFTS = 100;

  private HwRegisters() {}

  static String sha256(byte[] content) {
    try {
      return HexFormat.of().formatHex(MessageDigest.getInstance("SHA-256").digest(content));
    } catch (NoSuchAlgorithmException impossible) {
      throw new IllegalStateException(impossible);
    }
  }

  static ObjectNode parse(ObjectMapper json, String text) {
    String source = COMMENT.matcher(text).replaceAll(" ");
    Matcher map = MAP.matcher(source);
    if (!map.find()) throw HwReports.unreadable("no_addrmap");
    ObjectNode said = json.createObjectNode().put("map", map.group(1)).put("sha256", sha256(text.getBytes(StandardCharsets.UTF_8)));
    String body = map.group(2);
    Matcher base = BASE.matcher(body);
    said.put("base", base.find() ? number(base.group(1)) : 0L);
    ArrayNode registers = said.putArray("registers");
    Set<String> names = new HashSet<>();
    Set<Long> offsets = new HashSet<>();
    Matcher one = REGISTER.matcher(body);
    while (one.find()) {
      long offset = number(one.group(3));
      if (!names.add(one.group(2)) || !offsets.add(offset)) throw HwReports.unreadable("register_twice:" + one.group(2));
      int width = Integer.parseInt(property(one.group(1), "regwidth", "32"));
      ObjectNode register = registers.addObject().put("name", one.group(2)).put("offset", offset).put("width", width);
      ArrayNode fields = register.putArray("fields");
      BigInteger used = BigInteger.ZERO;
      Matcher field = FIELD.matcher(one.group(1));
      while (field.find()) {
        int high = Integer.parseInt(field.group(3));
        int low = field.group(4) == null ? high : Integer.parseInt(field.group(4));
        if (high < low || high >= width || width > 64) throw HwReports.unreadable("bits_outside:" + one.group(2) + "." + field.group(2));
        BigInteger mask = BigInteger.ONE.shiftLeft(high - low + 1).subtract(BigInteger.ONE).shiftLeft(low);
        if (used.and(mask).signum() != 0) throw HwReports.unreadable("bits_twice:" + one.group(2) + "." + field.group(2));
        used = used.or(mask);
        String reset = field.group(5) != null ? field.group(5) : property(field.group(1), "reset", "0");
        String access = field.group(1).matches("(?s).*\\bonwrite\\s*=\\s*woclr\\b.*") ? "rw1c" : property(field.group(1), "sw", "rw");
        fields.addObject().put("name", field.group(2)).put("high", high).put("low", low).put("access", access).put("reset", literal(reset));
      }
      if (fields.isEmpty()) throw HwReports.unreadable("register_without_fields:" + one.group(2));
    }
    long declared = Pattern.compile("\\breg\\b").matcher(body).results().count();
    if (registers.isEmpty() || declared != registers.size()) throw HwReports.unreadable("register_not_understood");
    return said;
  }

  private static String property(String body, String name, String otherwise) {
    // Only of the register itself, not of the fields inside it.
    Matcher found = Pattern.compile("\\b" + name + "\\s*=\\s*([^;{}]+);").matcher(body.replaceAll("field\\s*\\{[^{}]*\\}", ""));
    return found.find() ? found.group(1).trim() : otherwise;
  }

  private static long number(String text) {
    try {
      return Long.decode(text.replace("_", ""));
    } catch (NumberFormatException wrong) {
      throw HwReports.unreadable("not_a_number:" + text);
    }
  }

  /** {@code 8'h1F}, {@code 0x1F} or {@code 31}. */
  private static long literal(String text) {
    String low = text.trim().toLowerCase(Locale.ROOT).replace("_", "");
    int tick = low.indexOf('\'');
    try {
      if (tick < 0) return low.startsWith("0x") ? Long.parseUnsignedLong(low.substring(2), 16) : Long.parseLong(low);
      int base = switch (low.charAt(tick + 1)) {
        case 'h' -> 16;
        case 'b' -> 2;
        case 'o' -> 8;
        default -> 10;
      };
      return Long.parseUnsignedLong(low.substring(tick + 2), base);
    } catch (RuntimeException wrong) {
      throw HwReports.unreadable("not_a_number:" + text.trim());
    }
  }

  /** Whether a file was made from a register map. */
  static boolean isGenerated(String text) {
    return DIGEST.matcher(text).find();
  }

  /** The digest of the register map that a generated file names, and its constants. */
  static ObjectNode generated(ObjectMapper json, String name, String text) {
    ObjectNode said = json.createObjectNode().put("file", name);
    Matcher digest = DIGEST.matcher(text);
    said.put("made_from", digest.find() ? digest.group(1) : null);
    String language = name.endsWith(".rs") || text.contains("pub const ") ? "rust" : text.contains("#define") ? "c" : "systemverilog";
    said.put("language", language);
    ObjectNode constants = said.putObject("constants");
    Matcher one = (language.equals("rust") ? RUST : language.equals("c") ? C : SV).matcher(text);
    while (one.find()) {
      String value = one.group(2);
      if (language.equals("systemverilog")) value = (one.group(2) == null ? "" : one.group(2)) + one.group(3);
      constants.put(one.group(1), literal(value.replaceAll("[uUlL]+$", "")));
    }
    if (constants.isEmpty() && said.path("made_from").isNull()) throw HwReports.unreadable("no_register_constants");
    return said;
  }

  /** The names and values that a generated file must have. */
  private static Map<String, Long> wanted(JsonNode map, String language) {
    String prefix = language.equals("c") ? map.path("map").asText().toUpperCase(Locale.ROOT) + "_" : "";
    Map<String, Long> wanted = new TreeMap<>();
    wanted.put(prefix + "BASE_ADDR", map.path("base").asLong());
    for (JsonNode register : map.path("registers")) {
      String name = prefix + register.path("name").asText().toUpperCase(Locale.ROOT);
      wanted.put(name + "_OFFSET", register.path("offset").asLong());
      for (JsonNode field : register.path("fields")) {
        String at = name + "_" + field.path("name").asText().toUpperCase(Locale.ROOT);
        int low = field.path("low").asInt();
        int width = field.path("high").asInt() - low + 1;
        wanted.put(at + "_SHIFT", (long) low);
        wanted.put(at + "_MASK", (width == 64 ? -1L : (1L << width) - 1) << low);
        wanted.put(at + "_RESET", field.path("reset").asLong());
      }
    }
    return wanted;
  }

  /** What a generated file says differently from the register map. Empty when it is current. */
  static ArrayNode drifts(ObjectMapper json, JsonNode map, JsonNode file) {
    ArrayNode drifts = json.createArrayNode();
    if (!file.path("made_from").asText("").equals(map.path("sha256").asText())) {
      drift(drifts, "SYSTEMRDL_SHA256", map.path("sha256").asText(), file.path("made_from").asText(null), "made_from_another_map");
    }
    JsonNode constants = file.path("constants");
    // The SystemVerilog block names only the map it was made from.
    if (constants.isEmpty() && file.path("language").asText().equals("systemverilog")) return drifts;
    Map<String, Long> wanted = wanted(map, file.path("language").asText());
    Set<String> names = new TreeSet<>(wanted.keySet());
    constants.fieldNames().forEachRemaining(names::add);
    for (String name : names) {
      Long value = wanted.get(name);
      if (value == null) drift(drifts, name, null, hex(constants.path(name).asLong()), "not_in_the_map");
      else if (!constants.has(name)) drift(drifts, name, hex(value), null, "missing");
      else if (constants.path(name).asLong() != value) drift(drifts, name, hex(value), hex(constants.path(name).asLong()), "other_value");
    }
    return drifts;
  }

  private static void drift(ArrayNode drifts, String name, String wanted, String found, String reason) {
    if (drifts.size() < MOST_DRIFTS) drifts.addObject().put("name", name).put("wanted", wanted).put("found", found).put("reason", reason);
  }

  private static String hex(long value) {
    return "0x" + Long.toHexString(value).toUpperCase(Locale.ROOT);
  }
}
