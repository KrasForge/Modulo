package com.modulo.integrations.praxis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.audit.AuditEventService;
import com.modulo.blueprint.approval.ApprovalSigningService;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * MODULO-02 end to end against a real {@code praxis.host}: a local process stages a
 * {@code message_send} effect, Modulo lists it in the inbox, signs the reviewer's approval with
 * its Ed25519 key, Praxis verifies the statement (ADR 0007) and applies the effect exactly once
 * through a webhook. Run by {@code scripts/praxis-host-it.sh}.
 */
@Testcontainers
@EnabledIfEnvironmentVariable(named = "PRAXIS_IT_SIGN_KEY", matches = ".+")
class PraxisSignedDecisionHostIntegrationTest {
  private static final ObjectMapper JSON = new ObjectMapper();
  @Container
  static final PostgreSQLContainer<?> database = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static JdbcTemplate jdbc;
  static PraxisClient client;

  @BeforeAll
  static void setUp() {
    var source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    jdbc = new JdbcTemplate(source);
    jdbc.update("INSERT INTO users(id, username) VALUES (3, 'three'), (4, 'four') ON CONFLICT DO NOTHING");
    PraxisProperties properties = new PraxisProperties();
    properties.setEnabled(true);
    properties.setBaseUrl(System.getenv("PRAXIS_IT_URL"));
    properties.setCaFile(System.getenv("PRAXIS_IT_CA"));
    properties.setClientCertFile(System.getenv("PRAXIS_IT_CERT"));
    properties.setClientKeyFile(System.getenv("PRAXIS_IT_KEY"));
    properties.setTokenFile(System.getenv("PRAXIS_IT_TOKEN_FILE"));
    client = new PraxisClient(properties, JSON);
  }

  private static PraxisApprovals approvals(PraxisIdentity identity) {
    @SuppressWarnings("unchecked")
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    var signing = new ApprovalSigningService(jdbc, JSON, System.getenv("PRAXIS_IT_SIGN_KEY"),
        System.getenv("PRAXIS_IT_SIGN_PUB"), true);
    return new PraxisApprovals(clients, identity, new PraxisSubmissions(jdbc), mock(AuditEventService.class), JSON,
        signing, new PraxisEffectDecisions(jdbc, JSON));
  }

  private static int delivered(String idempotencyKey) throws Exception {
    HttpResponse<String> response = HttpClient.newHttpClient().send(HttpRequest.newBuilder(
        URI.create(System.getenv("PRAXIS_IT_HOOK_URL") + "/messages/" + idempotencyKey)).build(),
        HttpResponse.BodyHandlers.ofString());
    return response.statusCode() == 404 ? 0 : JSON.readTree(response.body()).path("count").asInt();
  }

  /** Submits a task that stages one message for user 3. */
  private static String announce() throws Exception {
    String python = System.getenv().getOrDefault("PRAXIS_IT_PYTHON", "/usr/bin/python3");
    String proposal = "{\"schema\":\"praxis.effect-proposal\",\"schema_version\":1,\"kind\":\"message_send\","
        + "\"target\":\"ops\",\"payload\":{\"text\":\"Release 4.2 is out\"}}";
    String script = "from pathlib import Path\nPath('.praxis/effects').mkdir(parents=True)\n"
        + "Path('.praxis/effects/1.json').write_text(" + JSON.writeValueAsString(proposal) + ")\n"
        + "Path('output').write_text('done')\n";
    ObjectNode spec = JSON.createObjectNode().put("objective", "Announce the release").put("executor", "local");
    spec.putObject("inputs").putArray("argv").add(python).add("-c").add(script);
    spec.putObject("contract").putArray("required_outputs").add("output");
    String key = "it-" + UUID.randomUUID();
    String processId = client.submit(spec, key, "user-3").path("process_id").asText();
    new PraxisSubmissions(jdbc).record(3, processId, key, "Announce the release", "local", false);
    return processId;
  }

