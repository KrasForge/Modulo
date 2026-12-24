package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.agents.AgentProposalService;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.note.NoteController;
import com.modulo.note.NoteService;
import com.modulo.state.PluginStateStore;
import java.nio.file.*;
import java.security.KeyPairGenerator;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** Proposals of agents and layout reviews are decided like other gates: about one digest, with a reason, signed. */
@Testcontainers
class LocalReviewsTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  @TempDir static Path keys;
  private static DriverManagerDataSource source;
  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private PluginStateStore store;
  private AgentProposalService proposals;

  @BeforeAll static void migrate() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one')");
    var pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), pair.getPublic().getEncoded());
  }

  private LocalReviews reviews(boolean signed) {
    var manager = new DataSourceTransactionManager(source);
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUserId()).thenReturn(1L);
    store = new PluginStateStore(jdbc, manager, users, json, PluginStateStore.Limits.defaults());
    proposals = new AgentProposalService(store, mock(NoteService.class), mock(NoteController.class), json);
    var signing = signed ? new ApprovalSigningService(jdbc, json, keys.resolve("private.der").toString(), keys.resolve("public.der").toString(), true)
        : new ApprovalSigningService(jdbc, json, "", "", false);
    var inbox = new InboxService(jdbc, json, manager, signing, new InboxCards(jdbc), mock(InboxDeliveries.class), List.of());
    return new LocalReviews(proposals, store, inbox, json, manager);
  }

  @BeforeEach void clean() {
    jdbc.update("delete from inbox_cards");
    jdbc.update("delete from plugin_state");
  }

  private void list(int version, String records) {
    store.put("personal", "reading-list", "records", version, "modulo.migration", 1, "{\"records\":[" + records + "]}");
  }

  private String propose() throws Exception {
    return proposals.propose(json.readTree("{\"kind\":\"record_append\",\"target\":{\"namespace\":\"reading-list\",\"key\":\"records\"},"
        + "\"payload\":{\"arrayPath\":\"/records\",\"entry\":{\"title\":\"B\"}},\"summary\":\"Add B\",\"agent\":\"claude\"}")).path("id").asText();
  }

  private JsonNode records() {
    return store.get("personal", "reading-list", "records").value().path("records");
  }

  @Test void aProposalIsAppliedWithAReceiptForExactlyThisChange() throws Exception {
    var reviews = reviews(true);
    list(0, "");
    String id = propose();
    var open = reviews.open().getFirst();
    assertEquals("ArtifactDrift", assertThrows(InboxException.class, () -> reviews.resolve(1, "me", "agent_proposal", id,
        new Resolution("APPROVED", "a".repeat(64), "Yes"))).getReason());
    assertEquals("RationaleRequired", assertThrows(InboxException.class, () -> reviews.resolve(1, "me", "agent_proposal", id,
        new Resolution("APPROVED", open.artifactSha256(), " "))).getReason());
    assertEquals("InvalidOutcome", assertThrows(InboxException.class, () -> reviews.resolve(1, "me", "agent_proposal", id,
        new Resolution("WAIVED", open.artifactSha256(), "Yes"))).getReason());
    assertEquals(0, records().size());
    assertEquals(1, reviews.open().size());

    var decided = reviews.resolve(1, "me", "agent_proposal", id, new Resolution("APPROVED", open.artifactSha256(), "Yes"));
    assertEquals("applied", decided.value().path("status").asText());
    assertEquals(1, records().size());
    var statement = json.readTree(decided.receipt().envelope().path("statement").asText());
    assertEquals("modulo.signoff-v1", statement.get(0).asText());
    assertEquals(open.artifactSha256(), statement.get(8).asText());
    assertTrue(reviews.open().isEmpty());
    assertEquals("CardAlreadyResolved", assertThrows(InboxException.class, () -> reviews.resolve(1, "me", "agent_proposal", id,
        new Resolution("APPROVED", open.artifactSha256(), "Yes"))).getReason());
    assertEquals(1, records().size());
  }

  @Test void aTargetThatChangedIsNotOverwrittenAndTheDecisionStaysOnRecord() throws Exception {
    var reviews = reviews(true);
    list(0, "");
    String id = propose();
    list(1, "{\"title\":\"by hand\"}");
    var decided = reviews.resolve(1, "me", "agent_proposal", id, new Resolution("APPROVED", reviews.open().getFirst().artifactSha256(), "Yes"));
    assertEquals("conflict", decided.value().path("status").asText());
    assertNotNull(decided.receipt());
    assertEquals("by hand", records().get(0).path("title").asText());
  }

  @Test void aLayoutReviewKeepsItsDecisionWithoutThePictures() throws Exception {
    var reviews = reviews(true);
    String card = "\"card\":{\"schema\":\"chora.review-card-v1\"},\"title\":\"Kitchen\",\"status\":\"pending\"";
    store.put("personal", "layout-reviews", "r-1", 0, "modulo.migration", 1, "{" + card + ",\"pictures\":{\"a\":\"b\"}}");
    store.put("personal", "layout-reviews", "odd", 0, "modulo.migration", 1, "{\"status\":\"pending\"}");
    var open = reviews.open();
    assertEquals(List.of("r-1"), open.stream().map(LocalReviews.Review::id).toList());
    var decided = reviews.resolve(1, "me", "layout_review", "r-1", new Resolution("REJECTED", open.getFirst().artifactSha256(), "Too narrow"));
    assertNotNull(decided.receipt());
    var stored = store.get("personal", "layout-reviews", "r-1").value();
    assertEquals("rejected", stored.path("status").asText());
    assertEquals("Too narrow", stored.path("reason").asText());
    assertFalse(stored.has("pictures"));
    assertEquals("CardAlreadyResolved", assertThrows(InboxException.class, () -> reviews.resolve(1, "me", "layout_review", "r-1",
        new Resolution("APPROVED", open.getFirst().artifactSha256(), "Yes"))).getReason());
  }

  @Test void aFailedSimulationIsDecidedLikeALayoutWithoutItsPictures() throws Exception {
    var reviews = reviews(true);
    store.put("personal", "simulation-cards", "s-1", 0, "modulo.migration", 1, "{\"card\":{\"schema\":\"chora.sim-card-v1\",\"run\":{\"parameters\":{\"rate\":0.25}}},"
        + "\"title\":\"Bathtub\",\"status\":\"pending\",\"picture\":\"p\",\"frame\":\"f\"}");
    var open = reviews.open().getFirst();
    assertEquals("simulation_card", open.kind());
    assertEquals("ArtifactDrift", assertThrows(InboxException.class, () -> reviews.resolve(1, "me", "simulation_card", "s-1",
        new Resolution("APPROVED", "0".repeat(64), "Yes"))).getReason());
    assertNotNull(reviews.resolve(1, "me", "simulation_card", "s-1", new Resolution("APPROVED", open.artifactSha256(), "Known and rare")).receipt());
    var stored = store.get("personal", "simulation-cards", "s-1").value();
    assertEquals("accepted", stored.path("status").asText());
    assertFalse(stored.has("picture") || stored.has("frame"));
    assertTrue(reviews.open().isEmpty());
  }

  /** Several migrations replace these lists; none may lose what another one added. */
  @Test void theDatabaseTakesEveryKindAndSource() {
    String kinds = jdbc.queryForObject("select pg_get_constraintdef(oid) from pg_constraint where conname = 'inbox_cards_kind_check'", String.class);
    for (String kind : InboxCards.OUTCOMES.keySet()) assertTrue(kinds.contains("'" + kind + "'"), kind);
    String sources = jdbc.queryForObject("select pg_get_constraintdef(oid) from pg_constraint where conname = 'inbox_cards_source_check'", String.class);
    for (String source : List.of("noesis", "metron", "praxis", "morphe", "audit-core", "modulo", "chora", "alertmanager")) assertTrue(sources.contains("'" + source + "'"), source);
  }

  @Test void withoutASigningKeyAProposalCanStillBeDecidedAndSaysThatThereIsNoReceipt() throws Exception {
    var reviews = reviews(false);
    list(0, "");
    String id = propose();
    var decided = reviews.resolve(1, "me", "agent_proposal", id, new Resolution("REJECTED", reviews.open().getFirst().artifactSha256(), "No"));
    assertNull(decided.receipt());
    assertEquals("rejected", decided.value().path("status").asText());
  }
}
