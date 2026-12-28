package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.inbox.InboxCards.NewCard;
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
  /** What happens when a decision is handed to Metron. */
  private volatile Runnable deliver = () -> {};
  private final List<UUID> delivered = new CopyOnWriteArrayList<>();
  private InboxService inbox;
  private InboxDeliveries deliveries;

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
    var manager = new DataSourceTransactionManager(source);
    var self = new java.util.concurrent.atomic.AtomicReference<InboxService>();
    List<InboxConnector> connectors = List.of(new InboxConnector() {
      @Override public String source() { return "metron"; }
      @Override public Optional<NewCard> current(InboxCard card) {
        try {
          return metron.call().map(sha256 -> card("metron", card.kind(), sha256));
        } catch (Exception outage) {
          throw new IllegalStateException(outage);
        }
      }
      @Override public boolean takes(String kind, String outcome) { return !outcome.equals("WAIVED"); }
      @Override public void deliver(InboxCard card, InboxService.Receipt receipt) {
        delivered.add(receipt.id());
        deliver.run();
      }
    });
    // Spring passes a proxy here, because the two know each other.
    var lazy = org.mockito.Mockito.mock(InboxService.class, call -> call.getMethod().invoke(self.get(), call.getArguments()));
    deliveries = new InboxDeliveries(jdbc, manager, lazy, connectors);
    self.set(new InboxService(jdbc, json, manager, signing, new InboxCards(jdbc), deliveries, connectors));
    return self.get();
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
    assertTrue(statement.startsWith("[\"modulo.signoff-v1\","), statement);
    verifies(receipt);
  }

  /** Outside Modulo, with nothing but the receipt and the key somebody trusts. */
  private static void verifies(InboxService.Receipt receipt) throws Exception {
    Path envelope = Files.writeString(keys.resolve("receipt.json"), receipt.envelope().toString());
    var verifier = new ProcessBuilder("node", "../scripts/verify-approval.mjs", envelope.toString(),
        receipt.envelope().path("keyId").asText()).redirectErrorStream(true).start();
    String output = new String(verifier.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, verifier.waitFor(), output);
    assertTrue(output.contains("TRUSTED_KEY"), output);
  }

  @Test void everyKindAndEveryWayToDecideItGivesAReceiptThatVerifies() throws Exception {
    metron = Optional::empty;
    for (var kind : InboxCards.OUTCOMES.entrySet()) for (String outcome : kind.getValue()) {
      var decided = new NewCard("noesis", kind.getKey() + outcome, kind.getKey(), "Title", "", "", SEEN,
          kind.getKey().equals(JobApplicationCards.KIND) ? staged(json) : null);
      var receipt = inbox.resolve(1, "person", inbox.put(1, decided).id(), new Resolution(outcome, SEEN, "Because"));
      assertEquals(outcome, receipt.outcome());
      verifies(receipt);
    }
  }

  static com.fasterxml.jackson.databind.JsonNode staged(com.fasterxml.jackson.databind.ObjectMapper json) throws Exception {
    String digest = "a".repeat(64), artifact = "artifact://sha256:" + digest;
    var staged = json.createObjectNode().put("schema", JobApplicationCards.STAGED_SCHEMA).put("run_id", "run-1").put("ats_driver", "generic")
        .put("wizard_steps", 1).put("submit_interceptor_locked", true);
    for (String key : List.of("bundle_sha256", "apply_url_sha256", "staged_form_state_sha256")) staged.put(key, digest);
    for (String key : List.of("cv_pdf_artifact", "cover_pdf_artifact", "presubmit_screenshot_artifact", "form_fields_artifact",
        "encrypted_storage_state_artifact")) staged.put(key, artifact);
    staged.putArray("unresolved_human_questions");
    var payload = json.createObjectNode();
    payload.set("staged", staged);
    payload.set("actions", json.valueToTree(List.of("APPROVED", "REJECTED")));
    return payload;
  }

  @Test void whatModuloDecidesItselfIsRecordedOnce() throws Exception {
    var proposal = new NewCard("modulo", "p-1", "agent_proposal", "Add a note", "", "", SEEN, null);
    verifies(inbox.record(1, "person", proposal, "APPROVED", "Fine").orElseThrow());
    assertEquals("CardAlreadyResolved", assertThrows(InboxException.class, () -> inbox.record(1, "person", proposal, "REJECTED", "No")).getReason());
    var unsigned = service(new ApprovalSigningService(jdbc, json, "", "", false));
    assertTrue(unsigned.record(1, "person", proposal, "APPROVED", "Fine").isEmpty());
  }

  @Test void theNumberCountsEverythingThatWaitsForThisPerson() {
    long before = inbox.waiting(1);
    put("noesis", "claim_conflict", SEEN);
    state("agent-proposals", "p", "{\"status\":\"pending\"}");
    state("agent-proposals", "done", "{\"status\":\"applied\"}");
    state("layout-reviews", "l", "{\"status\":\"pending\",\"card\":{\"schema\":\"chora.review-card-v1\"}}");
    state("other", "x", "{\"status\":\"pending\"}");
    assertEquals(before + 3, inbox.waiting(1));
    assertEquals(0, inbox.waiting(2));
    jdbc.update("delete from plugin_state");
  }

  private void state(String namespace, String key, String value) {
    jdbc.update("insert into plugin_state (owner_id, workspace_id, namespace, state_key, schema_id, schema_version, version, value, payload_bytes) "
        + "values (1, 'personal', ?, ?, 's', 1, 1, ?::jsonb, 1)", namespace, key, value);
  }

  @Test void aCardThatChangedSinceItWasShownIsArtifactDrift() {
    var card = put("noesis", "claim_conflict", SEEN);
    put("noesis", "claim_conflict", CHANGED);
    refused(HttpStatus.CONFLICT, "ArtifactDrift", card.id(), SEEN);
  }

  @Test void anArtifactThatChangedOnlyUpstreamIsArtifactDriftAndTheCardShowsIt() {
    var card = put("metron", "large_backfill", SEEN);
    metron = () -> Optional.of(CHANGED);
    refused(HttpStatus.CONFLICT, "ArtifactDrift", card.id(), SEEN);
    assertEquals(CHANGED, inbox.get(1, card.id()).artifactSha256());
    assertEquals(2, inbox.get(1, card.id()).revision());
  }

  @Test void anArtifactThatIsGoneUpstreamWithdrawsTheCard() {
    var card = put("metron", "large_backfill", SEEN);
    metron = Optional::empty;
    assertEquals("ArtifactDrift", assertThrows(InboxException.class,
        () -> inbox.resolve(1, "a", card.id(), new Resolution("APPROVED", SEEN, "x"))).getReason());
    assertEquals("WITHDRAWN", inbox.get(1, card.id()).state());
    assertEquals(0, jdbc.queryForObject("select count(*) from inbox_receipts", Integer.class));
  }

  @Test void aDecisionIsDeliveredOnceAndAWaivedCardNotAtAll() {
    var card = put("metron", "large_backfill", SEEN);
    var wanted = new Resolution("APPROVED", SEEN, "Fine");
    var receipt = inbox.resolve(1, "a", card.id(), wanted);
    assertEquals("DELIVERED", receipt.delivery().state());
    inbox.resolve(1, "a", card.id(), wanted);
    deliveries.deliverDue();
    assertEquals(List.of(receipt.id()), delivered);
    put("metron", "large_backfill", CHANGED);
    metron = () -> Optional.of(CHANGED);
    assertNull(inbox.resolve(1, "a", card.id(), new Resolution("WAIVED", CHANGED, "Not mine")).delivery());
    assertEquals(1, delivered.size());
  }

  @Test void aDecisionSurvivesAnOutageAndIsDeliveredLater() {
    var card = put("metron", "large_backfill", SEEN);
    deliver = () -> { throw new IllegalStateException("connection reset"); };
    var receipt = inbox.resolve(1, "a", card.id(), new Resolution("APPROVED", SEEN, "Fine"));
    assertEquals("PENDING", receipt.delivery().state());
    assertEquals("connection reset", receipt.delivery().error());
    deliver = () -> {};
    deliveries.deliverDue();
    assertEquals(1, delivered.size(), "not before its time");
    jdbc.update("update inbox_deliveries set next_attempt_at = clock_timestamp()");
    deliveries.deliverDue();
    assertEquals(List.of(receipt.id(), receipt.id()), delivered);
    assertEquals("DELIVERED", inbox.receipts(1, card.id()).getFirst().delivery().state());
  }

  /** A crash between the commit and the delivery leaves a row that the next start finds. */
  @Test void aDecisionThatWasUnderWayDuringACrashIsDeliveredAfterwards() {
    var card = put("metron", "large_backfill", SEEN);
    deliver = () -> { throw new Error("killed"); };
    assertThrows(Error.class, () -> inbox.resolve(1, "a", card.id(), new Resolution("APPROVED", SEEN, "Fine")));
    assertEquals("PENDING", inbox.receipts(1, card.id()).getFirst().delivery().state());
    deliver = () -> {};
    jdbc.update("update inbox_deliveries set next_attempt_at = clock_timestamp()"); // the lease has run out
    deliveries.deliverDue();
    assertEquals("DELIVERED", inbox.receipts(1, card.id()).getFirst().delivery().state());
  }

  @Test void aRefusedDecisionOpensTheCardAgain() {
    var card = put("metron", "large_backfill", SEEN);
    deliver = () -> { throw new InboxConnector.Refused("needs the scope metron:approve"); };
    var receipt = inbox.resolve(1, "a", card.id(), new Resolution("APPROVED", SEEN, "Fine"));
    assertEquals(new InboxService.Delivery("REFUSED", "needs the scope metron:approve"), receipt.delivery());
    assertEquals("OPEN", inbox.get(1, card.id()).state());
    deliver = () -> {};
    assertEquals("DELIVERED", inbox.resolve(1, "a", card.id(), new Resolution("APPROVED", SEEN, "Fine")).delivery().state());
    assertEquals(2, inbox.receipts(1, card.id()).size());
  }

  @Test void findingsOfAuditCoreComeFromItsFileAndLeaveAsSignedReceipts() throws Exception {
    var audits = new AuditCoreCards(new InboxCards(jdbc), jdbc);
    String one = "{'schema':'audit-core.inbox-card/v1','kind':'security_finding_triage','id':'c1','engagement':'vault','findingId':'F-1',"
        + "'title':'Reentrancy','summary':'Funds','severity':'high','openPoints':['no validated proof exists'],"
        + "'actions':['APPROVED','REJECTED','WAIVED'],'artifact':{'path':'p7/t.json','sha256':'sha256:" + SEEN + "'}}";
    String file = "{'schema':'audit-core.inbox-card/v1','engagement':'vault','cards':[%s]}";
    assertEquals(2, audits.take(1, json.readTree(file.formatted(one + "," + one.replace("c1", "c2")).replace('\'', '"'))));
    var cards = inbox.list(1, "OPEN", null, 10);
    assertEquals(2, cards.size());
    var first = cards.stream().filter(card -> card.externalId().equals("c1")).findFirst().orElseThrow();
    assertEquals("InvalidOutcome", assertThrows(InboxException.class,
        () -> inbox.resolve(1, "a", first.id(), new Resolution("MERGED", SEEN, "x"))).getReason(), "audit-core did not offer it");
    inbox.resolve(1, "a", first.id(), new Resolution("APPROVED", SEEN, "Confirmed"));
    assertEquals(0, audits.take(1, json.readTree(file.formatted("").replace("'cards'", "'skippedReason':'x','cards'").replace('\'', '"'))));
    assertEquals(1, inbox.list(1, "OPEN", null, 10).size(), "an audit without ratings says nothing about its cards");
    audits.take(1, json.readTree(file.formatted("").replace('\'', '"')));
    assertEquals(0, inbox.list(1, "OPEN", null, 10).size());
    var receipts = inbox.receiptsOf(1, "audit-core", null, 10);
    assertEquals("c1", receipts.getFirst().get("externalId"));
    assertEquals(List.of(), inbox.receiptsOf(1, "audit-core", (UUID) receipts.getFirst().get("id"), 10));
    assertEquals(List.of(), inbox.receiptsOf(2, "audit-core", null, 10));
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
    return inbox.put(1, card(from, kind, sha256));
  }

  private static NewCard card(String from, String kind, String sha256) {
    return new NewCard(from, "x-1", kind, "A card", "What it is about", "ref", sha256, null);
  }

  private void refused(HttpStatus status, String code, UUID card, String sha256) {
    var refusal = assertThrows(InboxException.class, () -> inbox.resolve(1, "a", card, new Resolution("APPROVED", sha256, "Looks right")));
    assertEquals(code, refusal.getReason());
    assertEquals(status, refusal.getStatusCode());
    assertEquals(0, jdbc.queryForObject("select count(*) from inbox_receipts", Integer.class));
    assertEquals("OPEN", inbox.get(1, card).state());
  }
}
