package com.modulo.remote;

import java.net.URI;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.time.LocalDate;
import java.time.LocalTime;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.time.format.DateTimeFormatter;
import java.util.ArrayList;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.jsoup.Jsoup;
import org.jsoup.nodes.Document;
import org.jsoup.nodes.Element;
import org.jsoup.parser.Parser;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Two-way CalDAV for the caldav-sync plugin: discovers every calendar below a principal (or uses a
 * single calendar URL), reads events with recurrences expanded for a window, and writes single
 * events back with ETag preconditions so a change made elsewhere is never overwritten silently.
 * Recurring series are not edited instance by instance; their times can only be moved for the
 * future via {@link #retimeSeries}, which ends the old series and starts a new one.
 */
@Service
public class CalDavService {
  static final int MAX_WINDOW_DAYS = 400;
  static final int MAX_EVENTS = 5000;
  private static final String DAV_PROPS = "<?xml version=\"1.0\" encoding=\"utf-8\"?><d:propfind xmlns:d=\"DAV:\" "
      + "xmlns:c=\"urn:ietf:params:xml:ns:caldav\" xmlns:x=\"http://apple.com/ns/ical/\"><d:prop><d:resourcetype/>"
      + "<d:displayname/><x:calendar-color/><c:supported-calendar-component-set/><d:current-user-privilege-set/>"
      + "</d:prop></d:propfind>";
  private static final DateTimeFormatter ISO = DateTimeFormatter.ISO_OFFSET_DATE_TIME;

  private final SafeHttpFetcher http;
  private final RemoteCredentialStore credentials;

  @Autowired
  public CalDavService(RemoteCredentialStore credentials,
      @Value("${modulo.remote.allow-private-networks:false}") boolean allowPrivateNetworks) {
    this(new SafeHttpFetcher(allowPrivateNetworks), credentials);
  }

  CalDavService(SafeHttpFetcher http, RemoteCredentialStore credentials) {
    this.http = http;
    this.credentials = credentials;
  }

  record Calendar(String url, String name, String color, boolean writable) {
    Map<String, Object> json() {
      Map<String, Object> out = new LinkedHashMap<>();
      out.put("url", url);
      out.put("name", name);
      out.put("color", color);
      out.put("writable", writable);
      return out;
    }
  }

  private static ResponseStatusException problem(HttpStatus status, String code) {
    return new ResponseStatusException(status, code);
  }

  private String authorization() {
    Map<String, String> stored = credentials.current();
    String user = stored.get("caldavUsername");
    String password = stored.get("caldavPassword");
    if (user == null || user.isBlank() || password == null || password.isBlank()) {
      throw problem(HttpStatus.PRECONDITION_FAILED, "CREDENTIAL_MISSING_CALDAV");
    }
    return "Basic " + Base64.getEncoder().encodeToString((user + ":" + password).getBytes(StandardCharsets.UTF_8));
  }

  private static ZoneId zone(String raw) {
    if (raw == null || raw.isBlank()) return ZoneId.of("Europe/Berlin");
    try {
      return ZoneId.of(raw);
    } catch (Exception invalid) {
      throw problem(HttpStatus.BAD_REQUEST, "CALDAV_TIMEZONE_INVALID");
    }
  }

  /** Every resource must stay on the origin of the calendar the user configured. */
  private URI sameOrigin(URI base, String hrefOrUrl) {
    URI resolved = base.resolve(hrefOrUrl);
    if (!base.getScheme().equalsIgnoreCase(resolved.getScheme()) || !base.getHost().equalsIgnoreCase(resolved.getHost())
        || base.getPort() != resolved.getPort()) {
      throw problem(HttpStatus.BAD_REQUEST, "CALDAV_FOREIGN_ORIGIN");
    }
    return resolved;
  }

  private SafeHttpFetcher.Response checked(SafeHttpFetcher.Response response) {
    int status = response.status();
    if (status == 401) throw problem(HttpStatus.BAD_GATEWAY, "REMOTE_AUTH_REJECTED");
    if (status == 403) throw problem(HttpStatus.BAD_GATEWAY, "CALDAV_READ_ONLY");
    if (status == 404) throw problem(HttpStatus.BAD_GATEWAY, "REMOTE_NOT_FOUND");
    if (status == 412) throw problem(HttpStatus.CONFLICT, "CALDAV_CONFLICT");
    if (status >= 400) throw problem(HttpStatus.BAD_GATEWAY, "REMOTE_HTTP_" + status);
    return response;
  }

  private SafeHttpFetcher.Response send(String method, URI uri, Map<String, String> headers, String body, String type) {
    Map<String, String> all = new LinkedHashMap<>(headers);
    all.put("Authorization", authorization());
    return checked(http.send(method, uri.toString(), all, body.getBytes(StandardCharsets.UTF_8), type));
  }

  // ---------------------------------------------------------------- discovery

  List<Calendar> discover(URI url) {
    SafeHttpFetcher.Response response = send("PROPFIND", url, Map.of("Depth", "1"), DAV_PROPS, "application/xml; charset=utf-8");
    Document xml = Jsoup.parse(response.text(), url.toString(), Parser.xmlParser());
    List<Calendar> children = new ArrayList<>();
    Calendar self = null;
    for (Element item : byLocalName(xml, "response")) {
      String href = text(item, "href");
      if (href.isEmpty()) continue;
      URI resource = sameOrigin(url, href);
      Element types = first(item, "resourcetype");
      if (types == null || first(types, "calendar") == null) continue;
      Element components = first(item, "supported-calendar-component-set");
      if (components != null && !components.html().toUpperCase(Locale.ROOT).contains("VEVENT")) continue;
      Element privileges = first(item, "current-user-privilege-set");
      boolean writable = privileges == null || privileges.children().isEmpty()
          || !byLocalName(privileges, "write").isEmpty() || !byLocalName(privileges, "write-content").isEmpty()
          || !byLocalName(privileges, "all").isEmpty();
      String name = text(item, "displayname");
      String color = text(item, "calendar-color");
      Calendar calendar = new Calendar(withSlash(resource).toString(), name.isEmpty() ? lastSegment(resource) : name,
          color.isEmpty() ? null : color, writable);
      if (withSlash(resource).getPath().equals(withSlash(url).getPath())) self = calendar;
      else children.add(calendar);
    }
    if (self != null) return List.of(self);
    children.sort((a, b) -> a.name().compareToIgnoreCase(b.name()));
    return children;
  }

  private static URI withSlash(URI uri) {
    return uri.getPath().endsWith("/") ? uri : uri.resolve(uri.getPath().substring(uri.getPath().lastIndexOf('/') + 1) + "/");
  }

  private static String lastSegment(URI uri) {
    String path = uri.getPath().replaceAll("/+$", "");
    return path.substring(path.lastIndexOf('/') + 1);
  }

  private static List<Element> byLocalName(Element root, String local) {
    List<Element> found = new ArrayList<>();
    for (Element element : root.getAllElements()) {
      String tag = element.tagName().toLowerCase(Locale.ROOT);
      if (tag.equals(local) || tag.endsWith(":" + local)) found.add(element);
    }
    return found;
  }

  private static Element first(Element root, String local) {
    List<Element> all = byLocalName(root, local);
    return all.isEmpty() ? null : all.get(0);
  }

  private static String text(Element root, String local) {
    Element element = first(root, local);
    return element == null ? "" : element.text().strip();
  }

  // ---------------------------------------------------------------- sync

  /**
   * @param from ISO date (inclusive), default 14 days ago
   * @param to ISO date (exclusive), default 90 days ahead
   */
  public Map<String, Object> sync(String url, String from, String to, String timezone) {
    URI base = http.validate(url);
    ZoneId zone = zone(timezone);
    LocalDate start = from == null || from.isBlank() ? LocalDate.now(zone).minusDays(14) : LocalDate.parse(from);
    LocalDate end = to == null || to.isBlank() ? LocalDate.now(zone).plusDays(90) : LocalDate.parse(to);
    if (!end.isAfter(start) || Duration.between(start.atStartOfDay(), end.atStartOfDay()).toDays() > MAX_WINDOW_DAYS) {
      throw problem(HttpStatus.BAD_REQUEST, "CALDAV_WINDOW_INVALID");
    }
    String rangeStart = Ics.utc(start.atStartOfDay(zone));
    String rangeEnd = Ics.utc(end.atStartOfDay(zone));
    List<Calendar> calendars = discover(base);
    List<Map<String, String>> events = new ArrayList<>();
    for (Calendar calendar : calendars) {
      String query = "<?xml version=\"1.0\" encoding=\"utf-8\"?><c:calendar-query xmlns:d=\"DAV:\" "
          + "xmlns:c=\"urn:ietf:params:xml:ns:caldav\"><d:prop><d:getetag/><c:calendar-data><c:expand start=\""
          + rangeStart + "\" end=\"" + rangeEnd + "\"/></c:calendar-data></d:prop><c:filter><c:comp-filter name=\"VCALENDAR\">"
          + "<c:comp-filter name=\"VEVENT\"><c:time-range start=\"" + rangeStart + "\" end=\"" + rangeEnd + "\"/>"
          + "</c:comp-filter></c:comp-filter></c:filter></c:calendar-query>";
      URI calendarUri = URI.create(calendar.url());
      SafeHttpFetcher.Response response = send("REPORT", calendarUri, Map.of("Depth", "1"), query, "application/xml; charset=utf-8");
      Document xml = Jsoup.parse(response.text(), calendar.url(), Parser.xmlParser());
      for (Element item : byLocalName(xml, "response")) {
        String href = text(item, "href");
        Element data = first(item, "calendar-data");
        if (href.isEmpty() || data == null) continue;
        String etag = text(item, "getetag");
        String resource = sameOrigin(calendarUri, href).toString();
        events.addAll(instances(data.wholeText(), calendar, resource, etag, zone));
        if (events.size() > MAX_EVENTS) throw problem(HttpStatus.BAD_GATEWAY, "CALDAV_TOO_MANY_EVENTS");
      }
    }
    events.sort((a, b) -> a.get("startsAt").compareTo(b.get("startsAt")));
    Map<String, Object> result = new LinkedHashMap<>();
    result.put("calendars", calendars.stream().map(Calendar::json).toList());
    result.put("events", events);
    result.put("from", start.toString());
    result.put("to", end.toString());
    return result;
  }

  static List<Map<String, String>> instances(String raw, Calendar calendar, String href, String etag, ZoneId zone) {
    List<String> lines = Ics.unfold(raw);
    List<int[]> blocks = Ics.events(lines);
    boolean seriesHere = blocks.size() > 1;
    for (int[] block : blocks) {
      if (Ics.property(lines, block, "RRULE").isPresent() || Ics.property(lines, block, "RECURRENCE-ID").isPresent()) seriesHere = true;
    }
    List<Map<String, String>> out = new ArrayList<>();
    for (int[] block : blocks) {
      Optional<Ics.Line> uid = Ics.property(lines, block, "UID");
      Optional<Ics.Line> dtstart = Ics.property(lines, block, "DTSTART");
      if (uid.isEmpty() || dtstart.isEmpty()) continue;
      Ics.When starts = Ics.when(dtstart.get(), zone);
      Ics.When ends = Ics.property(lines, block, "DTEND").map(line -> Ics.when(line, zone)).orElse(null);
      Optional<Ics.Line> recurrence = Ics.property(lines, block, "RECURRENCE-ID");
      Map<String, String> event = new LinkedHashMap<>();
      String recurrenceId = recurrence.map(line -> stamp(Ics.when(line, zone), zone)).orElse("");
      event.put("remoteId", uid.get().value() + (recurrenceId.isEmpty() ? "" : "|" + recurrenceId));
      event.put("uid", uid.get().value());
      String summary = Ics.property(lines, block, "SUMMARY").map(line -> Ics.unescape(line.value())).orElse("");
      event.put("title", summary.isBlank() ? "Untitled event" : summary);
      event.put("startsAt", stamp(starts, zone));
      event.put("endsAt", ends == null ? "" : stamp(ends, zone));
      event.put("allDay", String.valueOf(starts.allDay()));
      event.put("location", Ics.property(lines, block, "LOCATION").map(line -> Ics.unescape(line.value())).orElse(""));
      event.put("description", Ics.property(lines, block, "DESCRIPTION").map(line -> Ics.unescape(line.value())).orElse(""));
      event.put("recurring", String.valueOf(seriesHere));
      event.put("recurrenceId", recurrenceId);
      event.put("href", href);
      event.put("etag", etag);
      event.put("calendarUrl", calendar.url());
      event.put("calendarName", calendar.name());
      event.put("calendarColor", calendar.color() == null ? "" : calendar.color());
      event.put("writable", String.valueOf(calendar.writable()));
      out.add(event);
    }
    return out;
  }

  private static String stamp(Ics.When when, ZoneId zone) {
    return when.allDay() ? when.date().toString() : ISO.format(when.time().withZoneSameInstant(zone).toOffsetDateTime());
  }

  // ---------------------------------------------------------------- writes

  /** Parses "2026-11-23", "2026-11-23T10:00", or an offset date-time. */
  static Ics.When input(String value, ZoneId zone, String field) {
    if (value == null || value.isBlank()) throw problem(HttpStatus.BAD_REQUEST, field.toUpperCase(Locale.ROOT) + "_REQUIRED");
    String v = value.strip();
    try {
      if (v.length() == 10) return new Ics.When(LocalDate.parse(v), null);
      if (v.endsWith("Z") || v.matches(".*[+-]\\d{2}:\\d{2}$")) return new Ics.When(null, OffsetDateTime.parse(v).atZoneSameInstant(zone));
      return new Ics.When(null, java.time.LocalDateTime.parse(v).atZone(zone));
    } catch (Exception invalid) {
      throw problem(HttpStatus.BAD_REQUEST, field.toUpperCase(Locale.ROOT) + "_INVALID");
    }
  }

  private static String dateLine(String name, Ics.When when) {
    return when.allDay() ? name + ";VALUE=DATE:" + Ics.DATE.format(when.date()) : name + ":" + Ics.utc(when.time());
  }

  private static List<String> eventProperties(Map<String, Object> body, ZoneId zone) {
    String title = String.valueOf(body.getOrDefault("title", "")).strip();
    if (title.isEmpty()) throw problem(HttpStatus.BAD_REQUEST, "TITLE_REQUIRED");
    Ics.When starts = input((String) body.get("startsAt"), zone, "startsAt");
    Ics.When ends = body.get("endsAt") instanceof String s && !s.isBlank() ? input(s, zone, "endsAt")
        : starts.allDay() ? new Ics.When(starts.date().plusDays(1), null) : new Ics.When(null, starts.time().plusHours(1));
    if (starts.allDay() != ends.allDay()) throw problem(HttpStatus.BAD_REQUEST, "CALDAV_MIXED_ALL_DAY");
    boolean ordered = starts.allDay() ? ends.date().isAfter(starts.date()) : ends.time().isAfter(starts.time());
    if (!ordered) throw problem(HttpStatus.BAD_REQUEST, "CALDAV_END_BEFORE_START");
    List<String> props = new ArrayList<>();
    props.add("SUMMARY:" + Ics.escape(title));
    props.add(dateLine("DTSTART", starts));
    props.add(dateLine("DTEND", ends));
    String location = String.valueOf(body.getOrDefault("location", "")).strip();
    String description = String.valueOf(body.getOrDefault("description", "")).strip();
    if (!location.isEmpty()) props.add("LOCATION:" + Ics.escape(location));
    if (!description.isEmpty()) props.add("DESCRIPTION:" + Ics.escape(description));
    String now = Ics.utc(ZonedDateTime.now(java.time.ZoneOffset.UTC));
    props.add("DTSTAMP:" + now);
    props.add("LAST-MODIFIED:" + now);
    return props;
  }

  private static final List<String> EDITED = List.of("SUMMARY", "DTSTART", "DTEND", "DURATION", "LOCATION", "DESCRIPTION",
      "DTSTAMP", "LAST-MODIFIED", "SEQUENCE");

  /** Creates (no href) or updates (href + etag) a single, non-recurring event. */
  public Map<String, String> save(Map<String, Object> body) {
    ZoneId zone = zone((String) body.get("timezone"));
    Object hrefValue = body.get("href");
    if (hrefValue instanceof String href && !href.isBlank()) return update(href, (String) body.get("etag"), body, zone);
    String calendarUrl = (String) body.get("calendarUrl");
    URI calendar = withSlash(http.validate(calendarUrl == null ? "" : calendarUrl));
    String uid = UUID.randomUUID().toString();
    URI target = sameOrigin(calendar, uid + ".ics");
    List<String> lines = new ArrayList<>(List.of("BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Modulo//CalDAV Sync//EN",
        "CALSCALE:GREGORIAN", "BEGIN:VEVENT", "UID:" + uid, "SEQUENCE:0"));
    lines.addAll(eventProperties(body, zone));
    lines.add("END:VEVENT");
    lines.add("END:VCALENDAR");
    SafeHttpFetcher.Response response = send("PUT", target, Map.of("If-None-Match", "*"), Ics.render(lines),
        "text/calendar; charset=utf-8");
    return written(target, uid, response);
  }

  private Map<String, String> update(String href, String etag, Map<String, Object> body, ZoneId zone) {
    URI target = sameOrigin(http.validate(href), href);
    SafeHttpFetcher.Response current = send("GET", target, Map.of(), "", "text/plain");
    String currentEtag = current.header("ETag");
    if (etag != null && !etag.isBlank() && currentEtag != null && !currentEtag.equals(etag)) {
      throw problem(HttpStatus.CONFLICT, "CALDAV_CONFLICT");
    }
    List<String> lines = Ics.unfold(current.text());
    List<int[]> blocks = Ics.events(lines);
    if (blocks.size() != 1) throw problem(HttpStatus.CONFLICT, "CALDAV_RECURRING_READ_ONLY");
    int[] block = blocks.get(0);
    if (Ics.property(lines, block, "RRULE").isPresent() || Ics.property(lines, block, "RECURRENCE-ID").isPresent()
        || Ics.property(lines, block, "RDATE").isPresent()) {
      throw problem(HttpStatus.CONFLICT, "CALDAV_RECURRING_READ_ONLY");
    }
    int sequence = Ics.property(lines, block, "SEQUENCE").map(line -> parseInt(line.value())).orElse(0) + 1;
    List<String> props = new ArrayList<>(eventProperties(body, zone));
    props.add("SEQUENCE:" + sequence);
    Ics.replace(lines, block, EDITED, props);
    String uid = Ics.property(lines, block, "UID").map(Ics.Line::value).orElse("");
    String precondition = etag != null && !etag.isBlank() ? etag : currentEtag;
    SafeHttpFetcher.Response response = send("PUT", target,
        precondition == null ? Map.of() : Map.of("If-Match", precondition), Ics.render(lines), "text/calendar; charset=utf-8");
    return written(target, uid, response);
  }

  private static int parseInt(String value) {
    try {
      return Integer.parseInt(value.strip());
    } catch (NumberFormatException invalid) {
      return 0;
    }
  }

  private static Map<String, String> written(URI target, String uid, SafeHttpFetcher.Response response) {
    Map<String, String> out = new LinkedHashMap<>();
    out.put("href", target.toString());
    out.put("uid", uid);
    out.put("etag", Optional.ofNullable(response.header("ETag")).orElse(""));
    return out;
  }

  /** Deletes a single, non-recurring event. */
  public void delete(String href, String etag) {
    URI target = sameOrigin(http.validate(href), href);
    SafeHttpFetcher.Response current = send("GET", target, Map.of(), "", "text/plain");
    List<String> lines = Ics.unfold(current.text());
    List<int[]> blocks = Ics.events(lines);
    if (blocks.size() != 1 || Ics.property(lines, blocks.get(0), "RRULE").isPresent()) {
      throw problem(HttpStatus.CONFLICT, "CALDAV_RECURRING_READ_ONLY");
    }
    String precondition = etag != null && !etag.isBlank() ? etag : current.header("ETag");
    send("DELETE", target, precondition == null ? Map.of() : Map.of("If-Match", precondition), "", "text/plain");
  }

  /**
   * Moves a recurring series to new local start/end times from {@code fromDate} on. The past is kept:
   * the old series gets an UNTIL just before {@code fromDate}, and a copy with a new UID starts on that
   * date with the new times. Overrides and exceptions stay with the old series. If the series has not
   * started yet, its times are changed in place instead.
   */
  public Map<String, String> retimeSeries(Map<String, Object> body) {
    String href = (String) body.get("href");
    URI target = sameOrigin(http.validate(href == null ? "" : href), href);
    LocalTime newStart = time(body.get("start"), "start");
    LocalTime newEnd = time(body.get("end"), "end");
    ZoneId fallback = zone((String) body.get("timezone"));
    SafeHttpFetcher.Response current = send("GET", target, Map.of(), "", "text/plain");
    String currentEtag = current.header("ETag");
    String etag = (String) body.get("etag");
    if (etag != null && !etag.isBlank() && currentEtag != null && !currentEtag.equals(etag)) {
      throw problem(HttpStatus.CONFLICT, "CALDAV_CONFLICT");
    }
    List<String> lines = Ics.unfold(current.text());
    int[] master = null;
    for (int[] block : Ics.events(lines)) {
      if (Ics.property(lines, block, "RECURRENCE-ID").isEmpty()) { master = block; break; }
    }
    if (master == null) throw problem(HttpStatus.CONFLICT, "CALDAV_NOT_A_SERIES");
    Ics.Line rrule = Ics.property(lines, master, "RRULE").orElseThrow(() -> problem(HttpStatus.CONFLICT, "CALDAV_NOT_A_SERIES"));
    if (rrule.value().toUpperCase(Locale.ROOT).contains("COUNT=")) throw problem(HttpStatus.CONFLICT, "CALDAV_SERIES_COUNT_UNSUPPORTED");
    Ics.Line dtstart = Ics.property(lines, master, "DTSTART").orElseThrow(() -> problem(HttpStatus.CONFLICT, "CALDAV_NOT_A_SERIES"));
    Ics.When oldStart = Ics.when(dtstart, fallback);
    if (oldStart.allDay()) throw problem(HttpStatus.CONFLICT, "CALDAV_ALL_DAY_SERIES_UNSUPPORTED");
    ZoneId seriesZone = dtstart.param("TZID") != null ? oldStart.time().getZone() : fallback;
    LocalDate fromDate = body.get("from") instanceof String f && !f.isBlank() ? LocalDate.parse(f) : LocalDate.now(seriesZone);
    String tzParam = dtstart.param("TZID") != null ? ";TZID=" + dtstart.param("TZID") : "";
    String uid = Ics.property(lines, master, "UID").map(Ics.Line::value).orElse("");
    int sequence = Ics.property(lines, master, "SEQUENCE").map(line -> parseInt(line.value())).orElse(0) + 1;
    String now = Ics.utc(ZonedDateTime.now(java.time.ZoneOffset.UTC));
    LocalDate firstDay = oldStart.time().withZoneSameInstant(seriesZone).toLocalDate();

    if (!fromDate.isAfter(firstDay)) {
      // Series has not started yet: change it in place.
      Ics.replace(lines, master, List.of("DTSTART", "DTEND", "DURATION", "DTSTAMP", "LAST-MODIFIED", "SEQUENCE"),
          timeProps(tzParam, firstDay, newStart, newEnd, sequence, now));
      SafeHttpFetcher.Response put = send("PUT", target, currentEtag == null ? Map.of() : Map.of("If-Match", currentEtag),
          Ics.render(lines), "text/calendar; charset=utf-8");
      Map<String, String> out = written(target, uid, put);
      out.put("mode", "in-place");
      return out;
    }

    // 1. The continuation: the master only (no overrides), new UID and times, no EXDATE/RDATE.
    String newUid = UUID.randomUUID().toString();
    List<String> copy = new ArrayList<>();
    List<int[]> blocks = Ics.events(lines);
    for (int i = 0; i < lines.size(); i++) {
      boolean inOtherEvent = false;
      for (int[] block : blocks) if (block[0] != master[0] && i >= block[0] && i <= block[1]) inOtherEvent = true;
      if (inOtherEvent) continue;
      copy.add(lines.get(i));
    }
    int[] copyMaster = null;
    for (int[] block : Ics.events(copy)) copyMaster = block;
    if (copyMaster == null) throw problem(HttpStatus.CONFLICT, "CALDAV_NOT_A_SERIES");
    List<String> continuation = new ArrayList<>(timeProps(tzParam, fromDate, newStart, newEnd, 0, now));
    continuation.add("UID:" + newUid);
    continuation.add("RELATED-TO;RELTYPE=SIBLING:" + uid);
    Ics.replace(copy, copyMaster, List.of("UID", "DTSTART", "DTEND", "DURATION", "EXDATE", "RDATE", "DTSTAMP",
        "LAST-MODIFIED", "SEQUENCE", "RELATED-TO"), continuation);
    URI newTarget = sameOrigin(target, newUid + ".ics");
    SafeHttpFetcher.Response created = send("PUT", newTarget, Map.of("If-None-Match", "*"), Ics.render(copy),
        "text/calendar; charset=utf-8");

    // 2. End the old series the moment before fromDate starts (UNTIL is UTC when DTSTART has a zone).
    ZonedDateTime cut = fromDate.atStartOfDay(seriesZone).minusSeconds(1);
    String until = Ics.utc(cut);
    String rule = rrule.value().replaceAll("(?i);?UNTIL=[^;]*", "");
    rule = rule + ";UNTIL=" + until;
    Ics.replace(lines, master, List.of("RRULE", "DTSTAMP", "LAST-MODIFIED", "SEQUENCE"),
        List.of("RRULE:" + rule, "DTSTAMP:" + now, "LAST-MODIFIED:" + now, "SEQUENCE:" + sequence));
    try {
      send("PUT", target, currentEtag == null ? Map.of() : Map.of("If-Match", currentEtag), Ics.render(lines),
          "text/calendar; charset=utf-8");
    } catch (ResponseStatusException failed) {
      // Roll back the continuation so the series is not doubled.
      String createdEtag = created.header("ETag");
      try {
        send("DELETE", newTarget, createdEtag == null ? Map.of() : Map.of("If-Match", createdEtag), "", "text/plain");
      } catch (ResponseStatusException ignored) {
        // best effort; the original error is what matters
      }
      throw failed;
    }
    Map<String, String> out = written(newTarget, newUid, created);
    out.put("mode", "split");
    out.put("previousHref", target.toString());
    out.put("until", until);
    return out;
  }

  /**
   * Changes one occurrence of a recurring series (its times, title and/or description) without
   * touching the rest: an existing exception (RECURRENCE-ID) is updated, otherwise one is created
   * from a copy of the series' master (so alarms and other properties carry over).
   *
   * @param body href, etag, recurrenceId (the occurrence's original start, as returned by sync),
   *     optional startsAt/endsAt (local or offset date-time), optional title, optional description
   *     ("" clears it), timezone
   */
  public Map<String, String> saveInstance(Map<String, Object> body) {
    String href = (String) body.get("href");
    URI target = sameOrigin(http.validate(href == null ? "" : href), href);
    ZoneId fallback = zone((String) body.get("timezone"));
    Object recurrenceValue = body.get("recurrenceId");
    if (!(recurrenceValue instanceof String recurrenceRaw) || recurrenceRaw.isBlank()) {
      throw problem(HttpStatus.BAD_REQUEST, "RECURRENCEID_REQUIRED");
    }
    SafeHttpFetcher.Response current = send("GET", target, Map.of(), "", "text/plain");
    String currentEtag = current.header("ETag");
    String etag = (String) body.get("etag");
    if (etag != null && !etag.isBlank() && currentEtag != null && !currentEtag.equals(etag)) {
      throw problem(HttpStatus.CONFLICT, "CALDAV_CONFLICT");
    }
    List<String> lines = Ics.unfold(current.text());
    int[] master = null;
    for (int[] block : Ics.events(lines)) {
      if (Ics.property(lines, block, "RECURRENCE-ID").isEmpty() && Ics.property(lines, block, "RRULE").isPresent()) { master = block; break; }
    }
    if (master == null) throw problem(HttpStatus.CONFLICT, "CALDAV_NOT_A_SERIES");
    Ics.Line dtstart = Ics.property(lines, master, "DTSTART").orElseThrow(() -> problem(HttpStatus.CONFLICT, "CALDAV_NOT_A_SERIES"));
    Ics.When masterStart = Ics.when(dtstart, fallback);
    if (masterStart.allDay()) throw problem(HttpStatus.CONFLICT, "CALDAV_ALL_DAY_SERIES_UNSUPPORTED");
    boolean zoned = dtstart.param("TZID") != null;
    ZoneId seriesZone = zoned ? masterStart.time().getZone() : fallback;
    String tzParam = zoned ? ";TZID=" + dtstart.param("TZID") : "";
    Ics.When original = input(recurrenceRaw, seriesZone, "recurrenceId");
    if (original.allDay()) throw problem(HttpStatus.BAD_REQUEST, "RECURRENCEID_INVALID");
    java.time.Instant originalInstant = original.time().toInstant();
    Duration length = Ics.property(lines, master, "DTEND").map(line -> Ics.when(line, seriesZone))
        .filter(end -> !end.allDay()).map(end -> Duration.between(masterStart.time(), end.time())).orElse(Duration.ofHours(1));

    int[] override = null;
    for (int[] block : Ics.events(lines)) {
      Optional<Ics.Line> rid = Ics.property(lines, block, "RECURRENCE-ID");
      if (rid.isPresent()) {
        Ics.When when = Ics.when(rid.get(), seriesZone);
        if (!when.allDay() && when.time().toInstant().equals(originalInstant)) { override = block; break; }
      }
    }
    String mode = override == null ? "created" : "updated";
    if (override == null) {
      // A fresh exception: copy the master, minus the recurrence rules, plus RECURRENCE-ID.
      List<String> copy = new ArrayList<>(lines.subList(master[0], master[1] + 1));
      int[] copyRange = {0, copy.size() - 1};
      ZonedDateTime originalLocal = original.time().withZoneSameInstant(seriesZone);
      String rid = zoned ? "RECURRENCE-ID" + tzParam + ":" + Ics.LOCAL.format(originalLocal.toLocalDateTime())
          : "RECURRENCE-ID:" + Ics.utc(originalLocal);
      Ics.replace(copy, copyRange, List.of("RRULE", "RDATE", "EXDATE", "RECURRENCE-ID", "DTSTART", "DTEND", "DURATION", "SEQUENCE"),
          List.of(rid, "DTSTART" + tzParam + ":" + local(originalLocal, zoned),
              "DTEND" + tzParam + ":" + local(originalLocal.plus(length), zoned), "SEQUENCE:0"));
      int insertAt = lines.size() - 1;
      while (insertAt > 0 && !lines.get(insertAt).equalsIgnoreCase("END:VCALENDAR")) insertAt--;
      lines.addAll(insertAt, copy);
      for (int[] block : Ics.events(lines)) if (block[0] == insertAt) override = block;
    }
    List<String> names = new ArrayList<>(List.of("DTSTAMP", "LAST-MODIFIED", "SEQUENCE"));
    String now = Ics.utc(ZonedDateTime.now(java.time.ZoneOffset.UTC));
    int sequence = Ics.property(lines, override, "SEQUENCE").map(line -> parseInt(line.value())).orElse(0) + 1;
    List<String> props = new ArrayList<>(List.of("DTSTAMP:" + now, "LAST-MODIFIED:" + now, "SEQUENCE:" + sequence));
    if (body.get("startsAt") instanceof String startsAt && !startsAt.isBlank()) {
      Ics.When starts = input(startsAt, seriesZone, "startsAt");
      Ics.When ends = body.get("endsAt") instanceof String e && !e.isBlank() ? input(e, seriesZone, "endsAt")
          : new Ics.When(null, starts.time().plus(length));
      if (starts.allDay() || ends.allDay()) throw problem(HttpStatus.BAD_REQUEST, "CALDAV_MIXED_ALL_DAY");
      if (!ends.time().isAfter(starts.time())) throw problem(HttpStatus.BAD_REQUEST, "CALDAV_END_BEFORE_START");
      names.addAll(List.of("DTSTART", "DTEND", "DURATION"));
      props.add("DTSTART" + tzParam + ":" + local(starts.time().withZoneSameInstant(seriesZone), zoned));
      props.add("DTEND" + tzParam + ":" + local(ends.time().withZoneSameInstant(seriesZone), zoned));
    }
    if (body.get("title") instanceof String title && !title.isBlank()) {
      names.add("SUMMARY");
      props.add("SUMMARY:" + Ics.escape(title.strip()));
    }
    if (body.get("description") instanceof String description) {
      names.add("DESCRIPTION");
      if (!description.isBlank()) props.add("DESCRIPTION:" + Ics.escape(description.strip()));
    }
    Ics.replace(lines, override, names, props);
    SafeHttpFetcher.Response put = send("PUT", target, currentEtag == null ? Map.of() : Map.of("If-Match", currentEtag),
        Ics.render(lines), "text/calendar; charset=utf-8");
    Map<String, String> out = written(target, Ics.property(lines, master, "UID").map(Ics.Line::value).orElse(""), put);
    out.put("mode", mode);
    return out;
  }

  private static String local(ZonedDateTime time, boolean zoned) {
    return zoned ? Ics.LOCAL.format(time.toLocalDateTime()) : Ics.utc(time);
  }

  /** Moves an event (its whole resource) to another calendar on the same server. */
  public Map<String, String> move(String href, String etag, String calendarUrl) {
    URI source = sameOrigin(http.validate(href == null ? "" : href), href);
    URI calendar = withSlash(sameOrigin(source, calendarUrl == null ? "" : calendarUrl));
    URI destination = sameOrigin(source, calendar.resolve(lastSegment(source)).toString());
    if (destination.equals(source)) throw problem(HttpStatus.BAD_REQUEST, "CALDAV_SAME_CALENDAR");
    Map<String, String> headers = new LinkedHashMap<>();
    headers.put("Destination", destination.toString());
    headers.put("Overwrite", "F");
    if (etag != null && !etag.isBlank()) headers.put("If-Match", etag);
    SafeHttpFetcher.Response response = send("MOVE", source, headers, "", "text/plain");
    Map<String, String> out = new LinkedHashMap<>();
    out.put("href", destination.toString());
    out.put("etag", Optional.ofNullable(response.header("ETag")).orElse(""));
    return out;
  }

  private static List<String> timeProps(String tzParam, LocalDate day, LocalTime start, LocalTime end, int sequence, String now) {
    LocalDate endDay = end.isAfter(start) ? day : day.plusDays(1);
    return List.of("DTSTART" + tzParam + ":" + Ics.LOCAL.format(day.atTime(start)),
        "DTEND" + tzParam + ":" + Ics.LOCAL.format(endDay.atTime(end)),
        "DTSTAMP:" + now, "LAST-MODIFIED:" + now, "SEQUENCE:" + sequence);
  }

  private static LocalTime time(Object value, String field) {
    if (!(value instanceof String s) || !s.matches("\\d{2}:\\d{2}")) {
      throw problem(HttpStatus.BAD_REQUEST, field.toUpperCase(Locale.ROOT) + "_INVALID");
    }
    return LocalTime.parse(s);
  }
}
