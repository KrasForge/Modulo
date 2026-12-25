package com.modulo.events;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxConnector;
import com.modulo.inbox.InboxDeliveries;
import com.modulo.inbox.InboxService;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisEventDeliveries;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateStore;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.time.Instant;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** #68: there is an event exactly when there is a record, and Praxis gets it in the end. */
@Testcontainers
class DomainEventsTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final String SHA = "a".repeat(64);
  private static DriverManagerDataSource source;
  private static KeyPair pair;
  @TempDir static Path keys;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final DataSourceTransactionManager manager = new DataSourceTransactionManager(source);
  private final PraxisClient praxis = mock(PraxisClient.class);
  private ApprovalSigningService signing;
  private DomainEvents events;
  private PluginStateStore store;
  private PraxisEventDeliveries deliveries;

  @BeforeAll static void migrate() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
    pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), pair.getPublic().getEncoded());
  }

  @BeforeEach void setUp() {
    jdbc.update("delete from domain_events");
    jdbc.update("delete from plugin_state");
    jdbc.update("delete from inbox_cards");
    signing = new ApprovalSigningService(jdbc, json, keys.resolve("private.der").toString(), keys.resolve("public.der").toString(), true);
    events = new DomainEvents(jdbc, json, signing, true);
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUserId()).thenReturn(1L);
    store = new PluginStateStore(jdbc, manager, users, json);
    store.setEvents(events);
    @SuppressWarnings("unchecked") ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(praxis);
    deliveries = new PraxisEventDeliveries(jdbc, clients, json);
  }

  @Test void aCaptureIsSignedForItsOwnerAndCarriesNoText() throws Exception {
    write("universal-inbox", 0, items(7));
    write("universal-inbox", 1, items(8, 7));
    write("universal-inbox", 2, items(8, 7).replace("\"filed\":false", "\"filed\":true"));
    var found = statements();
    assertEquals(List.of("capture:note:7", "capture:note:8"), found.stream().map(e -> e.path("event_id").asText()).toList());
    JsonNode first = found.getFirst();
    assertEquals("praxis.event.v1", first.path("format").asText());
    assertEquals("modulo.capture.created", first.path("type").asText());
    assertEquals("user-1", first.path("owner").asText());
    assertEquals("2026-12-01T10:00:00Z", first.path("occurred_at").asText());
    assertTrue(first.has("cause") && first.path("cause").isNull());
    assertEquals(json.readTree("{\"source\":\"note\",\"capture_id\":\"7\",\"kind\":\"URL\",\"note_id\":7}"), first.path("data"));
    JsonNode envelope = json.readTree(jdbc.queryForObject("select envelope::text from domain_events order by id limit 1", String.class));
    assertTrue(ApprovalSigningService.verify(pair.getPublic(), envelope.path("statement").asText().getBytes(StandardCharsets.UTF_8),
        Base64.getDecoder().decode(envelope.path("signature").asText())));
  }

  @Test void importedBookingsAreAnEventWithoutAmountsAndAHistoryThatMovesInIsNone() throws Exception {
    write("workspace-finance", 0, "{\"imports\":[" + batch("a") + "," + batch("b") + "]}");
    assertEquals(List.of(), statements());
    write("workspace-finance", 1, "{\"imports\":[" + batch("a") + "," + batch("b") + "," + batch("c") + "],\"transactions\":[{\"amount\":-12}]}");
    var found = statements();
    assertEquals(1, found.size());
    assertEquals("modulo.ledger.imported", found.getFirst().path("type").asText());
    assertEquals(json.readTree("{\"batch_id\":\"c\",\"account_id\":\"acct\",\"format\":\"CSV\",\"added\":3,\"skipped\":1}"), found.getFirst().path("data"));
    write("workspace-finance", 2, "{\"version\":1,\"vault\":{\"ct\":\"x\"}}");
    assertEquals(1, statements().size());
  }

  @Test void aThoughtInTheInboxIsACaptureAndNamesItsNoteIfItHasOne() throws Exception {
    String thought = "{\"id\":\"capture-1\",\"title\":\"private\",\"kind\":\"Thought\",\"capturedAt\":\"2026-12-01T10:00:00Z\"}";
    write("workspace-para", 0, "{\"inbox\":[" + thought + "]}");
    write("workspace-para", 1, "{\"inbox\":[{\"id\":\"capture-2\",\"title\":\"x\",\"kind\":\"Voice\",\"sourceId\":\"note:9\"}," + thought + "],\"tasks\":[]}");
    var found = statements();
    assertEquals(json.readTree("{\"source\":\"para\",\"capture_id\":\"capture-1\",\"kind\":\"Thought\"}"), found.getFirst().path("data"));
    assertEquals(9, found.getLast().path("data").path("note_id").asInt());
    assertFalse(found.toString().contains("private"));
  }

  @Test void savedNotesAreEventsOnlyForSomebodyWithTriggersAndNotWhileAWorkflowWrites() {
    var transaction = new TransactionTemplate(manager);
    transaction.executeWithoutResult(status -> events.noteSaved(1, 7, 0, true));
    assertEquals(0, count());
    jdbc.update("insert into praxis_trigger_owners(owner_id) values (1)");
    try {
      transaction.executeWithoutResult(status -> {
        events.noteSaved(1, 7, 0, true);
        events.noteSaved(1, 7, 0, true);
        events.noteSaved(1, 7, 1, false);
        events.linkCreated(1, "l-1", 7, 8);
        events.quietly(() -> events.noteSaved(1, 7, 2, false));
        events.noteSaved(2, 9, 0, true);
      });
      assertEquals(List.of("note:7:0", "note:7:1", "link:l-1"), statements().stream().map(e -> e.path("event_id").asText()).toList());
    } finally {
      jdbc.update("delete from praxis_trigger_owners");
    }
  }

  @Test void aRecordThatIsRolledBackLeavesNoEvent() {
    new TransactionTemplate(manager).executeWithoutResult(status -> {
      write("universal-inbox", 0, items(7));
      assertEquals(1, count());
      status.setRollbackOnly();
    });
    assertEquals(0, count());
    assertThrows(RuntimeException.class, () -> write("universal-inbox", 5, items(7)));
    assertEquals(0, count());
    assertThrows(IllegalStateException.class, () -> events.emit(1, "x", "x", Instant.now(), null, json.createObjectNode()));
  }

  @Test void aDecisionAndItsEventAreOne() {
    var connector = mock(InboxConnector.class);
    when(connector.source()).thenReturn("praxis");
    when(connector.cause(any())).thenReturn("graph-1");
    var card = new InboxCards.NewCard("praxis", "gate:graph-1/ask", "workflow_gate", "Send it?", "", "", SHA, null);
    when(connector.current(any())).thenReturn(Optional.of(card));
    var cards = new InboxCards(jdbc);
    cards.put(1, card);
    var deliver = mock(InboxDeliveries.class);
    var inbox = new InboxService(jdbc, json, manager, signing, cards, deliver, List.of(connector));
    inbox.setEvents(events);
    InboxCard open = inbox.get(1, jdbc.queryForObject("select id from inbox_cards", UUID.class));
    var receipt = inbox.resolve(1, "me", open.id(), new InboxService.Resolution("APPROVED", SHA, "fine"));
    // Sending the decision again is the same decision.
    inbox.resolve(1, "me", open.id(), new InboxService.Resolution("APPROVED", SHA, "fine"));
    var found = statements();
    assertEquals(1, found.size());
    assertEquals("receipt:" + receipt.id(), found.getFirst().path("event_id").asText());
    assertEquals("graph-1", found.getFirst().path("cause").asText());
    assertEquals("APPROVED", found.getFirst().path("data").path("outcome").asText());
    assertFalse(found.getFirst().toString().contains("fine"));
  }

  @Test void whilePraxisIsAwaySavingWorksAndTheEventsAreShown() {
    when(praxis.event(any(), any())).thenThrow(new PraxisException("praxis_unavailable", new java.io.IOException("down")));
    write("universal-inbox", 0, items(7));
    write("universal-inbox", 1, items(8, 7));
    deliveries.deliverDue();
    // The first failure ends the round: the others would fail as well.
    verify(praxis, times(1)).event(any(), eq("user-1"));
    var open = deliveries.open(1);
    assertEquals(2, open.size());
    assertEquals("praxis_unavailable", open.getLast().get("error"));
    assertEquals(List.of(), deliveries.open(2));
    assertFalse(deliveries.resend(2, (long) open.getLast().get("id")));
    assertTrue(deliveries.resend(1, (long) open.getLast().get("id")));
    reset(praxis);
    deliveries.deliverDue();
    verify(praxis, times(2)).event(any(), eq("user-1"));
    deliveries.deliverDue();
    verifyNoMoreInteractions(praxis);
    assertEquals(List.of(), deliveries.open(1));
  }

  @Test void whatPraxisRefusesIsNotSentForeverAndALimitIsNoRefusal() {
    write("universal-inbox", 0, items(7));
    when(praxis.event(any(), any())).thenThrow(new PraxisException(429, "trigger_rate_limited", null, null));
    deliveries.deliverDue();
    assertEquals("PENDING", deliveries.open(1).getFirst().get("state"));
    reset(praxis);
    when(praxis.event(any(), any())).thenThrow(new PraxisException(422, "unknown_event_type", null, null));
    jdbc.update("update domain_events set next_attempt_at = clock_timestamp()");
    deliveries.deliverDue();
    assertEquals("REFUSED", deliveries.open(1).getFirst().get("state"));
    deliveries.deliverDue();
    verify(praxis, times(1)).event(any(), any());
  }

  @Test void withoutPraxisOrAKeyNothingIsWritten() {
    store.setEvents(new DomainEvents(jdbc, json, signing, false));
    write("universal-inbox", 0, items(7));
    store.setEvents(new DomainEvents(jdbc, json, new ApprovalSigningService(jdbc, json, "", "", false), true));
    write("universal-inbox", 1, items(8, 7));
    assertEquals(0, count());
  }

  @Test void blueprintReplacementOutboxEmittersWriteSignedDeduplicatedEvents() throws Exception {
    Instant at = Instant.parse("2026-12-25T18:30:00Z");
    var transaction = new TransactionTemplate(manager);
    transaction.executeWithoutResult(status -> {
      assertEquals("capture:para:cap-42", events.captureCreated(1, "para", "cap-42", "Receipt", 99L, at));
      assertEquals("capture:para:cap-42", events.captureCreated(1, "para", "cap-42", "Receipt", 99L, at));
      assertEquals("ledger.reconcile:checking:batch-2026-12", events.ledgerReconcileRequested(1, "Checking", "batch-2026-12", at));
      assertEquals("ledger.reconcile:checking:batch-2026-12", events.ledgerReconcileRequested(1, "checking", "batch-2026-12", at));
      assertEquals("ledger.reconcile:all:2026-12-25", events.ledgerReconcileRequested(1, null, null, at));
      assertEquals("review.week:2026-W52", events.reviewWeekRequested(1, null, at));
      assertEquals("review.week:2026-W52", events.reviewWeekRequested(1, "2026-W52", at));
    });

    var found = statements();
    assertEquals(List.of("capture:para:cap-42", "ledger.reconcile:checking:batch-2026-12",
        "ledger.reconcile:all:2026-12-25", "review.week:2026-W52"),
        found.stream().map(e -> e.path("event_id").asText()).toList());
    assertEquals(List.of(DomainEvents.CAPTURE_CREATED, DomainEvents.LEDGER_RECONCILE_REQUESTED,
        DomainEvents.LEDGER_RECONCILE_REQUESTED, DomainEvents.REVIEW_WEEK_REQUESTED),
        found.stream().map(e -> e.path("type").asText()).toList());
    assertEquals(json.readTree("{\"source\":\"para\",\"capture_id\":\"cap-42\",\"kind\":\"Receipt\",\"note_id\":99}"),
        found.get(0).path("data"));
    assertEquals(json.readTree("{\"scope\":\"checking\",\"window\":\"batch-2026-12\",\"owner_private\":true,\"batch_id\":\"batch-2026-12\"}"),
        found.get(1).path("data"));
    assertEquals(json.readTree("{\"scope\":\"all\",\"window\":\"2026-12-25\",\"owner_private\":true}"),
        found.get(2).path("data"));
    assertEquals(json.readTree("{\"week\":\"2026-W52\",\"respect_off_hours\":true}"),
        found.get(3).path("data"));

    for (String rawEnvelope : jdbc.queryForList("select envelope::text from domain_events order by id", String.class)) {
      JsonNode envelope = json.readTree(rawEnvelope);
      assertTrue(ApprovalSigningService.verify(pair.getPublic(),
          envelope.path("statement").asText().getBytes(StandardCharsets.UTF_8),
          Base64.getDecoder().decode(envelope.path("signature").asText())));
    }
  }

  private void write(String namespace, long version, String value) {
    store.put("personal", namespace, namespace.startsWith("workspace-") ? "data" : "records", version, "modulo.migration", 1, value);
  }

  private static String items(int... notes) {
    return "{\"version\":1,\"data\":{\"items\":[" + String.join(",", Arrays.stream(notes).mapToObj(n -> "{\"noteId\":" + n
        + ",\"kind\":\"URL\",\"capturedAt\":\"2026-12-01T10:00:00Z\",\"filed\":false}").toList()) + "]}}";
  }

  private static String batch(String id) {
    return "{\"id\":\"" + id + "\",\"accountId\":\"acct\",\"fileName\":\"secret.csv\",\"format\":\"CSV\",\"importedAt\":\"2026-12-01T10:00:00Z\",\"added\":3,\"skipped\":1}";
  }

  private int count() {
    return jdbc.queryForObject("select count(*) from domain_events", Integer.class);
  }

  private List<JsonNode> statements() {
    return jdbc.queryForList("select envelope->>'statement' from domain_events order by id", String.class).stream().map(text -> {
      try { return json.readTree(text); } catch (Exception e) { throw new IllegalStateException(e); }
    }).toList();
  }
}
