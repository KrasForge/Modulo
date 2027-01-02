package com.modulo.integrations.praxis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.io.OutputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/** MODULO-01: a killed backend resumes from last_cursor with no event lost or stored twice. */
@Testcontainers
class PraxisStreamBridgeTest {
  @Container
  static final PostgreSQLContainer<?> database = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static DriverManagerDataSource source;
  static final int EVENTS = 6;

  JdbcTemplate jdbc;
  DataSourceTransactionManager manager;
  PraxisStreamStore store;
  HttpServer server;
  PraxisClient client;
  final List<Long> requestedAfter = new CopyOnWriteArrayList<>();
  volatile int holdAfter = Integer.MAX_VALUE;     // the first connection stalls after this many events
  final CountDownLatch released = new CountDownLatch(1);
  volatile int status = 200;
  final Map<Long, String> events = new java.util.concurrent.ConcurrentHashMap<>();
  final ObjectMapper json = new ObjectMapper();

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
  }

  @BeforeEach
  void setUp() throws IOException {
    jdbc = new JdbcTemplate(source);
    jdbc.update("TRUNCATE praxis_stream_events, praxis_stream_cursors, inbox_cards CASCADE");
    jdbc.update("INSERT INTO users(id, username) VALUES (7, 'seven') ON CONFLICT DO NOTHING");
    manager = new DataSourceTransactionManager(source);
    store = new PraxisStreamStore(jdbc, manager, new com.modulo.inbox.InboxCards(jdbc), new ObjectMapper());
    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.setExecutor(java.util.concurrent.Executors.newCachedThreadPool());
    server.createContext("/v1/processes/p-1/events", exchange -> {
      long after = Long.parseLong(exchange.getRequestURI().getQuery().replaceAll(".*after=(\\d+).*", "$1"));
      requestedAfter.add(after);
      if (status != 200) {
        byte[] body = "{\"error\":{\"code\":\"praxis_down\"}}".getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().add("Content-Type", "application/json");
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
        exchange.close();
        return;
      }
      exchange.getResponseHeaders().add("Content-Type", "text/event-stream");
      exchange.sendResponseHeaders(200, 0);
      try (OutputStream out = exchange.getResponseBody()) {
        int sent = 0;
        for (long cursor = after + 1; cursor <= EVENTS; cursor++) {
          if (requestedAfter.size() == 1 && sent == holdAfter) {
            released.await(30, TimeUnit.SECONDS);      // a stalled live stream, until the backend dies
            return;
          }
          String frame = "{\"cursor\":" + cursor + ",\"event\":" + events.getOrDefault(cursor, "{\"process_id\":\"p-1\",\"type\":\"step." + cursor + "\"}") + "}";
          out.write(("id: " + cursor + "\nevent: praxis\ndata: " + frame + "\n\n").getBytes(StandardCharsets.UTF_8));
          out.flush();
          sent++;
        }
      } catch (InterruptedException | IOException closed) {
        // the consumer went away
      }
    });
    server.start();
    PraxisProperties properties = new PraxisProperties();
    properties.setEnabled(true);
    properties.setBaseUrl("http://127.0.0.1:" + server.getAddress().getPort());
    client = new PraxisClient(properties, json, Map.of("PRAXIS_MODULO_TOKEN", "t".repeat(40))::get);
    store.subscribe(7, "p-1", "user-7");
  }

  @AfterEach
  void tearDown() {
    released.countDown();
    server.stop(0);
  }

  PraxisStreamBridge bridge(SimpMessagingTemplate messaging) {
    @SuppressWarnings("unchecked")
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    PraxisStreamBridge bridge = new PraxisStreamBridge(clients, store, messaging, manager, json);
    bridge.setLeaseSeconds(1);
    return bridge;
  }

  List<Long> storedCursors() {
    return jdbc.queryForList("SELECT cursor FROM praxis_stream_events WHERE owner_id=7 AND process_id='p-1' ORDER BY id", Long.class);
  }

  long lastCursor() {
    return jdbc.queryForObject("SELECT last_cursor FROM praxis_stream_cursors WHERE owner_id=7 AND process_id='p-1'", Long.class);
  }

  String state() {
    return jdbc.queryForObject("SELECT state FROM praxis_stream_cursors WHERE owner_id=7 AND process_id='p-1'", String.class);
  }

  static void await(java.util.function.BooleanSupplier condition) throws InterruptedException {
    long deadline = System.nanoTime() + Duration.ofSeconds(20).toNanos();
    while (!condition.getAsBoolean()) {
      if (System.nanoTime() > deadline) throw new AssertionError("condition not met in time");
      Thread.sleep(50);
    }
  }

  @Test
  void aKilledBackendResumesFromTheLastCommittedCursorWithoutLossOrDuplicates() throws Exception {
    holdAfter = 3;
    SimpMessagingTemplate before = mock(SimpMessagingTemplate.class);
    PraxisStreamBridge first = bridge(before);
    first.supervise();
    await(() -> lastCursor() == 3);
    first.deliver();
    first.kill();                                    // no graceful release: the lease must expire

    SimpMessagingTemplate after = mock(SimpMessagingTemplate.class);
    PraxisStreamBridge restarted = bridge(after);
    restarted.supervise();                           // lease still held: nothing claimed yet
    assertThat(requestedAfter).containsExactly(0L);
    Thread.sleep(1100);
    restarted.supervise();
    await(() -> "finished".equals(state()));
    restarted.deliver();

    assertThat(requestedAfter).containsExactly(0L, 3L);
    assertThat(storedCursors()).containsExactly(1L, 2L, 3L, 4L, 5L, 6L);
    assertThat(lastCursor()).isEqualTo(EVENTS);
    List<Long> delivered = new ArrayList<>();
    for (SimpMessagingTemplate messaging : List.of(before, after)) {
      var captor = org.mockito.ArgumentCaptor.forClass(Object.class);
      verify(messaging, atLeast(0)).convertAndSendToUser(eq("7"), eq("/queue/praxis"), captor.capture());
      for (Object message : captor.getAllValues()) delivered.add((Long) ((Map<?, ?>) message).get("cursor"));
    }
    assertThat(delivered).containsExactly(1L, 2L, 3L, 4L, 5L, 6L);
  }

  /** The bridge stops at the end of an attempt. After a retry it has to read on, and tell the hooks how that one ended. */
  @Test
  void aRetriedProcessIsFollowedAgainFromItsLastCursor() throws Exception {
    var process = new java.util.concurrent.atomic.AtomicReference<>("failed");
    server.createContext("/v1/processes/p-1", exchange -> {
      byte[] body = ("{\"process_id\":\"p-1\",\"attempt_id\":\"a-1\",\"state\":\"" + process.get() + "\"}").getBytes(StandardCharsets.UTF_8);
      exchange.getResponseHeaders().add("Content-Type", "application/json");
      exchange.sendResponseHeaders(200, body.length);
      exchange.getResponseBody().write(body);
      exchange.close();
    });
    List<String> ends = new CopyOnWriteArrayList<>();
    PraxisFinishHook hook = new PraxisFinishHook() {
      @Override public void onFinished(long ownerId, String processId, com.fasterxml.jackson.databind.JsonNode ended) {
        ends.add("finished " + ownerId + " " + processId);
      }

      @Override public void onFailed(long ownerId, String processId, com.fasterxml.jackson.databind.JsonNode ended) {
        ends.add("failed " + ownerId + " " + processId);
      }
    };
    PraxisStreamBridge bridge = bridge(mock(SimpMessagingTemplate.class));
    bridge.setFinishHooks(List.of(hook));
    bridge.supervise();
    await(() -> ends.size() == 1);
    bridge.supervise();                              // the attempt ended: nobody reads the stream now
    assertThat(requestedAfter).containsExactly(0L);

    process.set("completed");
    store.reopen(8, "p-1");                          // not this user's process
    assertThat(state()).isEqualTo("finished");
    store.reopen(7, "p-1");
    bridge.supervise();
    await(() -> ends.size() == 2);

    assertThat(ends).containsExactly("failed 7 p-1", "finished 7 p-1");
    assertThat(requestedAfter).containsExactly(0L, 6L);
    assertThat(storedCursors()).containsExactly(1L, 2L, 3L, 4L, 5L, 6L);
    assertThat(state()).isEqualTo("finished");
  }

  /** An effect as Praxis' effect_service writes it: the effect itself is JSON in a string. */
  String effect(String type, String id, String target) throws Exception {
    String effect = json.writeValueAsString(Map.of("effect_id", id, "process_id", "p-1", "attempt_id", "a-1", "kind", "file_write",
        "target", target, "version", 1, "reversible", true, "payload", Map.of("text", "x")));
    return json.writeValueAsString(Map.of("process_id", "p-1", "type", type, "payload", Map.of("effect_id", id, "effect", effect)));
  }

  /** MODULO-206: cards are written with the cursor, so a restart neither loses nor repeats one. */
  @Test
  void aRestartMidStreamLeavesEachInboxCardOnce() throws Exception {
    events.put(2L, effect("effect.proposed", "e-1", "docs/a.md"));
    events.put(3L, effect("effect.proposed", "e-2", "docs/b.md"));
    events.put(4L, effect("effect.approved", "e-1", "docs/a.md"));
    events.put(5L, effect("effect.proposed", "e-3", "docs/c.md"));
    events.put(6L, "{\"process_id\":\"p-1\",\"type\":\"effect.proposed\",\"payload\":{\"effect\":\"not json\"}}");
    holdAfter = 3;
    PraxisStreamBridge first = bridge(mock(SimpMessagingTemplate.class));
    first.supervise();
    await(() -> lastCursor() == 3);
    assertThat(cards()).containsExactly("e-1 OPEN", "e-2 OPEN");
    jdbc.update("UPDATE inbox_cards SET state='RESOLVED' WHERE external_id='e-2'");
    first.kill();
    Thread.sleep(1100);

    bridge(mock(SimpMessagingTemplate.class)).supervise();
    await(() -> "finished".equals(state()));
    assertThat(requestedAfter).containsExactly(0L, 3L);
    assertThat(cards()).containsExactly("e-1 WITHDRAWN", "e-2 RESOLVED", "e-3 OPEN");
    assertThat(lastCursor()).isEqualTo(EVENTS);              // the unreadable effect did not stop the stream
  }

  @Test
  void aCardThatCannotBeStoredKeepsTheCursorBack() throws Exception {
    jdbc.execute("CREATE FUNCTION no_cards() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'disk full'; END $$");
    jdbc.execute("CREATE TRIGGER no_cards BEFORE INSERT ON inbox_cards FOR EACH ROW EXECUTE FUNCTION no_cards()");
    events.put(2L, effect("effect.proposed", "e-1", "docs/a.md"));
    try {
      bridge(mock(SimpMessagingTemplate.class)).supervise();
      await(() -> jdbc.queryForObject("SELECT attempts FROM praxis_stream_cursors", Integer.class) == 1);
      assertThat(lastCursor()).isEqualTo(1);
    } finally {
      jdbc.execute("DROP FUNCTION no_cards CASCADE");
    }
    jdbc.update("UPDATE praxis_stream_cursors SET next_attempt_at=CURRENT_TIMESTAMP");
    bridge(mock(SimpMessagingTemplate.class)).supervise();
    await(() -> "finished".equals(state()));
    assertThat(cards()).containsExactly("e-1 OPEN");
    assertThat(storedCursors()).containsExactly(1L, 2L, 3L, 4L, 5L, 6L);
  }

  List<String> cards() {
    return jdbc.queryForList("SELECT external_id || ' ' || state FROM inbox_cards WHERE owner_id=7 ORDER BY external_id", String.class);
  }

  @Test
  void aFailedPushIsRetriedWithTheSameOutboxIdSoClientsCanDropRepeats() throws Exception {
    PraxisStreamBridge bridge = bridge(mock(SimpMessagingTemplate.class));
    bridge.supervise();
    await(() -> "finished".equals(state()));
    SimpMessagingTemplate flaky = mock(SimpMessagingTemplate.class);
    doThrow(new IllegalStateException("broker down")).doNothing()
        .when(flaky).convertAndSendToUser(any(), any(), any(Object.class));
    PraxisStreamBridge delivering = bridge(flaky);
    delivering.deliver();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM praxis_stream_events WHERE delivered_at IS NULL", Long.class))
        .isEqualTo(1L);
    jdbc.update("UPDATE praxis_stream_events SET next_attempt_at=CURRENT_TIMESTAMP");
    delivering.deliver();
    assertThat(jdbc.queryForObject("SELECT count(*) FROM praxis_stream_events WHERE delivered_at IS NULL", Long.class))
        .isZero();
    List<Map<String, Object>> replay = store.replay(7, 0, null);
    assertThat(replay).extracting(row -> row.get("cursor")).containsExactly(1L, 2L, 3L, 4L, 5L, 6L);
    assertThat(store.replay(7, (Long) replay.get(3).get("id"), "p-1")).hasSize(2);
    assertThat(store.replay(8, 0, null)).isEmpty();          // owner-scoped
    assertThat(replay).allSatisfy(row -> assertThat(row.get("settled")).isEqualTo(false));
    jdbc.update("UPDATE praxis_stream_events SET created_at=CURRENT_TIMESTAMP - interval '1 minute' WHERE cursor<=4");
    assertThat(store.replay(7, 0, null)).extracting(row -> row.get("settled"))
        .containsExactly(true, true, true, true, false, false);
  }

  @Test
  void anUnavailableHostBacksOffAndAGoneProcessStopsBeingFollowed() throws Exception {
    status = 503;
    PraxisStreamBridge bridge = bridge(mock(SimpMessagingTemplate.class));
    bridge.supervise();
    await(() -> jdbc.queryForObject("SELECT attempts FROM praxis_stream_cursors", Integer.class) == 1);
    assertThat(jdbc.queryForObject("SELECT next_attempt_at > CURRENT_TIMESTAMP FROM praxis_stream_cursors", Boolean.class))
        .isTrue();
    bridge.supervise();
    assertThat(requestedAfter).hasSize(1);                  // not retried before the backoff
    status = 404;
    jdbc.update("UPDATE praxis_stream_cursors SET next_attempt_at=CURRENT_TIMESTAMP");
    bridge.supervise();
    await(() -> "failed".equals(state()));
    jdbc.update("UPDATE praxis_stream_cursors SET updated_at=CURRENT_TIMESTAMP - interval '8 days'");
    assertThat(store.cleanup(7)).isEqualTo(1);
  }

  @Test
  void aStaleConsumerCannotAdvanceACursorItNoLongerLeases() {
    var cursor = store.claim("a", 1, 30).get(0);
    jdbc.update("UPDATE praxis_stream_cursors SET lease_owner='b'");
    assertThat(store.append("a", cursor, 1, json.createObjectNode().put("type", "x"))).isFalse();
    assertThat(storedCursors()).isEmpty();
    assertThat(store.claim("c", 1, 30)).isEmpty();          // b's lease is live
  }
}
