package com.modulo.remote;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;

import com.modulo.security.AuthenticatedUserService;
import com.sun.net.httpserver.HttpServer;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Base64;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.server.ResponseStatusException;

class CalDavServiceTest {
  private HttpServer server;
  private String base;
  private CalDavService caldav;
  private final Map<String, String> stored = new HashMap<>();
  /** Fake Radicale: path -> ics body; etags are "e<version>". */
  private final Map<String, String> files = new LinkedHashMap<>();
  private final Map<String, Integer> versions = new HashMap<>();
  private final List<String> requests = new ArrayList<>();

  private static final String SERIES = String.join("\r\n", "BEGIN:VCALENDAR", "VERSION:2.0",
      "BEGIN:VTIMEZONE", "TZID:Europe/Berlin", "END:VTIMEZONE",
      "BEGIN:VEVENT", "UID:morning", "DTSTART;TZID=Europe/Berlin:20260512T083000", "DTEND;TZID=Europe/Berlin:20260512T100000",
      "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "EXDATE;TZID=Europe/Berlin:20260720T083000", "SUMMARY:Morning", "SEQUENCE:2",
      "END:VEVENT",
      "BEGIN:VEVENT", "UID:morning", "RECURRENCE-ID;TZID=Europe/Berlin:20260519T083000",
      "DTSTART;TZID=Europe/Berlin:20260519T090000", "DTEND;TZID=Europe/Berlin:20260519T100000", "SUMMARY:Morning late",
      "END:VEVENT", "END:VCALENDAR", "");

  private static final String SINGLE = String.join("\r\n", "BEGIN:VCALENDAR", "VERSION:2.0", "BEGIN:VEVENT", "UID:dentist",
      "DTSTART:20261124T090000Z", "DTEND:20261124T100000Z", "SUMMARY:Dentist", "X-KEEP:me", "SEQUENCE:1",
      "BEGIN:VALARM", "ACTION:DISPLAY", "TRIGGER:-PT15M", "DESCRIPTION:Reminder", "END:VALARM",
      "END:VEVENT", "END:VCALENDAR", "");

