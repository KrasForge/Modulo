package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.blueprint.approval.ApprovalSigningService;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.integrations.alertmanager.AlertInbox;
import com.modulo.user.UserRepository;
import java.net.URI;
import java.net.http.*;
import java.nio.file.*;
import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.List;
import java.util.concurrent.atomic.AtomicReference;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.testcontainers.containers.GenericContainer;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.containers.wait.strategy.Wait;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** Alerts of a real Alertmanager in the inbox. */
@Testcontainers
class AlertInboxTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  @Container
  static final GenericContainer<?> ALERTS = new GenericContainer<>("prom/alertmanager:v0.28.1")
      .withExposedPorts(9093).waitingFor(Wait.forHttp("/-/ready"));
  @TempDir static Path keys;
  static InboxService inbox;
  static InboxFeeds feeds;
  static AlertInbox alerts;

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
    alerts = new AlertInbox(json, url() + "/");
    List<InboxConnector> connectors = List.of(alerts);
    var manager = new DataSourceTransactionManager(source);
    var cards = new InboxCards(jdbc);
    var self = new AtomicReference<InboxService>();
    var lazy = mock(InboxService.class, call -> call.getMethod().invoke(self.get(), call.getArguments()));
    inbox = new InboxService(jdbc, json, manager, signing, cards, new InboxDeliveries(jdbc, manager, lazy, connectors), connectors);
    self.set(inbox);
    feeds = new InboxFeeds(jdbc, manager, cards, connectors, mock(UserRepository.class), "");
  }

  @Test void anAlertIsACardUntilItIsOver() throws Exception {
    Instant start = Instant.now().minusSeconds(600);
    send("RestoreFailed", "critical", "The nightly restore failed", start, null);
    send("Watchdog", "none", "Always fires", start, null);
    var card = read().getFirst();
    assertEquals(1, read().size(), "a watchdog is not for people, and the same alert is one card");
    assertEquals("critical: The nightly restore failed", card.title());
    assertEquals("operational_alert", card.kind());

    // Somebody has seen it: signed, not sent anywhere, and quiet while the same alert goes on.
    var receipt = inbox.resolve(1, "a", card.id(), new Resolution("WAIVED", card.artifactSha256(), "Disk was full"));
    assertEquals("upstream", receipt.artifactChecked());
    assertNull(receipt.delivery());
    send("RestoreFailed", "critical", "The nightly restore failed, 2 days ago", start, null);
    assertEquals(List.of(), read());

    // It ends and comes back: a new question about the same card.
    send("RestoreFailed", "critical", "The nightly restore failed", start, Instant.now().minusSeconds(1));
    assertEquals(List.of(), read());
    send("RestoreFailed", "critical", "The nightly restore failed", Instant.now(), null);
    var again = read().getFirst();
    assertEquals(card.id(), again.id());
    assertEquals(2, again.revision());

    send("RestoreFailed", "critical", "The nightly restore failed", Instant.parse(again.payload().path("startsAt").asText()), Instant.now().minusMillis(1));
    assertEquals("ArtifactDrift", assertThrows(InboxException.class,
        () -> inbox.resolve(1, "a", again.id(), new Resolution("WAIVED", again.artifactSha256(), "x"))).getReason());
    assertEquals("WITHDRAWN", inbox.get(1, again.id()).state());
  }

  @Test void withoutAnAnswerNothingIsWithdrawn() {
    var nobody = new AlertInbox(new ObjectMapper(), "http://127.0.0.1:1");
    assertThrows(IllegalStateException.class, () -> nobody.poll(0));
    assertFalse(new AlertInbox(new ObjectMapper(), "").polled());
  }

  private static List<InboxCard> read() {
    feeds.read(1, alerts);
    return inbox.list(1, "OPEN", null, 100);
  }

  private static String url() {
    return "http://" + ALERTS.getHost() + ":" + ALERTS.getMappedPort(9093);
  }

  private static void send(String name, String severity, String summary, Instant start, Instant end) throws Exception {
    String body = """
        [{"labels": {"alertname": "%s", "severity": "%s"}, "annotations": {"summary": "%s"}, "startsAt": "%s"%s}]"""
        .formatted(name, severity, summary, start, end == null ? "" : ", \"endsAt\": \"" + end + "\"");
    var answer = HttpClient.newHttpClient().send(HttpRequest.newBuilder(URI.create(url() + "/api/v2/alerts"))
        .header("Content-Type", "application/json").POST(HttpRequest.BodyPublishers.ofString(body)).build(), HttpResponse.BodyHandlers.ofString());
    assertEquals(200, answer.statusCode(), answer.body());
  }
}
