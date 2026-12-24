package com.modulo.stock;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateGrantService;
import com.modulo.state.PluginStateGrantService.WorkloadRequest;
import com.modulo.state.PluginStateStore;
import com.modulo.stock.StockService.*;
import java.math.BigDecimal;
import java.util.*;
import java.util.concurrent.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.function.Executable;
import org.mockito.Mockito;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
class StockServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static final ObjectMapper JSON = new ObjectMapper();
  static final String PARTS = """
      {"version": 1, "projects": [{"id": "p", "title": "Amp"}], "unknown": {"kept": true}, "parts": [
        {"id": "r", "name": "10k", "footprint": "R_0603", "quantity": 5, "location": "A1"},
        {"id": "u", "name": "Op amp", "manufacturerPart": "TL072-CP", "quantity": 1, "location": "B2", "unitCost": 0.5},
        {"id": "c", "name": "4.7u", "quantity": 9}]}""";
  static JdbcTemplate jdbc;
  static PluginStateStore store;
  static StockService stock;
  static PluginStateGrantService programs;
  static final AuthenticatedUserService users = mock(AuthenticatedUserService.class);

  @BeforeAll static void migrate() {
    var source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    jdbc = new JdbcTemplate(source);
    jdbc.update("insert into users(id, username) values (1, 'one'), (2, 'two')");
    var manager = new DataSourceTransactionManager(source);
    store = new PluginStateStore(jdbc, manager, users, JSON);
    stock = new StockService(jdbc, manager, store, JSON);
    programs = new PluginStateGrantService(jdbc, manager, users, null, null);
  }

  @BeforeEach void fill() {
    jdbc.update("delete from stock_bookings");
    jdbc.update("delete from plugin_state");
    Mockito.when(users.requireUserId()).thenReturn(1L);
    store.put("personal", "workspace-electronics", "data", 0, "modulo.workspace.electronics", 1, PARTS);
  }

  @Test void aCheckSaysWhatIsThereAndChangesNothing() {
    var before = record();
    var check = stock.check(1, List.of(
        new Wanted(List.of("R1", "R2", "R3"), null, "10K", "Resistor_SMD:R_0603", 3),
        new Wanted(List.of("R4", "R5", "R6"), null, "10k", null, 3),
        new Wanted(List.of("U1"), "tl072cp", "anything", null, 1),
        new Wanted(List.of("U2"), "NE5532", "Op amp", null, 1),
        new Wanted(List.of("C1"), null, "47u", null, 1)));
    assertFalse(check.complete());
    assertEquals(List.of("r", "r", "u", "-", "-"), check.lines().stream().map(line -> line.partId() == null ? "-" : line.partId()).toList());
    // The first three resistors leave two for the second line.
    assertEquals(List.of("0", "1", "0", "1", "1"), check.lines().stream().map(line -> line.missing().toPlainString()).toList());
    assertEquals(List.of("value", "mpn"), List.of(check.lines().get(0).by(), check.lines().get(2).by()));
    assertEquals(before, record());
    assertEquals(0, jdbc.queryForObject("select count(*) from stock_bookings", Integer.class));
    assertFalse(stock.check(2, List.of(new Wanted(null, null, "10k", null, 1))).complete());
  }

  @Test void aBookingTakesExactlyTheseOnce() {
    var order = List.of(new Pick("r", 2), new Pick("u", 1), new Pick("r", 1));
    var first = stock.book(1, "amp-1", order, "Amp, one board", "owner");
    var again = stock.book(1, "amp-1", List.of(new Pick("u", 1), new Pick("r", 3)), "sent twice", "owner");
    assertEquals(first, again);
    assertEquals(Map.of("r", "2", "u", "0", "c", "9"), quantities());
    // Nothing else in the document changed.
    var expected = (com.fasterxml.jackson.databind.node.ObjectNode) read(PARTS);
    ((com.fasterxml.jackson.databind.node.ObjectNode) expected.at("/parts/0")).put("quantity", 2);
    ((com.fasterxml.jackson.databind.node.ObjectNode) expected.at("/parts/1")).put("quantity", 0);
    assertEquals(expected, read(record().value().toString()));
    assertEquals("StockBookingDiffers", code(() -> stock.book(1, "amp-1", List.of(new Pick("r", 1)), "", "owner")));

    var reversed = stock.reverse(1, "amp-1");
    assertNotNull(reversed.reversedAt());
    assertEquals(reversed, stock.reverse(1, "amp-1"));
    assertEquals(Map.of("r", "5", "u", "1", "c", "9"), quantities());
    // Sent once more after that, it stays reversed.
    assertEquals(reversed, stock.book(1, "amp-1", order, "", "owner"));
    assertEquals(Map.of("r", "5", "u", "1", "c", "9"), quantities());
    assertEquals(List.of(reversed), stock.bookings(1));
    assertEquals(List.of(), stock.bookings(2));
    assertEquals("StockBookingNotFound", code(() -> stock.reverse(2, "amp-1")));
  }

  @Test void allOrNothing() {
    assertEquals("StockTooLow", code(() -> stock.book(1, "a", List.of(new Pick("c", 1), new Pick("r", 6)), "", "owner")));
    assertEquals("StockPartGone", code(() -> stock.book(1, "a", List.of(new Pick("c", 1), new Pick("x", 1)), "", "owner")));
    assertEquals("StockPartGone", code(() -> stock.book(2, "a", List.of(new Pick("c", 1)), "", "owner")));
    for (var wrong : List.of(List.<Pick>of(), List.of(new Pick("r", 0)), List.of(new Pick("r", -1)), List.of(new Pick(null, 1))))
      assertEquals("StockLinesInvalid", code(() -> stock.book(1, "a", wrong, "", "owner")));
    assertEquals(Map.of("r", "5", "u", "1", "c", "9"), quantities());
    assertEquals(List.of(), stock.bookings(1));
  }

  @Test void ofTwoBookingsForTheLastPartOneSucceeds() throws Exception {
    try (var pool = Executors.newFixedThreadPool(8)) {
      for (int round = 0; round < 5; round++) {
        fill();
        var start = new CountDownLatch(1);
        var answers = new ArrayList<Future<String>>();
        for (int n = 0; n < 8; n++) {
          String id = "race-" + n / 2; // each one is sent twice at the same time
          answers.add(pool.submit(() -> {
            start.await();
            try { stock.book(1, id, List.of(new Pick("u", 1)), "", "owner"); return "booked " + id; }
            catch (StockException refused) { return refused.getReason(); }
          }));
        }
        start.countDown();
        var said = new ArrayList<String>();
        for (var answer : answers) said.add(answer.get(30, TimeUnit.SECONDS));
        assertEquals(6, Collections.frequency(said, "StockTooLow"), said.toString());
        assertEquals(1, said.stream().filter(one -> one.startsWith("booked")).distinct().count());
        assertEquals("0", quantities().get("u"));
        assertEquals(1, stock.bookings(1).size());
      }
    }
  }

  @Test void aProgramMayDoWhatItsTokenSays() {
    var reads = programs.createWorkload(new WorkloadRequest("morphe-stock", Set.of("state.read"), 3600)).token();
    var writes = programs.createWorkload(new WorkloadRequest("morphe-stock", Set.of("state.write"), 3600)).token();
    var other = programs.createWorkload(new WorkloadRequest("something-else", Set.of("state.read", "state.write"), 3600)).token();
    assertEquals(1, programs.workloadOwner(reads, "morphe-stock", false));
    assertEquals(1, programs.workloadOwner(writes, "morphe-stock", true));
    for (Executable refused : List.<Executable>of(() -> programs.workloadOwner(reads, "morphe-stock", true), () -> programs.workloadOwner(writes, "morphe-stock", false),
        () -> programs.workloadOwner(other, "morphe-stock", false), () -> programs.workloadOwner("", "morphe-stock", false), () -> programs.workloadOwner(null, "morphe-stock", false)))
      assertThrows(ResponseStatusException.class, refused);
  }

  private static PluginStateStore.StateRecord record() { return store.get("personal", "workspace-electronics", "data"); }

  private static Map<String, String> quantities() {
    var found = new HashMap<String, String>();
    record().value().path("parts").forEach(part -> found.put(part.path("id").asText(), new BigDecimal(part.path("quantity").asText()).stripTrailingZeros().toPlainString()));
    return found;
  }

  private static JsonNode read(String text) {
    try { return JSON.readTree(text); } catch (Exception broken) { throw new IllegalStateException(broken); }
  }

  private static String code(Executable action) { return assertThrows(StockException.class, action).getReason(); }
}
