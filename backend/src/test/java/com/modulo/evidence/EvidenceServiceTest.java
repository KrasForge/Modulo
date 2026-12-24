package com.modulo.evidence;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxFeeds;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.integrations.noesis.NoesisInbox;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** With a bundle that Noesis made. {@link EvidenceUpstreamIntegrationTest} has a real server. */
@Testcontainers
class EvidenceServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static final ObjectMapper JSON = new ObjectMapper();
  static final String CLAIM = "Acme acquired Beta in 2024.";
  static JdbcTemplate jdbc;
  final McpClient client = mock(McpClient.class);
  EvidenceService evidence;
  JsonNode bundle;
  int sequence;

  @BeforeAll static void migrate() {
    var source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    jdbc = new JdbcTemplate(source);
    jdbc.update("insert into users(id, username) values (1, 'one'), (2, 'two')");
  }

  @BeforeEach void start() throws Exception {
    jdbc.execute("truncate evidence_bundles, evidence_alerts, inbox_feeds, application.notes cascade");
    bundle = JSON.readTree(getClass().getResourceAsStream("/evidence/bundle.json"));
    var noesis = mock(NoesisInbox.class);
    when(noesis.polled()).thenReturn(true);
    when(noesis.client()).thenReturn(client);
    var feeds = mock(InboxFeeds.class);
    when(feeds.reviewer()).thenReturn(Optional.of(1L));
    evidence = new EvidenceService(jdbc, JSON, new DataSourceTransactionManager(jdbc.getDataSource()), noesis, feeds);
    when(client.call(eq("export_evidence_bundle"), any())).thenAnswer(call -> bundle);
    monitorSees("SUPPORTED", EvidenceBundle.publications(bundle));
  }

  @Test void quotesAreCheckedAtTheirOffsetsInCodePoints() {
    var citations = EvidenceBundle.verify(bundle);
    assertEquals(2, citations.size());
    var one = citations.stream().filter(c -> c.sourceKey().equals("paper1")).findFirst().orElseThrow();
    assertEquals("Acme acquired Beta in 2024.", one.quote());
    assertEquals("Übernahme 🚀 ist fertig. ", one.before());
    assertEquals(25 - 1, one.startChar());
    assertTrue(one.after().startsWith(" Our reporter"));
  }

  @Test void aBundleThatWasChangedIsRefused() {
    for (String pointer : List.of("/answer/citations/0/quote", "/documents/0/text", "/answer/verdict")) {
      ObjectNode forged = bundle.deepCopy();
      ((ObjectNode) forged.at(pointer.substring(0, pointer.lastIndexOf('/')))).put(pointer.substring(pointer.lastIndexOf('/') + 1), "REFUTED");
      assertThrows(IllegalArgumentException.class, () -> EvidenceBundle.verify(forged), pointer);
      // Somebody who also makes a new digest still cannot invent a quote.
      if (pointer.equals("/answer/verdict")) continue;
      forged.remove("bundle_sha256");
      forged.put("bundle_sha256", com.modulo.integrations.praxis.PraxisEvidence.digest(forged));
      assertThrows(IllegalArgumentException.class, () -> EvidenceBundle.verify(forged), pointer);
      bundleIs(forged);
      assertEquals("EvidenceInvalid", refusal(() -> evidence.check(1, CLAIM, "")));
      bundleIs(bundle);
    }
  }

  @Test void changedEvidenceFlagsTheNotesWithTheClaim() {
    note(10, 1, "Deal", "Text\n\n```noesis-evidence\nclaim: " + CLAIM + "\n```\n");
    note(11, 1, "Other", "```noesis-evidence\nclaim: Another claim.\n```");
    note(12, 1, "Only mentions it", "`" + "``noesis-evidence` " + CLAIM);
    note(13, 2, "Not mine", "```noesis-evidence\nclaim: " + CLAIM + "\n```");
    var card = evidence.check(1, CLAIM, "");
    assertEquals("SUPPORTED", card.verdict());
    assertEquals(2, card.effectiveOrigins());
    assertNull(card.change());
    assertEquals(List.of(), evidence.affected(1));
    String kept = EvidenceBundle.publications(bundle).get(0), gone = EvidenceBundle.publications(bundle).get(1);

    alert("evidence_changed", Map.of("verdict", "ABSTAIN", "effective_origins", 1, "evidence", List.of(kept, "new")));
    var change = evidence.find(1, CLAIM, "").orElseThrow().change();
    assertEquals(List.of(gone), change.gone());
    assertEquals(1, change.added());
    assertEquals("ABSTAIN", change.verdict());
    assertEquals(List.of(10L), evidence.affected(1).stream().map(EvidenceService.Affected::noteId).toList());
    assertEquals(List.of(), evidence.affected(2));

    when(client.call(eq("diff_vintage"), any())).thenReturn(JSON.valueToTree(Map.of("change", "changed",
        "from", Map.of("revision", 1), "to", Map.of("revision", 2), "diff", List.of("-old", "+new"))));
    var vintages = evidence.compare(1, card.bundleSha256());
    assertEquals(card.recordedAt(), vintages.fromRecordedAt());
    assertEquals("2030-01-01T00:00:00.000000Z", vintages.toRecordedAt());
    assertEquals(1, vintages.documents().size());
    assertEquals(List.of("-old", "+new"), vintages.documents().get(0).diff());

    // It went back to what it was.
    alert("evidence_changed", Map.of("verdict", "SUPPORTED", "effective_origins", 2, "evidence", EvidenceBundle.publications(bundle)));
    assertNull(evidence.find(1, CLAIM, "").orElseThrow().change());
  }

  @Test void aMonitorThatCannotLookIsSaidSoUntilItCanAgain() {
    evidence.check(1, CLAIM, "");
    alert("unavailable", null);
    assertEquals("warehouse_busy", evidence.find(1, CLAIM, "").orElseThrow().change().problem());
    alert("available", null);
    assertNull(evidence.find(1, CLAIM, "").orElseThrow().change());
  }

  @Test void evidenceThatChangesDuringTheCheckIsNotStored() {
    monitorSees("REFUTED", List.of("x"));
    assertEquals("EvidenceMoved", refusal(() -> evidence.check(1, CLAIM, "")));
    assertTrue(evidence.find(1, CLAIM, "").isEmpty());
  }

  @Test void onlyTheReviewerAsksAndOnlyTheOwnerReads() {
    assertEquals("EvidenceNotAvailable", refusal(() -> evidence.check(2, CLAIM, "")));
    String sha = evidence.check(1, CLAIM, "").bundleSha256();
    assertEquals("EvidenceNotFound", refusal(() -> evidence.bundle(2, sha)));
    assertEquals("EvidenceNotFound", refusal(() -> evidence.compare(2, sha)));
    assertTrue(evidence.find(2, CLAIM, "").isEmpty());
    verify(client, times(1)).call(eq("export_evidence_bundle"), any());
  }

  @Test void claimsWithoutAnAnswerAreListedUntilThereIsOne() {
    note(20, 1, "Deal", "```noesis-evidence\nclaim: " + CLAIM + "\n```");
    note(21, 2, "Not mine", "```noesis-evidence\nclaim: " + CLAIM + "\n```");
    JsonNode supported = bundle;
    ObjectNode open = bundle.deepCopy();
    ((ObjectNode) open.path("answer")).put("verdict", "ABSTAIN");
    ((ObjectNode) open.path("answer").path("ledger")).putArray("missing").add("a second independent origin");
    open.remove("bundle_sha256");
    open.put("bundle_sha256", com.modulo.integrations.praxis.PraxisEvidence.digest(open));
    bundleIs(open);
    monitorSees("ABSTAIN", EvidenceBundle.publications(open));
    evidence.check(1, CLAIM, "");
    var found = evidence.unanswered(1);
    assertEquals(1, found.size());
    assertEquals(CLAIM, found.get(0).claim());
    assertEquals(List.of("a second independent origin"), found.get(0).missing());
    assertEquals(List.of(new EvidenceService.NoteRef(20, "Deal")), found.get(0).notes());
    assertEquals(List.of(), evidence.unanswered(2));

    bundleIs(supported);
    monitorSees("SUPPORTED", EvidenceBundle.publications(supported));
    evidence.check(1, CLAIM, "");
    assertEquals(List.of(), evidence.unanswered(1));
  }

  @Test void aSpanIsReadFromTheBundlesOfTheOwner() {
    evidence.check(1, CLAIM, "");
    var quote = EvidenceBundle.verify(bundle).stream().filter(c -> c.sourceKey().equals("paper1")).findFirst().orElseThrow();
    var span = evidence.span(1, quote.pubId(), quote.startChar(), quote.endChar());
    assertEquals(List.of(quote.quote(), quote.before(), quote.after()), List.of(span.quote(), span.before(), span.after()));
    assertEquals("Übernahme 🚀", evidence.span(1, quote.pubId(), 0, 11).quote());
    assertEquals("SpanNotFound", refusal(() -> evidence.span(2, quote.pubId(), 0, 11)));
    for (int[] wrong : new int[][] {{5, 5}, {-1, 3}, {0, 1_000_000}}) {
      assertEquals("SpanNotFound", refusal(() -> evidence.span(1, quote.pubId(), wrong[0], wrong[1])));
    }
    assertEquals("SpanNotFound", refusal(() -> evidence.span(1, "other", 0, 3)));
  }

  @Test void fencesAreReadAsTheyAreWritten() {
    assertEquals(List.of(new EvidenceFence("A b.", "firms"), new EvidenceFence("C.", "")),
        EvidenceFence.in("```noesis-evidence\r\nclaim:  A b. \r\narea: firms\r\n```\ntext\n```noesis-evidence\nclaim: C.\n```\n```noesis-evidence\n```"));
  }

  private void bundleIs(JsonNode other) {
    bundle = other;
  }

  private void monitorSees(String verdict, List<String> publications) {
    when(client.call(eq("manage_monitor"), any())).thenReturn(
        JSON.valueToTree(Map.of("id", "m1", "state", Map.of("verdict", verdict, "evidence", publications))));
  }

  private void alert(String kind, Map<String, ?> to) {
    int number = ++sequence;
    Object detail = to == null ? Map.of("code", "warehouse_busy") : Map.of("to", to, "as_of", Map.of("recorded_at", "2030-01-01T00:00:00.000000Z"));
    when(client.call(eq("list_monitor_alerts"), any())).thenReturn(JSON.valueToTree(Map.of("cursor", number,
        "alerts", List.of(Map.of("sequence", number, "watch_id", "m1", "kind", kind, "at", "2030-01-01T00:00:00Z", "detail", detail)))));
    evidence.read(1);
  }

  private static void note(long id, long owner, String title, String text) {
    jdbc.update("insert into application.notes(note_id, user_id, title, content, version) values (?, ?, ?, ?, 0)", id, owner, title, text);
  }

  private static String refusal(org.junit.jupiter.api.function.Executable what) {
    return assertThrows(ResponseStatusException.class, what).getReason();
  }
}
