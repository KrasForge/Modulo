package com.modulo.integrations.praxis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.audit.AuditEventService;
import com.modulo.blueprint.approval.ApprovalService;
import com.modulo.blueprint.approval.ApprovalSigningService;
import com.sun.net.httpserver.HttpServer;
import java.io.IOException;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyPairGenerator;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CopyOnWriteArrayList;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/** MODULO-02: a reviewer's decision on a staged Praxis effect is signed, bound, sent once and kept as evidence. */
@Testcontainers
class PraxisSignedDecisionTest {
  @Container
  static final PostgreSQLContainer<?> database = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static DriverManagerDataSource source;
  static final String EFFECT = "{\"effect_id\":\"e-1\",\"process_id\":\"p-1c\",\"attempt_id\":\"a-2\",\"kind\":\"message_send\","
      + "\"target\":\"ops\",\"version\":4,\"reversible\":false,\"payload\":{\"text\":\"shipped\"}}";

  @TempDir Path keys;
  final ObjectMapper json = new ObjectMapper();
  final List<String[]> requests = new CopyOnWriteArrayList<>();
  JdbcTemplate jdbc;
  HttpServer server;
  PraxisIdentity identity;
  PraxisApprovals approvals;
  byte[] publicKey;
  volatile int decisionStatus = 200;

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
  }

  @BeforeEach
  @SuppressWarnings("unchecked")
  void setUp() throws Exception {
    jdbc = new JdbcTemplate(source);
    jdbc.update("TRUNCATE praxis_effect_decisions, praxis_submissions CASCADE");
    jdbc.update("INSERT INTO users(id, username) VALUES (7, 'seven'), (8, 'eight') ON CONFLICT DO NOTHING");
    jdbc.update("INSERT INTO praxis_submissions(owner_id, process_id, idempotency_key, objective, executor) "
        + "VALUES (7, 'p-1', 'k-1', 'Announce the release', 'local')");
    var pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    publicKey = pair.getPublic().getEncoded();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), publicKey);
    var signing = new ApprovalSigningService(jdbc, json, keys.resolve("private.der").toString(),
        keys.resolve("public.der").toString(), true);

    server = HttpServer.create(new InetSocketAddress(InetAddress.getLoopbackAddress(), 0), 0);
    server.createContext("/v1/processes/p-1/approvals", exchange -> respond(exchange, 200, "{\"approvals\":[" + EFFECT + "]}"));
    server.createContext("/v1/effects/e-1/decision", exchange -> respond(exchange, decisionStatus, decisionStatus == 200
        ? "{\"process_id\":\"p-1c\",\"effect\":{\"status\":\"applied\"},\"receipt\":{\"applied\":true}}"
        : "{\"error\":{\"code\":\"decision_requestRevision_mismatch\"}}"));
    server.start();
    PraxisProperties properties = new PraxisProperties();
    properties.setEnabled(true);
    properties.setBaseUrl("http://127.0.0.1:" + server.getAddress().getPort());
    PraxisClient client = new PraxisClient(properties, json, Map.of("PRAXIS_MODULO_TOKEN", "t".repeat(40))::get);
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    identity = mock(PraxisIdentity.class);
    when(identity.current()).thenReturn(new PraxisIdentity.Principal(7, "user-7"));
    approvals = new PraxisApprovals(clients, identity, new PraxisSubmissions(jdbc), mock(AuditEventService.class), json,
        signing, new PraxisEffectDecisions(jdbc, json));
  }

  @AfterEach
  void tearDown() {
    server.stop(0);
  }

  private void respond(com.sun.net.httpserver.HttpExchange exchange, int status, String body) throws IOException {
    requests.add(new String[] {exchange.getRequestMethod(), exchange.getRequestURI().getPath(),
        exchange.getRequestHeaders().getFirst("X-Praxis-On-Behalf-Of"),
        new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8)});
    byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
    exchange.getResponseHeaders().add("Content-Type", "application/json");
    exchange.sendResponseHeaders(status, bytes.length);
    exchange.getResponseBody().write(bytes);
    exchange.close();
  }

  private JsonNode sentEnvelope(int index) throws IOException {
    return json.readTree(requests.stream().filter(r -> r[1].endsWith("/decision")).toList().get(index)[3]).path("envelope");
  }

  @Test
  void anApprovalIsSignedBoundToTheEffectSentAndKeptAsEvidence() throws Exception {
    JsonNode result = approvals.decide("p-1", "e-1", 4, "a-2", true, "Text checked");
    assertThat(result.path("effect").path("status").asText()).isEqualTo("applied");
    assertThat(result.path("evidence").path("envelope").path("signatureState").asText()).isEqualTo("SERVER_SIGNED");

    JsonNode envelope = sentEnvelope(0);
    List<String> fields = json.convertValue(json.readTree(envelope.path("statement").asText()), List.class);
    assertThat(fields.get(0)).isEqualTo("modulo.approval.decision.v1");
    assertThat(fields.get(1)).isEqualTo(ApprovalService.hash(publicKey));          // keyId = SHA-256 of the SPKI DER
    assertThat(fields.subList(3, 8)).containsExactly("e-1", "4", "p-1c", "a-2", "praxis-effect");
    assertThat(fields.get(9)).isEqualTo(PraxisEvidence.effectDigest(json.readTree(EFFECT)));
    assertThat(fields.subList(13, 16)).containsExactly("user-7", "APPROVE", "Text checked");
    var verifier = java.security.Signature.getInstance("Ed25519");
    verifier.initVerify(KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(publicKey)));
    verifier.update(envelope.path("statement").asText().getBytes(StandardCharsets.UTF_8));
    assertThat(verifier.verify(Base64.getDecoder().decode(envelope.path("signature").asText()))).isTrue();

    List<Map<String, Object>> evidence = approvals.evidence("p-1");
    assertThat(evidence).hasSize(1);
    assertThat(evidence.get(0)).containsEntry("status", "accepted").containsEntry("outcome", "APPROVE")
        .containsEntry("effectProcessId", "p-1c").containsEntry("version", 4L);
    assertThat(((JsonNode) evidence.get(0).get("praxis")).path("receipt").path("applied").asBoolean()).isTrue();
  }

  @Test
  void aRetryAfterALostResponseResendsTheSameStatementAndAChangedMindIsRefused() throws Exception {
    approvals.decide("p-1", "e-1", 4, "a-2", true, "ok");
    approvals.decide("p-1", "e-1", 4, "a-2", true, "ok, again");
    assertThat(sentEnvelope(1)).isEqualTo(sentEnvelope(0));                      // Praxis replays its stored receipt
    assertThatThrownBy(() -> approvals.decide("p-1", "e-1", 4, "a-2", false, "no"))
        .isInstanceOfSatisfying(PraxisException.class, e -> assertThat(e.code()).isEqualTo("decision_already_signed"));
    assertThat(jdbc.queryForObject("SELECT count(*) FROM praxis_effect_decisions", Long.class)).isEqualTo(1L);
  }

  @Test
  void aStaleVersionIsRefusedBeforeSigningAndAPraxisRefusalIsRecorded() {
    assertThatThrownBy(() -> approvals.decide("p-1", "e-1", 3, "a-2", true, "ok"))
        .isInstanceOfSatisfying(PraxisException.class, e -> assertThat(e.code()).isEqualTo("stale_process_attempt"));
    assertThat(jdbc.queryForObject("SELECT count(*) FROM praxis_effect_decisions", Long.class)).isZero();
    decisionStatus = 409;
    assertThatThrownBy(() -> approvals.decide("p-1", "e-1", 4, "a-2", true, "ok")).isInstanceOf(PraxisException.class);
    assertThat(jdbc.queryForObject("SELECT status || ':' || refusal_code FROM praxis_effect_decisions", String.class))
        .isEqualTo("refused:decision_requestRevision_mismatch");
  }

  @Test
  void anotherOwnerCannotSeeOrDecideTheEffectAndGetsTheSameNotFound() throws Exception {
    approvals.decide("p-1", "e-1", 4, "a-2", true, "mine");
    requests.clear();
    when(identity.current()).thenReturn(new PraxisIdentity.Principal(8, "user-8"));
    PraxisException decide = org.junit.jupiter.api.Assertions.assertThrows(PraxisException.class,
        () -> approvals.decide("p-1", "e-1", 4, "a-2", true, "theirs"));
    PraxisException unknown = org.junit.jupiter.api.Assertions.assertThrows(PraxisException.class,
        () -> approvals.decide("p-nope", "e-1", 4, "a-2", true, "theirs"));
    PraxisException evidence = org.junit.jupiter.api.Assertions.assertThrows(PraxisException.class,
        () -> approvals.evidence("p-1"));
    for (PraxisException e : List.of(decide, unknown, evidence)) {
      assertThat(e.status()).isEqualTo(404);
      assertThat(e.code()).isEqualTo("process_not_found");
    }
    assertThat(requests).isEmpty();
    assertThat(approvals.pending().get("approvals")).asList().isEmpty();
  }
}
