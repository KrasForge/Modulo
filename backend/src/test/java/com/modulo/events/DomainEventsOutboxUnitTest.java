package com.modulo.events;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalSigningService;
import java.time.Instant;
import java.util.Map;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.support.TransactionSynchronizationManager;

/** Fast unit tests for #88: Praxis [[triggers]] outbox emitters and deterministic event_id keys. */
class DomainEventsOutboxUnitTest {
  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = mock(JdbcTemplate.class);
  private final ApprovalSigningService signing = mock(ApprovalSigningService.class);
  private DomainEvents events;

  @BeforeEach
  void setUp() {
    when(signing.configured()).thenReturn(true);
    when(signing.signText(anyString())).thenAnswer(invocation -> Map.of(
        "formatVersion", 1,
        "algorithm", "Ed25519",
        "keyId", "test-key",
        "statement", invocation.getArgument(0, String.class),
        "signature", "sig"));
    events = new DomainEvents(jdbc, json, signing, true);
  }

  @AfterEach
  void tearDown() {
    TransactionSynchronizationManager.setActualTransactionActive(false);
  }

  @Test
  void deterministicEventIdsMatchPraxisTriggerIdempotencyContract() {
    Instant sunday = Instant.parse("2026-12-27T19:00:00Z");
    assertEquals("capture:para:item-7", DomainEvents.captureEventId("para", "item-7"));
    assertEquals("ledger.reconcile:checking:batch-01", DomainEvents.ledgerReconcileEventId("Checking", "batch-01"));
    assertEquals("ledger.reconcile:all:2026-12-27", DomainEvents.ledgerReconcileEventId("", "2026-12-27"));
    assertEquals("2026-W52", DomainEvents.isoWeekOf(sunday));
    assertEquals("review.week:2026-W52", DomainEvents.reviewWeekEventId(DomainEvents.isoWeekOf(sunday)));
  }

  @Test
  void rejectsMalformedSegmentsAndInvalidIsoWeeks() {
    assertThrows(IllegalArgumentException.class, () -> DomainEvents.captureEventId("para", "../evil"));
    assertThrows(IllegalArgumentException.class, () -> DomainEvents.ledgerReconcileEventId("bad scope", "batch-1"));
    assertThrows(IllegalArgumentException.class, () -> DomainEvents.reviewWeekEventId("2026-W99"));
    assertThrows(IllegalArgumentException.class, () -> DomainEvents.reviewWeekEventId("not-a-week"));
  }

  @Test
  void emittersRequireAnActiveTransaction() {
    Instant at = Instant.parse("2026-12-25T10:00:00Z");
    assertThrows(IllegalStateException.class, () -> events.captureCreated(7L, "para", "c-1", "Note", null, at));
    assertThrows(IllegalStateException.class, () -> events.ledgerReconcileRequested(7L, "all", "b-1", at));
    assertThrows(IllegalStateException.class, () -> events.reviewWeekRequested(7L, "2026-W52", at));
    verifyNoInteractions(jdbc);
  }

  @Test
  void emitsCanonicalSignedEnvelopesWithDeterministicEventIdsInsideTransaction() throws Exception {
    TransactionSynchronizationManager.setActualTransactionActive(true);
    Instant at = Instant.parse("2026-12-25T10:00:00Z");

    String capId = events.captureCreated(42L, "note", "15", "URL", 15L, at);
    String ledgerId = events.ledgerReconcileRequested(42L, "Main", "imp-9", at);
    String reviewId = events.reviewWeekRequested(42L, null, at);

    assertEquals("capture:note:15", capId);
    assertEquals("ledger.reconcile:main:imp-9", ledgerId);
    assertEquals("review.week:2026-W52", reviewId);

    ArgumentCaptor<String> eventIds = ArgumentCaptor.forClass(String.class);
    ArgumentCaptor<String> types = ArgumentCaptor.forClass(String.class);
    ArgumentCaptor<String> envelopes = ArgumentCaptor.forClass(String.class);
    verify(jdbc, times(3)).update(contains("on conflict (owner_id, event_id) do nothing"),
        eq(42L), eventIds.capture(), types.capture(), envelopes.capture());

    assertEquals(java.util.List.of("capture:note:15", "ledger.reconcile:main:imp-9", "review.week:2026-W52"),
        eventIds.getAllValues());
    assertEquals(java.util.List.of(
        DomainEvents.CAPTURE_CREATED,
        DomainEvents.LEDGER_RECONCILE_REQUESTED,
        DomainEvents.REVIEW_WEEK_REQUESTED), types.getAllValues());

    JsonNode capStmt = json.readTree(json.readTree(envelopes.getAllValues().get(0)).path("statement").asText());
    assertEquals("praxis.event.v1", capStmt.path("format").asText());
    assertEquals("capture:note:15", capStmt.path("event_id").asText());
    assertEquals("user-42", capStmt.path("owner").asText());
    assertEquals(15L, capStmt.path("data").path("note_id").asLong());

    JsonNode ledgerStmt = json.readTree(json.readTree(envelopes.getAllValues().get(1)).path("statement").asText());
    assertEquals("ledger.reconcile:main:imp-9", ledgerStmt.path("event_id").asText());
    assertTrue(ledgerStmt.path("data").path("owner_private").asBoolean());
    assertEquals("imp-9", ledgerStmt.path("data").path("batch_id").asText());

    JsonNode reviewStmt = json.readTree(json.readTree(envelopes.getAllValues().get(2)).path("statement").asText());
    assertEquals("review.week:2026-W52", reviewStmt.path("event_id").asText());
    assertEquals("2026-W52", reviewStmt.path("data").path("week").asText());
    assertTrue(reviewStmt.path("data").path("respect_off_hours").asBoolean());
  }
}