  /** MODULO-206: the event stream makes the card, and its signed resolution releases the effect once. */
  @Test
  void aCardFromTheStreamReleasesTheEffect() throws Exception {
    String processId = announce();
    var manager = new org.springframework.jdbc.datasource.DataSourceTransactionManager(jdbc.getDataSource());
    var cards = new com.modulo.inbox.InboxCards(jdbc);
    var store = new PraxisStreamStore(jdbc, manager, cards, JSON);
    store.subscribe(3, processId, "user-3");
    @SuppressWarnings("unchecked")
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    var bridge = new PraxisStreamBridge(clients, store, mock(org.springframework.messaging.simp.SimpMessagingTemplate.class), manager, JSON);
    try {
      String open = "SELECT id FROM inbox_cards WHERE owner_id=3 AND state='OPEN' AND payload->>'processId'=?";
      for (int attempt = 0; attempt < 150 && jdbc.queryForList(open, processId).isEmpty(); attempt++) {
        bridge.supervise();
        Thread.sleep(200);
      }
      UUID id = jdbc.queryForObject(open, UUID.class, processId);
      // No request is under way here, so the identity must come from the card.
      List<com.modulo.inbox.InboxConnector> connectors = List.of(new PraxisInbox(clients, approvals(mock(PraxisIdentity.class)), new PraxisSubmissions(jdbc), JSON));
      var self = new java.util.concurrent.atomic.AtomicReference<com.modulo.inbox.InboxService>();
      var lazy = mock(com.modulo.inbox.InboxService.class, call -> {
        call.getMethod().setAccessible(true);
        return call.getMethod().invoke(self.get(), call.getArguments());
      });
      var signing = new ApprovalSigningService(jdbc, JSON, System.getenv("PRAXIS_IT_SIGN_KEY"), System.getenv("PRAXIS_IT_SIGN_PUB"), true);
      var inbox = new com.modulo.inbox.InboxService(jdbc, JSON, manager, signing, cards,
          new com.modulo.inbox.InboxDeliveries(jdbc, manager, lazy, connectors), connectors);
      self.set(inbox);
      var card = inbox.get(3, id);
      assertThat(card.title()).isEqualTo("message send → ops");
      var receipt = inbox.resolve(3, "a", id, new com.modulo.inbox.InboxService.Resolution("APPROVED", card.artifactSha256(), "Wording checked"));
      assertThat(receipt.artifactChecked()).isEqualTo("upstream");
      assertThat(receipt.delivery().state()).isEqualTo("DELIVERED");
      String key = jdbc.queryForObject("SELECT praxis_response #>> '{effect,idempotency_key}' FROM praxis_effect_decisions WHERE process_id=?", String.class, processId);
      assertThat(delivered(key)).isEqualTo(1);
      for (int attempt = 0; attempt < 50 && jdbc.queryForObject("SELECT count(*) FROM praxis_stream_events WHERE process_id=? AND event_type='effect.applied'",
          Integer.class, processId) == 0; attempt++) Thread.sleep(200);
      assertThat(inbox.get(3, id).state()).isEqualTo("RESOLVED");
    } finally {
      bridge.stop();
    }
  }

  @Test
  void aSignedApprovalAppliesTheStagedEffectOnceAndAnotherOwnerSeesNothing() throws Exception {
    String processId = announce();

    PraxisIdentity owner = mock(PraxisIdentity.class);
    when(owner.current()).thenReturn(new PraxisIdentity.Principal(3, "user-3"));
    PraxisApprovals inbox = approvals(owner);
    Map<String, Object> item = null;
    for (int attempt = 0; attempt < 150 && item == null; attempt++) {
      @SuppressWarnings("unchecked")
      List<Map<String, Object>> pending = (List<Map<String, Object>>) inbox.pending().get("approvals");
      item = pending.stream().filter(a -> processId.equals(a.get("processId"))).findFirst().orElse(null);
      if (item == null) Thread.sleep(200);
    }
    assertThat(item).as("staged effect in the inbox").isNotNull();
    final Map<String, Object> staged = item;
    assertThat(item).containsEntry("kind", "message_send").containsEntry("target", "ops").containsEntry("signed", true);
    assertThat((String) item.get("payloadPreview")).contains("Release 4.2 is out");

    PraxisIdentity stranger = mock(PraxisIdentity.class);
    when(stranger.current()).thenReturn(new PraxisIdentity.Principal(4, "user-4"));
    PraxisApprovals other = approvals(stranger);
    assertThat((List<?>) other.pending().get("approvals")).isEmpty();
    PraxisException denied = org.junit.jupiter.api.Assertions.assertThrows(PraxisException.class, () ->
        other.decide(processId, (String) staged.get("effectId"), (Long) staged.get("version"),
            (String) staged.get("attemptId"), true, "not mine"));
    assertThat(denied.status()).isEqualTo(404);

    String effectId = (String) item.get("effectId");
    JsonNode result = inbox.decide(processId, effectId, (Long) item.get("version"), (String) item.get("attemptId"),
        true, "Wording checked");
    assertThat(result.path("effect").path("status").asText()).isEqualTo("applied");
    String idempotencyKey = result.path("effect").path("idempotency_key").asText();
    assertThat(delivered(idempotencyKey)).isEqualTo(1);

    // A retry after a lost response: Praxis returns its stored receipt, nothing is sent again.
    JsonNode again = inbox.decide(processId, effectId, (Long) item.get("version"), (String) item.get("attemptId"),
        true, "Wording checked");
    assertThat(again.path("effect").path("status").asText()).isEqualTo("applied");
    assertThat(delivered(idempotencyKey)).isEqualTo(1);
    assertThat(inbox.evidence(processId)).singleElement()
        .satisfies(row -> assertThat(row).containsEntry("status", "accepted").containsEntry("outcome", "APPROVE"));
  }
}