  @BeforeEach
  void start() throws Exception {
    files.put("/ik/blocks/morning.ics", SERIES);
    files.put("/ik/appts/dentist.ics", SINGLE);
    files.keySet().forEach(path -> versions.put(path, 1));
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/", exchange -> {
      String method = exchange.getRequestMethod();
      String path = exchange.getRequestURI().getPath();
      String body = new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8);
      String ifMatch = exchange.getRequestHeaders().getFirst("If-Match");
      String ifNone = exchange.getRequestHeaders().getFirst("If-None-Match");
      requests.add(method + " " + path + " match=" + ifMatch + " none=" + ifNone + " auth="
          + exchange.getRequestHeaders().getFirst("Authorization"));
      int status = 200;
      String response = "";
      switch (method) {
        case "PROPFIND" -> {
          status = 207;
          response = "<multistatus xmlns=\"DAV:\" xmlns:C=\"urn:ietf:params:xml:ns:caldav\" xmlns:ICAL=\"http://apple.com/ns/ical/\">"
              + "<response><href>/ik/</href><propstat><prop><resourcetype><principal/><collection/></resourcetype></prop></propstat></response>"
              + cal("/ik/blocks/", "01 Time Blocks", "#db1414ff", true)
              + cal("/ik/appts/", "02 Appointments", "#020c97ff", true)
              + cal("/ik/todo/", "Tasks only", "", false).replace("VEVENT", "VTODO")
              + "</multistatus>";
        }
        case "REPORT" -> {
          status = 207;
          StringBuilder out = new StringBuilder("<multistatus xmlns=\"DAV:\" xmlns:C=\"urn:ietf:params:xml:ns:caldav\">");
          for (Map.Entry<String, String> file : files.entrySet()) {
            if (!file.getKey().startsWith(path)) continue;
            String data = file.getKey().endsWith("morning.ics") ? expandedMorning() : file.getValue();
            out.append("<response><href>").append(file.getKey()).append("</href><propstat><prop><getetag>\"e")
                .append(versions.get(file.getKey())).append("\"</getetag><C:calendar-data>")
                .append(data.replace("&", "&amp;").replace("<", "&lt;")).append("</C:calendar-data></prop></propstat></response>");
          }
          response = out.append("</multistatus>").toString();
        }
        case "GET" -> {
          if (!files.containsKey(path)) status = 404;
          else {
            response = files.get(path);
            exchange.getResponseHeaders().add("ETag", "\"e" + versions.get(path) + "\"");
          }
        }
        case "PUT" -> {
          if ("*".equals(ifNone) && files.containsKey(path)) status = 412;
          else if (ifMatch != null && !ifMatch.equals("\"e" + versions.get(path) + "\"")) status = 412;
          else {
            files.put(path, body);
            versions.merge(path, 1, Integer::sum);
            status = 201;
            exchange.getResponseHeaders().add("ETag", "\"e" + versions.get(path) + "\"");
          }
        }
        case "DELETE" -> {
          if (ifMatch != null && !ifMatch.equals("\"e" + versions.get(path) + "\"")) status = 412;
          else { files.remove(path); status = 204; }
        }
        case "MOVE" -> {
          String destination = java.net.URI.create(exchange.getRequestHeaders().getFirst("Destination")).getPath();
          requests.set(requests.size() - 1, requests.get(requests.size() - 1) + " dest=" + destination
              + " overwrite=" + exchange.getRequestHeaders().getFirst("Overwrite"));
          if (!files.containsKey(path)) status = 404;
          else if (ifMatch != null && !ifMatch.equals("\"e" + versions.get(path) + "\"")) status = 412;
          else if (files.containsKey(destination)) status = 412;
          else { files.put(destination, files.remove(path)); versions.put(destination, 1); status = 201; }
        }
        default -> status = 405;
      }
      byte[] bytes = response.getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(status, status == 204 ? -1 : bytes.length);
      if (status != 204) exchange.getResponseBody().write(bytes);
      exchange.close();
    });
    server.start();
    base = "http://127.0.0.1:" + server.getAddress().getPort();
    RemoteCredentialStore credentials = new RemoteCredentialStore(mock(JdbcTemplate.class), mock(AuthenticatedUserService.class),
        Base64.getEncoder().encodeToString(new byte[32])) {
      @Override
      public Map<String, String> current() {
        return stored;
      }
    };
    caldav = new CalDavService(new SafeHttpFetcher(true), credentials);
    stored.put("caldavUsername", "modulo");
    stored.put("caldavPassword", "pw");
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  private static String cal(String href, String name, String color, boolean writable) {
    return "<response><href>" + href + "</href><propstat><prop><resourcetype><C:calendar/><collection/></resourcetype>"
        + "<displayname>" + name + "</displayname><ICAL:calendar-color>" + color + "</ICAL:calendar-color>"
        + "<C:supported-calendar-component-set><C:comp name=\"VEVENT\"/></C:supported-calendar-component-set>"
        + "<current-user-privilege-set><privilege><read/></privilege>" + (writable ? "<privilege><write/></privilege>" : "")
        + "</current-user-privilege-set></prop></propstat></response>";
  }

  /** What Radicale returns for <expand>: one VEVENT per instance, in UTC, each with RECURRENCE-ID. */
  private static String expandedMorning() {
    return String.join("\r\n", "BEGIN:VCALENDAR", "BEGIN:VEVENT", "UID:morning", "RECURRENCE-ID:20261123T073000Z",
        "DTSTART:20261123T073000Z", "DTEND:20261123T090000Z", "SUMMARY:Morning", "END:VEVENT",
        "BEGIN:VEVENT", "UID:morning", "RECURRENCE-ID:20261124T073000Z", "DTSTART:20261124T073000Z",
        "DTEND:20261124T090000Z", "SUMMARY:Morning", "END:VEVENT", "END:VCALENDAR", "");
  }

  private static String reason(Runnable call) {
    try {
      call.run();
      return null;
    } catch (ResponseStatusException failure) {
      return failure.getReason();
    }
  }

  @Test
  void syncDiscoversCalendarsBelowThePrincipalAndExpandsSeries() {
    Map<String, Object> result = caldav.sync(base + "/ik/", "2026-11-23", "2026-11-30", "Europe/Berlin");
    @SuppressWarnings("unchecked")
    List<Map<String, Object>> calendars = (List<Map<String, Object>>) result.get("calendars");
    assertThat(calendars).extracting(c -> c.get("name")).containsExactly("01 Time Blocks", "02 Appointments");
    @SuppressWarnings("unchecked")
    List<Map<String, String>> events = (List<Map<String, String>>) result.get("events");
    assertThat(events).hasSize(3);
    Map<String, String> first = events.get(0);
    assertThat(first).containsEntry("title", "Morning").containsEntry("startsAt", "2026-11-23T08:30:00+01:00")
        .containsEntry("recurring", "true").containsEntry("calendarName", "01 Time Blocks")
        .containsEntry("etag", "\"e1\"").containsEntry("href", base + "/ik/blocks/morning.ics");
    assertThat(first.get("remoteId")).isEqualTo("morning|2026-11-23T08:30:00+01:00");
    assertThat(events.get(2)).containsEntry("title", "Dentist").containsEntry("recurring", "false")
        .containsEntry("startsAt", "2026-11-24T10:00:00+01:00");
    assertThat(requests.get(0)).startsWith("PROPFIND /ik/").contains("Basic " + Base64.getEncoder().encodeToString("modulo:pw".getBytes()));
  }

  @Test
  void needsServerHeldCredentials() {
    stored.clear();
    assertThat(reason(() -> caldav.sync(base + "/ik/", null, null, null))).isEqualTo("CREDENTIAL_MISSING_CALDAV");
  }

  @Test
  void createsEventsWithoutOverwriting() {
    Map<String, String> created = caldav.save(Map.of("calendarUrl", base + "/ik/appts/", "title", "Call, Bob",
        "startsAt", "2026-11-25T14:00", "endsAt", "2026-11-25T14:30", "timezone", "Europe/Berlin", "location", "Phone"));
    String path = created.get("href").substring(base.length());
    assertThat(path).startsWith("/ik/appts/").endsWith(".ics");
    assertThat(requests.get(requests.size() - 1)).contains("PUT " + path).contains("none=*");
    String ics = files.get(path);
    assertThat(ics).contains("SUMMARY:Call\\, Bob").contains("DTSTART:20261125T130000Z").contains("DTEND:20261125T133000Z")
        .contains("LOCATION:Phone").contains("UID:" + created.get("uid"));
    assertThat(created.get("etag")).isEqualTo("\"e1\"");
  }

  @Test
  void updatesKeepUnknownPropertiesAndAlarmsAndUseIfMatch() {
    Map<String, String> updated = caldav.save(Map.of("href", base + "/ik/appts/dentist.ics", "etag", "\"e1\"",
        "title", "Dentist (moved)", "startsAt", "2026-11-26T09:00", "endsAt", "2026-11-26T09:45", "timezone", "Europe/Berlin"));
    String ics = files.get("/ik/appts/dentist.ics");
    assertThat(ics).contains("SUMMARY:Dentist (moved)").contains("DTSTART:20261126T080000Z").contains("X-KEEP:me")
        .contains("BEGIN:VALARM").contains("DESCRIPTION:Reminder").contains("SEQUENCE:2").doesNotContain("20261124T090000Z");
    assertThat(requests.get(requests.size() - 1)).contains("PUT /ik/appts/dentist.ics match=\"e1\"");
    assertThat(updated.get("etag")).isEqualTo("\"e2\"");
  }

  @Test
  void staleEtagIsAConflict() {
    assertThat(reason(() -> caldav.save(Map.of("href", base + "/ik/appts/dentist.ics", "etag", "\"e0\"",
        "title", "X", "startsAt", "2026-11-26T09:00")))).isEqualTo("CALDAV_CONFLICT");
    assertThat(files.get("/ik/appts/dentist.ics")).isEqualTo(SINGLE);
  }

  @Test
  void recurringEventsAreNotEditedOrDeletedAsSingles() {
    assertThat(reason(() -> caldav.save(Map.of("href", base + "/ik/blocks/morning.ics", "title", "X",
        "startsAt", "2026-11-26T09:00")))).isEqualTo("CALDAV_RECURRING_READ_ONLY");
    assertThat(reason(() -> caldav.delete(base + "/ik/blocks/morning.ics", null))).isEqualTo("CALDAV_RECURRING_READ_ONLY");
    assertThat(files).containsKey("/ik/blocks/morning.ics");
  }

  @Test
  void rejectsInvalidInput() {
    assertThat(reason(() -> caldav.sync(base + "/ik/", null, null, null))).isNull();
    assertThat(reason(() -> caldav.save(Map.of("calendarUrl", base + "/ik/appts/", "title", "X", "startsAt", "bad"))))
        .isEqualTo("STARTSAT_INVALID");
  }

  @Test
  void retimingASeriesEndsTheOldOneAndStartsANewOne() {
    Map<String, String> result = caldav.retimeSeries(Map.of("href", base + "/ik/blocks/morning.ics", "etag", "\"e1\"",
        "start", "06:15", "end", "08:45", "from", "2026-11-23", "timezone", "Europe/Berlin"));
    assertThat(result).containsEntry("mode", "split").containsEntry("until", "20261122T225959Z");
    String old = files.get("/ik/blocks/morning.ics");
    assertThat(old).contains("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;UNTIL=20261122T225959Z").contains("SEQUENCE:3")
        .contains("DTSTART;TZID=Europe/Berlin:20260512T083000").contains("RECURRENCE-ID;TZID=Europe/Berlin:20260519T083000");
    String fresh = files.get(result.get("href").substring(base.length()));
    assertThat(fresh).contains("DTSTART;TZID=Europe/Berlin:20261123T061500").contains("DTEND;TZID=Europe/Berlin:20261123T084500")
        .contains("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR").contains("SUMMARY:Morning").contains("UID:" + result.get("uid"))
        .contains("RELATED-TO;RELTYPE=SIBLING:morning").contains("BEGIN:VTIMEZONE")
        .doesNotContain("RECURRENCE-ID").doesNotContain("EXDATE").doesNotContain("UID:morning");
    // The new series was written first, without overwriting; the old one with its ETag.
    assertThat(requests).anyMatch(r -> r.startsWith("PUT /ik/blocks/" + result.get("uid") + ".ics") && r.contains("none=*"));
    assertThat(requests).anyMatch(r -> r.startsWith("PUT /ik/blocks/morning.ics match=\"e1\""));
  }

  @Test
  void retimingBeforeTheSeriesStartsChangesItInPlace() {
    Map<String, String> result = caldav.retimeSeries(Map.of("href", base + "/ik/blocks/morning.ics",
        "start", "06:15", "end", "08:45", "from", "2026-05-01", "timezone", "Europe/Berlin"));
    assertThat(result).containsEntry("mode", "in-place");
    assertThat(files.get("/ik/blocks/morning.ics")).contains("DTSTART;TZID=Europe/Berlin:20260512T061500")
        .contains("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR\r\n");
    assertThat(files).hasSize(2);
  }

  @Test
  void deletesSingleEventsWithIfMatch() {
    caldav.delete(base + "/ik/appts/dentist.ics", "\"e1\"");
    assertThat(files).doesNotContainKey("/ik/appts/dentist.ics");
    assertThat(requests.get(requests.size() - 1)).contains("DELETE /ik/appts/dentist.ics match=\"e1\"");
  }

  @Test
  void editingOneOccurrenceCreatesAnExceptionAndLeavesTheSeries() {
    Map<String, String> result = caldav.saveInstance(Map.of("href", base + "/ik/blocks/morning.ics", "etag", "\"e1\"",
        "recurrenceId", "2026-11-24T08:30:00+01:00", "startsAt", "2026-11-24T07:00", "endsAt", "2026-11-24T09:15",
        "description", "[ ] Gym\n[x] Breakfast", "timezone", "Europe/Berlin"));
    assertThat(result).containsEntry("mode", "created").containsEntry("etag", "\"e2\"");
    String ics = files.get("/ik/blocks/morning.ics");
    assertThat(ics).contains("RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")
        .contains("DTSTART;TZID=Europe/Berlin:20260512T083000")
        .contains("RECURRENCE-ID;TZID=Europe/Berlin:20261124T083000")
        .contains("DTSTART;TZID=Europe/Berlin:20261124T070000").contains("DTEND;TZID=Europe/Berlin:20261124T091500")
        .contains("DESCRIPTION:[ ] Gym\\n[x] Breakfast")
        .contains("RECURRENCE-ID;TZID=Europe/Berlin:20260519T083000");
    // The exception is a full copy (summary kept), without recurrence rules of its own.
    String exception = ics.substring(ics.indexOf("RECURRENCE-ID;TZID=Europe/Berlin:20261124T083000"));
    assertThat(exception.substring(0, exception.indexOf("END:VEVENT"))).contains("SUMMARY:Morning").doesNotContain("RRULE")
        .doesNotContain("EXDATE");
    assertThat(Ics.events(Ics.unfold(ics))).hasSize(3);
  }

  @Test
  void editingAnOccurrenceTwiceUpdatesTheSameException() {
    caldav.saveInstance(Map.of("href", base + "/ik/blocks/morning.ics", "recurrenceId", "2026-05-19T08:30:00+02:00",
        "title", "Morning (late)", "timezone", "Europe/Berlin"));
    String ics = files.get("/ik/blocks/morning.ics");
    assertThat(Ics.events(Ics.unfold(ics))).hasSize(2);
    assertThat(ics).contains("SUMMARY:Morning (late)").contains("DTSTART;TZID=Europe/Berlin:20260519T090000");
    assertThat(reason(() -> caldav.saveInstance(Map.of("href", base + "/ik/appts/dentist.ics",
        "recurrenceId", "2026-11-24T10:00:00+01:00")))).isEqualTo("CALDAV_NOT_A_SERIES");
  }

  @Test
  void movesAnEventToAnotherCalendarWithoutOverwriting() {
    Map<String, String> moved = caldav.move(base + "/ik/appts/dentist.ics", "\"e1\"", base + "/ik/blocks/");
    assertThat(moved).containsEntry("href", base + "/ik/blocks/dentist.ics");
    assertThat(files).containsKey("/ik/blocks/dentist.ics").doesNotContainKey("/ik/appts/dentist.ics");
    assertThat(requests.get(requests.size() - 1)).contains("MOVE /ik/appts/dentist.ics match=\"e1\"")
        .contains("dest=/ik/blocks/dentist.ics overwrite=F");
    files.put("/ik/appts/dentist.ics", SINGLE);
    versions.put("/ik/appts/dentist.ics", 1);
    assertThat(reason(() -> caldav.move(base + "/ik/appts/dentist.ics", null, base + "/ik/blocks/"))).isEqualTo("CALDAV_CONFLICT");
    assertThat(reason(() -> caldav.move(base + "/ik/appts/dentist.ics", null, base + "/ik/appts/"))).isEqualTo("CALDAV_SAME_CALENDAR");
  }

  @Test
  void icsRoundTripFoldsAndEscapes() {
    String longValue = "x".repeat(200);
    String rendered = Ics.render(List.of("DESCRIPTION:" + longValue));
    assertThat(rendered.split("\r\n")).allMatch(line -> line.getBytes(StandardCharsets.UTF_8).length <= 75);
    assertThat(Ics.unfold(rendered)).containsExactly("DESCRIPTION:" + longValue);
    assertThat(Ics.unescape(Ics.escape("a, b; c\nd\\e"))).isEqualTo("a, b; c\nd\\e");
    assertThat(Ics.when(Ics.parse("DTSTART;TZID=Europe/Berlin:20260512T083000"), ZoneId.of("UTC")).time().getZone())
        .isEqualTo(ZoneId.of("Europe/Berlin"));
  }
}
