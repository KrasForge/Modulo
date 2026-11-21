package com.modulo.remote;

import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Optional;

/**
 * Minimal iCalendar (RFC 5545) reading and editing for CalDAV write-back. Works on unfolded
 * content lines so that properties Modulo does not understand (alarms, attendees, time zones,
 * X- properties) survive an edit unchanged.
 */
final class Ics {
  static final DateTimeFormatter LOCAL = DateTimeFormatter.ofPattern("yyyyMMdd'T'HHmmss", Locale.ROOT);
  static final DateTimeFormatter DATE = DateTimeFormatter.ofPattern("yyyyMMdd", Locale.ROOT);

  private Ics() {}

  /** One content line: NAME;PARAMS:VALUE (params kept verbatim, without the leading ';'). */
  record Line(String name, String params, String value) {
    String param(String key) {
      for (String part : params.split(";")) {
        int eq = part.indexOf('=');
        if (eq > 0 && part.substring(0, eq).equalsIgnoreCase(key)) return part.substring(eq + 1).replace("\"", "");
      }
      return null;
    }

    String render() {
      return name + (params.isEmpty() ? "" : ";" + params) + ":" + value;
    }
  }

  static List<String> unfold(String raw) {
    List<String> lines = new ArrayList<>();
    for (String physical : raw.replace("\r\n", "\n").replace('\r', '\n').split("\n", -1)) {
      if ((physical.startsWith(" ") || physical.startsWith("\t")) && !lines.isEmpty()) {
        lines.set(lines.size() - 1, lines.get(lines.size() - 1) + physical.substring(1));
      } else if (!physical.isEmpty()) {
        lines.add(physical);
      }
    }
    return lines;
  }

  static Line parse(String line) {
    int colon = -1;
    boolean quoted = false;
    for (int i = 0; i < line.length(); i++) {
      char c = line.charAt(i);
      if (c == '"') quoted = !quoted;
      else if (c == ':' && !quoted) { colon = i; break; }
    }
    if (colon < 0) return new Line(line.toUpperCase(Locale.ROOT), "", "");
    String head = line.substring(0, colon);
    int semi = head.indexOf(';');
    String name = (semi < 0 ? head : head.substring(0, semi)).toUpperCase(Locale.ROOT);
    return new Line(name, semi < 0 ? "" : head.substring(semi + 1), line.substring(colon + 1));
  }

  /** Folds to 75 octets per RFC 5545 §3.1 and joins with CRLF. */
  static String render(List<String> lines) {
    StringBuilder out = new StringBuilder();
    for (String line : lines) {
      byte[] bytes = line.getBytes(java.nio.charset.StandardCharsets.UTF_8);
      if (bytes.length <= 75) { out.append(line).append("\r\n"); continue; }
      int limit = 75;
      StringBuilder chunk = new StringBuilder();
      int used = 0;
      for (int offset = 0; offset < line.length(); ) {
        int cp = line.codePointAt(offset);
        int size = new String(Character.toChars(cp)).getBytes(java.nio.charset.StandardCharsets.UTF_8).length;
        if (used + size > limit) {
          out.append(chunk).append("\r\n ");
          chunk.setLength(0);
          used = 0;
          limit = 74;
        }
        chunk.appendCodePoint(cp);
        used += size;
        offset += Character.charCount(cp);
      }
      out.append(chunk).append("\r\n");
    }
    return out.toString();
  }

  static String escape(String text) {
    return text == null ? "" : text.replace("\\", "\\\\").replace(";", "\\;").replace(",", "\\,")
        .replace("\r\n", "\\n").replace("\n", "\\n");
  }

  static String unescape(String text) {
    StringBuilder out = new StringBuilder();
    for (int i = 0; i < text.length(); i++) {
      char c = text.charAt(i);
      if (c == '\\' && i + 1 < text.length()) {
        char n = text.charAt(++i);
        out.append(n == 'n' || n == 'N' ? '\n' : n);
      } else out.append(c);
    }
    return out.toString();
  }

  /** Index ranges [begin, end] (inclusive, of BEGIN/END lines) of top-level VEVENTs. */
  static List<int[]> events(List<String> lines) {
    List<int[]> ranges = new ArrayList<>();
    int depth = 0;
    int begin = -1;
    for (int i = 0; i < lines.size(); i++) {
      String upper = lines.get(i).toUpperCase(Locale.ROOT);
      if (upper.startsWith("BEGIN:")) {
        if (upper.equals("BEGIN:VEVENT") && depth == 1) begin = i;
        depth++;
      } else if (upper.startsWith("END:")) {
        depth--;
        if (upper.equals("END:VEVENT") && depth == 1 && begin >= 0) { ranges.add(new int[] {begin, i}); begin = -1; }
      }
    }
    return ranges;
  }

  /** First property with that name directly inside the event (not inside a nested VALARM). */
  static Optional<Line> property(List<String> lines, int[] event, String name) {
    int depth = 0;
    for (int i = event[0] + 1; i < event[1]; i++) {
      String upper = lines.get(i).toUpperCase(Locale.ROOT);
      if (upper.startsWith("BEGIN:")) { depth++; continue; }
      if (upper.startsWith("END:")) { depth--; continue; }
      if (depth == 0) {
        Line line = parse(lines.get(i));
        if (line.name().equals(name)) return Optional.of(line);
      }
    }
    return Optional.empty();
  }

  /** Removes every top-level occurrence of the properties and inserts the replacements after BEGIN:VEVENT. */
  static void replace(List<String> lines, int[] event, List<String> names, List<String> replacements) {
    int depth = 0;
    for (int i = event[1] - 1; i > event[0]; i--) {
      String upper = lines.get(i).toUpperCase(Locale.ROOT);
      if (upper.startsWith("END:")) { depth++; continue; }
      if (upper.startsWith("BEGIN:")) { depth--; continue; }
      if (depth == 0 && names.contains(parse(lines.get(i)).name())) { lines.remove(i); event[1]--; }
    }
    lines.addAll(event[0] + 1, replacements);
    event[1] += replacements.size();
  }

  /** A DTSTART/DTEND/RECURRENCE-ID value as an instant-bearing date-time, or a plain date when VALUE=DATE. */
  record When(LocalDate date, ZonedDateTime time) {
    boolean allDay() {
      return time == null;
    }
  }

  static When when(Line line, ZoneId fallback) {
    String value = line.value().strip();
    if (value.length() == 8 || "DATE".equalsIgnoreCase(line.param("VALUE"))) {
      return new When(LocalDate.parse(value.substring(0, 8), DATE), null);
    }
    boolean utc = value.endsWith("Z");
    LocalDateTime local = LocalDateTime.parse(utc ? value.substring(0, value.length() - 1) : value, LOCAL);
    if (utc) return new When(null, local.atZone(ZoneOffset.UTC));
    ZoneId zone = fallback;
    String tzid = line.param("TZID");
    if (tzid != null) {
      try {
        zone = ZoneId.of(tzid);
      } catch (Exception unknownZone) {
        zone = fallback;
      }
    }
    return new When(null, local.atZone(zone));
  }

  static String utc(ZonedDateTime time) {
    return LOCAL.format(time.withZoneSameInstant(ZoneOffset.UTC)) + "Z";
  }
}
