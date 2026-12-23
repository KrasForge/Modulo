package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.blueprint.approval.ApprovalSigningService;
import com.modulo.inbox.InboxService.NewCard;
import com.modulo.inbox.InboxService.Resolution;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.*;
import java.util.*;
import java.util.concurrent.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.dao.DataAccessException;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** MODULO-INV-02: a receipt is signed for exactly the artifact the reviewer saw, or there is none. */
@Testcontainers
class InboxServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final String SEEN = "a".repeat(64), CHANGED = "b".repeat(64);
  private static DriverManagerDataSource source;
  @TempDir static Path keys;
  private static KeyPair pair;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  /** What Metron holds: a digest, nothing, or an outage. Noesis cards have no upstream check. */
  private volatile Callable<Optional<String>> metron = () -> Optional.of(SEEN);
  private InboxService inbox;

  @BeforeAll static void migrate() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
    pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), pair.getPublic().getEncoded());
  }

  @BeforeEach void clean() {
    jdbc.update("delete from inbox_cards");
    inbox = service(new ApprovalSigningService(jdbc, json, keys.resolve("private.der").toString(), keys.resolve("public.der").toString(), true));
  }

  private InboxService service(ApprovalSigningService signing) {
    return new InboxService(jdbc, json, new DataSourceTransactionManager(source), signing, List.of(new ArtifactSource() {
      @Override public String source() { return "metron"; }
      @Override public Optional<String> currentSha256(InboxCard card) {
        try {
          return metron.call();
        } catch (Exception outage) {
          throw new IllegalStateException(outage);
        }
      }
    }));
  }

  @Test void aReceiptPinsActorTimeRationaleAndDigest() throws Exception {
    var card = put("metron", "large_backfill", SEEN);
    var receipt = inbox.resolve(1, "https://id.example.test|abc", card.id(), new Resolution("APPROVED", SEEN, "Checked the plan"));
    assertEquals("upstream", receipt.artifactChecked());
    String statement = receipt.envelope().path("statement").asText();
    for (String part : List.of("https://id.example.test|abc", "Checked the plan", SEEN, "APPROVED", card.id().toString())) {
      assertTrue(statement.contains(part), statement);
    }
    assertTrue(ApprovalSigningService.verify(pair.getPublic(), statement.getBytes(StandardCharsets.UTF_8),
        Base64.getDecoder().decode(receipt.envelope().path("signature").asText())));
    assertEquals("RESOLVED", inbox.get(1, card.id()).state());
    assertThrows(DataAccessException.class, () -> jdbc.update("update inbox_receipts set outcome = 'REJECTED'"));
    // The verifier that people already use for approvals reads it.
    Path envelope = Files.writeString(keys.resolve("receipt.json"), receipt.envelope().toString());
    var verifier = new ProcessBuilder("node", "../scripts/verify-approval.mjs", envelope.toString(),
        receipt.envelope().path("keyId").asText()).redirectErrorStream(true).start();
    String output = new String(verifier.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, verifier.waitFor(), output);
    assertTrue(output.contains("TRUSTED_KEY"), output);
  }

  @Test void aCardThatChangedSinceItWasShownIsArtifactDrift() {
    var card = put("noesis", "claim_conflict", SEEN);
    put("noesis", "claim_conflict", CHANGED);
    refused(HttpStatus.CONFLICT, "ArtifactDrift", card.id(), SEEN);
  }

  @Test void anArtifactThatChangedOnlyUpstreamIsArtifactDrift() {
    var card = put("metron", "large_backfill", SEEN);
    metron = () -> Optional.of(CHANGED);
    refused(HttpStatus.CONFLICT, "ArtifactDrift", card.id(), SEEN);
    metron = Optional::empty;
    refused(HttpStatus.CONFLICT, "ArtifactDrift", card.id(), SEEN);
  }

  /** Quoting the new digest does not help either: the reviewer's card still shows the old artifact. */
  @Test void aDigestTheCardDoesNotShowIsArtifactDrift() {
    metron = () -> Optional.of(CHANGED);
    refused(HttpStatus.CONFLICT, "ArtifactDrift", put("metron", "large_backfill", SEEN).id(), CHANGED);
  }

  @Test void anUpstreamThatCannotBeAskedStopsTheResolution() {
    var card = put("metron", "large_backfill", SEEN);
    metron = () -> { throw new java.io.IOException("connection refused"); };
    refused(HttpStatus.SERVICE_UNAVAILABLE, "ArtifactUnverifiable", card.id(), SEEN);
  }

  /** The upstream check runs before the row is locked, so a card can change in between. */
  @Test void aChangeDuringTheUpstreamCheckIsArtifactDrift() {
    var card = put("metron", "large_backfill", SEEN);
    metron = () -> {
      put("metron", "large_backfill", CHANGED);
      put("metron", "large_backfill", SEEN); // back again, but this is revision 3
      return Optional.of(SEEN);
    };
    refused(HttpStatus.CONFLICT, "ArtifactDrift", card.id(), SEEN);
  }

  @Test void withoutASigningKeyNothingIsResolved() {
    var card = put("noesis", "entity_match", SEEN);
    inbox = service(new ApprovalSigningService(jdbc, json, "", "", false));
    refused(HttpStatus.SERVICE_UNAVAILABLE, "SigningNotConfigured", card.id(), SEEN);
  }

  @Test void repeatingAResolutionReturnsItsReceiptAndAnotherOneIsRefused() throws Exception {
    var card = put("noesis", "entity_match", SEEN);
    var wanted = new Resolution("MERGED", SEEN, "Same person");
    try (var pool = Executors.newFixedThreadPool(8)) {
      var receipts = new HashSet<UUID>();
      Callable<UUID> resolve = () -> inbox.resolve(1, "a", card.id(), wanted).id();
      for (var result : pool.invokeAll(Collections.nCopies(8, resolve))) receipts.add(result.get());
      assertEquals(1, receipts.size());
    }
    var other = assertThrows(InboxException.class, () -> inbox.resolve(1, "a", card.id(), new Resolution("REJECTED", SEEN, "No")));
    assertEquals("CardAlreadyResolved", other.getReason());
  }

  @Test void aNewArtifactOpensAResolvedCardAgain() {
    var card = put("noesis", "entity_match", SEEN);
    inbox.resolve(1, "a", card.id(), new Resolution("MERGED", SEEN, "Same person"));
    assertEquals("RESOLVED", put("noesis", "entity_match", SEEN).state(), "a repeated delivery changes nothing");
    var again = put("noesis", "entity_match", CHANGED);
    assertEquals(card.id(), again.id());
    assertEquals("OPEN", again.state());
    inbox.resolve(1, "a", card.id(), new Resolution("REJECTED", CHANGED, "Not any more"));
    assertEquals(List.of("REJECTED", "MERGED"), inbox.receipts(1, card.id()).stream().map(InboxService.Receipt::outcome).toList());
  }

  @Test void anotherOwnerFindsNothing() {
    var card = put("noesis", "entity_match", SEEN);
    assertEquals(List.of(), inbox.list(2, "OPEN", null, 50));
    for (var attempt : List.<org.junit.jupiter.api.function.Executable>of(() -> inbox.get(2, card.id()), () -> inbox.receipts(2, card.id()),
        () -> inbox.resolve(2, "b", card.id(), new Resolution("MERGED", SEEN, "x")))) {
      assertEquals(HttpStatus.NOT_FOUND, assertThrows(InboxException.class, attempt).getStatusCode());
    }
  }

  @Test void pagesAreCompleteAndCardsAreValidated() {
    for (int i = 0; i < 5; i++) inbox.put(1, new NewCard("noesis", "n-" + i, "entity_match", "Card " + i, "", "", SEEN, null));
    var seen = new ArrayList<String>();
    UUID last = null;
    for (var page = inbox.list(1, "OPEN", null, 2); !page.isEmpty(); page = inbox.list(1, "OPEN", last, 2)) {
      page.forEach(card -> seen.add(card.externalId()));
      last = page.getLast().id();
    }
    assertEquals(List.of("n-4", "n-3", "n-2", "n-1", "n-0"), seen);
    assertThrows(InboxException.class, () -> put("noesis", "unknown_kind", SEEN));
    assertThrows(InboxException.class, () -> put("unknown", "entity_match", SEEN));
    assertThrows(InboxException.class, () -> put("noesis", "entity_match", "ABC"));
    var backfill = put("metron", "large_backfill", SEEN);
    assertEquals("InvalidOutcome", assertThrows(InboxException.class,
        () -> inbox.resolve(1, "a", backfill.id(), new Resolution("MERGED", SEEN, "x"))).getReason());
  }

  private InboxCard put(String from, String kind, String sha256) {
    return inbox.put(1, new NewCard(from, "x-1", kind, "A card", "What it is about", "ref", sha256, null));
  }

  private void refused(HttpStatus status, String code, UUID card, String sha256) {
    var refusal = assertThrows(InboxException.class, () -> inbox.resolve(1, "a", card, new Resolution("APPROVED", sha256, "Looks right")));
    assertEquals(code, refusal.getReason());
    assertEquals(status, refusal.getStatusCode());
    assertEquals(0, jdbc.queryForObject("select count(*) from inbox_receipts", Integer.class));
    assertEquals("OPEN", inbox.get(1, card).state());
  }
}
