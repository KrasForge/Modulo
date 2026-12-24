package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.blueprint.approval.ApprovalSigningService;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.integrations.metron.MetronInbox;
import com.modulo.integrations.noesis.NoesisInbox;
import com.modulo.user.UserRepository;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.security.KeyPairGenerator;
import java.util.*;
import java.util.concurrent.atomic.AtomicReference;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** The inbox against the real servers of Noesis and Metron. Run by {@code scripts/inbox-upstreams-it.sh}. */
@Testcontainers
@TestMethodOrder(MethodOrderer.OrderAnnotation.class)
@EnabledIfEnvironmentVariable(named = "INBOX_IT_NOESIS_URL", matches = ".+")
class InboxUpstreamIntegrationTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  @TempDir static Path keys;
  static InboxService inbox;
  static InboxFeeds feeds;
  static InboxConnector noesis, metron;

  @BeforeAll static void connect() throws Exception {
    var source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    var jdbc = new JdbcTemplate(source);
    jdbc.update("insert into users(id, username) values (1, 'one')");
    var pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), pair.getPublic().getEncoded());
    var json = new ObjectMapper();
    var signing = new ApprovalSigningService(jdbc, json, keys.resolve("private.der").toString(), keys.resolve("public.der").toString(), true);
    String token = System.getenv("INBOX_IT_TOKEN_FILE");
    noesis = new NoesisInbox(json, System.getenv("INBOX_IT_NOESIS_URL"), token, "", "", "");
    metron = new MetronInbox(json, System.getenv("INBOX_IT_METRON_URL"), token, "", "", "");
    var connectors = List.of(noesis, metron);
    var manager = new DataSourceTransactionManager(source);
    var cards = new InboxCards(jdbc);
    var self = new AtomicReference<InboxService>();
    var lazy = mock(InboxService.class, call -> call.getMethod().invoke(self.get(), call.getArguments()));
    inbox = new InboxService(jdbc, json, manager, signing, cards, new InboxDeliveries(jdbc, manager, lazy, connectors), connectors);
    self.set(inbox);
    feeds = new InboxFeeds(jdbc, manager, cards, connectors, mock(UserRepository.class), "");
  }

  @Test @Order(1) void noesisItemsBecomeCardsAndDecisionsGoBack() throws Exception {
    feeds.read(1, noesis);
    var cards = open("noesis");
    assertEquals(13, cards.size());
    var one = card(cards, "Same record? L1 and R1");
    assertEquals("Area demo", one.summary());
    var receipt = decide(one, "MERGED");
    assertEquals(new InboxService.Delivery("DELIVERED", null), receipt.delivery());
    decide(card(cards, "Acme owns Beta."), "WAIVED");
    var shown = run("INBOX_IT_NOESIS", "show");
    assertTrue(shown.contains("m:1|accepted|modulo|Looked at it [Modulo receipt " + receipt.id() + "]"), shown.toString());
    assertTrue(shown.stream().anyMatch(line -> line.startsWith("Acme owns Beta.|deferred|modulo|")), shown.toString());
    feeds.read(1, noesis); // hears of its own decisions
    assertEquals(11, open("noesis").size());
  }

  @Test @Order(2) void whatChangedInNoesisIsNotDecided() throws Exception {
    var cards = open("noesis");
    run("INBOX_IT_NOESIS", "change");
    drift(card(cards, "Same record? L2 and R2"));
    assertEquals(0.99, inbox.get(1, card(cards, "Same record? L2 and R2").id()).payload().at("/item/payload/score").asDouble());
    assertEquals("DELIVERED", decide(card(open("noesis"), "Same record? L2 and R2"), "REJECTED").delivery().state());
    run("INBOX_IT_NOESIS", "decide", "3");
    drift(card(cards, "Same record? L3 and R3"));
    run("INBOX_IT_NOESIS", "drop");
    feeds.read(1, noesis);
    var left = open("noesis").stream().map(InboxCard::title).toList();
    assertFalse(left.contains("Same record? L12 and R12"));
  }

  @Test @Order(3) void heldBackfillsAreApprovedOrRejected() throws Exception {
    feeds.read(1, metron);
    var cards = open("metron").stream().filter(card -> card.kind().equals("large_backfill")).toList();
    assertEquals(3, cards.size());
    assertTrue(cards.getFirst().summary().contains("asked for by agent"), cards.getFirst().summary());
    var approved = decide(cards.get(0), "APPROVED");
    decide(cards.get(1), "REJECTED");
    run("INBOX_IT_METRON", "decide", cards.get(2).externalId());
    drift(cards.get(2));
    var shown = run("INBOX_IT_METRON", "show");
    assertTrue(shown.contains(cards.get(0).externalId() + "|QUEUED|modulo|Looked at it [Modulo receipt " + approved.id() + "]"), shown.toString());
    assertTrue(shown.stream().anyMatch(line -> line.startsWith(cards.get(1).externalId() + "|FAILED|modulo|")), shown.toString());
    // The answer was lost and the decision goes out again: Metron refuses, but it is this one that counts.
    metron.deliver(inbox.get(1, cards.get(0).id()), approved);
  }

  @Test @Order(4) void aCircuitIsClosedAndANewTripIsANewQuestion() throws Exception {
    var circuit = card(open("metron"), "Circuit of bronze is open");
    assertEquals("the source has no column amount", circuit.summary());
    assertEquals("DELIVERED", decide(circuit, "APPROVED").delivery().state());
    assertTrue(run("INBOX_IT_METRON", "show").contains("circuit"));
    feeds.read(1, metron);
    assertEquals(List.of(), open("metron"));
    run("INBOX_IT_METRON", "trip");
    feeds.read(1, metron);
    var again = card(open("metron"), "Circuit of bronze is open");
    assertEquals(circuit.id(), again.id());
    assertEquals(2, again.revision());
  }

  private static List<InboxCard> open(String source) {
    return inbox.list(1, "OPEN", null, 100).stream().filter(card -> card.source().equals(source)).toList();
  }

  private static InboxCard card(List<InboxCard> cards, String title) {
    return cards.stream().filter(card -> card.title().equals(title)).findFirst().orElseThrow(() -> new AssertionError(title + " not in " + cards));
  }

  private static InboxService.Receipt decide(InboxCard card, String outcome) {
    return inbox.resolve(1, "a", card.id(), new Resolution(outcome, card.artifactSha256(), "Looked at it"));
  }

  private static void drift(InboxCard card) {
    assertEquals("ArtifactDrift", assertThrows(InboxException.class, () -> decide(card, "APPROVED")).getReason());
  }

  private static List<String> run(String script, String... arguments) throws Exception {
    var line = new ArrayList<>(List.of(System.getenv(script)));
    line.addAll(List.of(arguments));
    var process = new ProcessBuilder(line).redirectErrorStream(true).start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
    return output.lines().toList();
  }
}
