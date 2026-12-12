package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.blueprint.approval.ApprovalService;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;

/**
 * The digest Praxis binds a signed decision to ({@code praxis.host.decisions.effect_digest}): SHA-256
 * of the effect's id, process, attempt, kind, target and payload as Python's
 * {@code json.dumps(sort_keys=True, separators=(",", ":"), ensure_ascii=False)}.
 *
 * <p>Reproduced byte for byte: keys sorted by code point, the same string escapes, integers as
 * decimals. Floating-point payload values are refused: Python and Java print some of them
 * differently, and a wrong digest would only be a refusal from Praxis anyway.
 */
public final class PraxisEvidence {
  private PraxisEvidence() {}

  public static String effectDigest(JsonNode effect) {
    var content = new java.util.TreeMap<String, JsonNode>();
    var factory = com.fasterxml.jackson.databind.node.JsonNodeFactory.instance;
    for (String field : List.of("effect_id", "process_id", "attempt_id", "kind", "target")) {
      if (!effect.path(field).isTextual()) throw new IllegalArgumentException("praxis_effect_unsignable");
      content.put(field, effect.get(field));
    }
    content.put("payload", effect.path("payload").isMissingNode() ? factory.objectNode() : effect.get("payload"));
    var root = factory.objectNode();
    content.forEach(root::set);
    return ApprovalService.hash(canonical(root));
  }

  static String canonical(JsonNode node) {
    var out = new StringBuilder();
    write(node, out);
    return out.toString();
  }

  private static void write(JsonNode node, StringBuilder out) {
    if (node.isObject()) {
      List<String> names = new ArrayList<>();
      for (Iterator<String> it = node.fieldNames(); it.hasNext(); ) names.add(it.next());
      names.sort(PraxisEvidence::byCodePoint);
      out.append('{');
      for (int i = 0; i < names.size(); i++) {
        if (i > 0) out.append(',');
        string(names.get(i), out);
        out.append(':');
        write(node.get(names.get(i)), out);
      }
      out.append('}');
    } else if (node.isArray()) {
      out.append('[');
      for (int i = 0; i < node.size(); i++) {
        if (i > 0) out.append(',');
        write(node.get(i), out);
      }
      out.append(']');
    } else if (node.isTextual()) {
      string(node.asText(), out);
    } else if (node.isIntegralNumber()) {
      out.append(node.bigIntegerValue().toString());
    } else if (node.isBoolean()) {
      out.append(node.asBoolean() ? "true" : "false");
    } else if (node.isNull()) {
      out.append("null");
    } else {
      throw new IllegalArgumentException("praxis_effect_unsignable");
    }
  }

  private static int byCodePoint(String a, String b) {
    int i = 0, j = 0;
    while (i < a.length() && j < b.length()) {
      int x = a.codePointAt(i), y = b.codePointAt(j);
      if (x != y) return Integer.compare(x, y);
      i += Character.charCount(x);
      j += Character.charCount(y);
    }
    return Integer.compare(a.length() - i, b.length() - j);
  }

  private static void string(String value, StringBuilder out) {
    out.append('"');
    for (int i = 0; i < value.length(); i++) {
      char c = value.charAt(i);
      switch (c) {
        case '"' -> out.append("\\\"");
        case '\\' -> out.append("\\\\");
        case '\n' -> out.append("\\n");
        case '\r' -> out.append("\\r");
        case '\t' -> out.append("\\t");
        case '\b' -> out.append("\\b");
        case '\f' -> out.append("\\f");
        default -> {
          if (c < 0x20) out.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
          else out.append(c);
        }
      }
    }
    out.append('"');
  }
}
