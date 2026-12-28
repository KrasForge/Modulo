package com.modulo.integrations.praxis;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.events.DomainEvents;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxConnector;
import com.modulo.inbox.InboxDeliveries;
import com.modulo.inbox.InboxService;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateStore;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.time.Instant;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.TimeUnit;
import java.util.function.BooleanSupplier;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * #68 against a real {@code praxis.host}: a capture starts a workflow exactly once, whoever dies and
 * when, and the question that the workflow asks comes back as an inbox card. Run by
 * {@code scripts/praxis-host-it.sh}, which kills and starts the host for the test.
 */
@Testcontainers
@EnabledIfEnvironmentVariable(named = "PRAXIS_IT_RESTART", matches = ".+")
class PraxisTriggerHostIntegrationTest {
  private static final ObjectMapper JSON = new ObjectMapper();
  @Container
  static final PostgreSQLContainer<?> database = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final PraxisIdentity.Principal WHO = PraxisIdentity.of(5);
  static DriverManagerDataSource source;
  static JdbcTemplate jdbc;
  static PraxisClient client;
  static String trigger;
  @TempDir static Path keys;

  @BeforeAll static void setUp() {
    source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    jdbc = new JdbcTemplate(source);
    jdbc.update("INSERT INTO users(id, username) VALUES (5, 'five'), (6, 'six') ON CONFLICT DO NOTHING");
    PraxisProperties properties = new PraxisProperties();
    properties.setEnabled(true);
    properties.setBaseUrl(System.getenv("PRAXIS_IT_URL"));
    properties.setCaFile(System.getenv("PRAXIS_IT_CA"));
    properties.setClientCertFile(System.getenv("PRAXIS_IT_CERT"));
    properties.setClientKeyFile(System.getenv("PRAXIS_IT_KEY"));
    properties.setTokenFile(System.getenv("PRAXIS_IT_TOKEN_FILE"));
    client = new PraxisClient(properties, JSON);
    String python = System.getenv().getOrDefault("PRAXIS_IT_PYTHON", "/usr/bin/python3");
    JsonNode flow = client.installWorkflow("""
        workflow_api = "v1"
        name = "note-kind"
        version = "1.0.0"
        [inputs.kind]
        type = "string"
        [[nodes]]
        id = "read"
        objective = "Write down the kind"
        inputs = ["kind"]
        argv = ["%1$s", "-c", "import json, sys; open('out', 'w').write(json.load(sys.stdin)['kind'])"]
        contract = { required_outputs = ["out"] }
        [[nodes]]
        id = "ask"
        objective = "Go on"
        needs = ["read"]
        approval = { prompt = "Keep the capture?", approvers = ["modulo/user-5"] }
        argv = ["%1$s", "-c", "open('done', 'w').write('yes')"]
        contract = { required_outputs = ["done"] }
        """.formatted(python), WHO.onBehalfOf());
    ObjectNode wanted = JSON.createObjectNode().put("name", "captures").put("kind", "event");
    wanted.putObject("event").put("type", DomainEvents.CAPTURE_CREATED);
    wanted.set("workflow", JSON.createObjectNode().put("name", flow.path("name").asText()).put("version", flow.path("version").asText()).put("digest", flow.path("digest").asText()));
    wanted.putObject("inputs").putObject("kind").put("event", "data.kind");
    trigger = client.createTrigger(wanted, WHO.onBehalfOf()).path("id").asText();
  }

  @SuppressWarnings("unchecked")
  private static ObjectProvider<PraxisClient> clients() {
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    return clients;
  }

  private static final class Modulo {
    final DataSourceTransactionManager manager = new DataSourceTransactionManager(source);
    final ApprovalSigningService signing = new ApprovalSigningService(jdbc, JSON, System.getenv("PRAXIS_IT_SIGN_KEY"), System.getenv("PRAXIS_IT_SIGN_PUB"), true);
    final DomainEvents events = new DomainEvents(jdbc, JSON, signing, true);
    final PraxisEventDeliveries deliveries = new PraxisEventDeliveries(jdbc, clients(), JSON);
    final PraxisSubmissions submissions = new PraxisSubmissions(jdbc);
    final InboxCards cards = new InboxCards(jdbc);
    final PraxisStreamStore streams = new PraxisStreamStore(jdbc, manager, cards, JSON);
    final PraxisTriggerRuns runs = new PraxisTriggerRuns(jdbc, manager, clients(), submissions, streams, cards, JSON);
    final PluginStateStore store;

    Modulo() {
      var users = mock(AuthenticatedUserService.class);
      when(users.requireUserId()).thenReturn(5L);
      store = new PluginStateStore(jdbc, manager, users, JSON);
      store.setEvents(events);
    }
  }

  private static void capture(Modulo modulo, int note) {
    Long version = jdbc.queryForList("select version from plugin_state where owner_id=5 and namespace='universal-inbox'", Long.class).stream().findFirst().orElse(0L);
    String before = jdbc.queryForList("select value->'data'->>'items' from plugin_state where owner_id=5 and namespace='universal-inbox'", String.class).stream().findFirst().orElse("[]");
    String item = "{\"noteId\":" + note + ",\"kind\":\"Text\",\"capturedAt\":\"" + Instant.now() + "\",\"filed\":false}";
    modulo.store.put("personal", "universal-inbox", "records", version, "modulo.migration", 1, "{\"version\":1,\"data\":{\"items\":[" + item + (before.equals("[]") ? "" : "," + before.substring(1, before.length() - 1)) + "]}}");
  }

  private static void host(String what) throws Exception {
    Process process = new ProcessBuilder("bash", System.getenv("PRAXIS_IT_RESTART"), what).inheritIO().start();
    assertTrue(process.waitFor(90, TimeUnit.SECONDS));
    assertEquals(0, process.exitValue());
  }

  private static void expire() {
    jdbc.update("update domain_events set next_attempt_at = clock_timestamp() where state = 'PENDING'");
  }

  private static List<JsonNode> runsOf(String event) {
    var found = new java.util.ArrayList<JsonNode>();
    client.trigger(trigger, WHO.onBehalfOf()).path("runs").forEach(run -> { if (run.path("event_id").asText().equals(event)) found.add(run); });
    return found;
  }

  private static void until(BooleanSupplier done) throws InterruptedException {
    long deadline = System.nanoTime() + TimeUnit.SECONDS.toNanos(60);
    while (!done.getAsBoolean()) {
      if (System.nanoTime() > deadline) fail("not within a minute: " + jdbc.queryForList("select graph_id from praxis_trigger_runs", String.class).stream()
          .map(graph -> client.graph(graph, WHO.onBehalfOf()).path("nodes").toString()).toList());
      Thread.sleep(200);
    }
  }

  @Test void aRestartAtAnyStepLosesNoRunAndStartsNoneTwice() throws Exception {
    // Modulo dies after the commit and before it sends.
    capture(new Modulo(), 1);
    new Modulo().deliveries.deliverDue();
    assertEquals(1, runsOf("capture:note:1").size());

    // Modulo dies after Praxis took the event and before it notes that.
    capture(new Modulo(), 2);
    JsonNode envelope = JSON.readTree(jdbc.queryForObject("select envelope::text from domain_events where event_id='capture:note:2'", String.class));
    client.event(envelope, WHO.onBehalfOf());
    new Modulo().deliveries.deliverDue();
    assertEquals(1, runsOf("capture:note:2").size());

    // Praxis is dead when the capture is saved and when Modulo tries.
    host("stop");
    capture(new Modulo(), 3);
    new Modulo().deliveries.deliverDue();
    assertEquals(1, new Modulo().deliveries.open(5).size());
    host("start");
    expire();
    new Modulo().deliveries.deliverDue();
    assertEquals(1, runsOf("capture:note:3").size());

    // Praxis dies right after it took the event, and Modulo asks again.
    capture(new Modulo(), 4);
    new Modulo().deliveries.deliverDue();
    host("stop");
    jdbc.update("update domain_events set state='PENDING', next_attempt_at=clock_timestamp() where event_id='capture:note:4'");
    host("start");
    new Modulo().deliveries.deliverDue();
    assertEquals(1, runsOf("capture:note:4").size());
    assertEquals(0, new Modulo().deliveries.open(5).size());

    // Every run reaches its question; the host that died left none behind.
    var modulo = new Modulo();
    modulo.runs.watch(5);
    until(() -> {
      modulo.runs.followAll();
      return 4 == jdbc.queryForObject("select count(*) from inbox_cards c join praxis_trigger_runs r on c.payload->>'graphId'=r.graph_id "
          + "where c.owner_id=5 and c.state='OPEN' and c.kind in ('workflow_gate','run_failed') and r.event_id ~ '^capture:note:[1-4]$'", Integer.class);
    });
    // Four captures, four runs. A step that ran while the host died is reported as failed and not repeated in silence.
    assertEquals(4, jdbc.queryForObject("select count(*) from praxis_trigger_runs where owner_id=5 and event_id ~ '^capture:note:[1-4]$'", Integer.class));
  }

  @Test void theQuestionOfAWorkflowIsDecidedInTheInbox() throws Exception {
    var modulo = new Modulo();
    capture(modulo, 11);
    modulo.deliveries.deliverDue();
    String graph = runsOf("capture:note:11").getFirst().path("graph_id").asText();
    modulo.runs.watch(5);
    String external = "gate:" + graph + "/ask";
    until(() -> {
      modulo.runs.followAll();
      return 1 == jdbc.queryForObject("select count(*) from inbox_cards where external_id=? and state='OPEN'", Integer.class, external);
    });
    assertEquals("waiting", jdbc.queryForObject("select state from praxis_trigger_runs where graph_id=?", String.class, graph));
    // Only the step that ran has a stream.
    assertEquals(1, jdbc.queryForObject("select count(*) from praxis_submissions where idempotency_key like ?", Integer.class, "graph:" + graph + ":%"));

    List<InboxConnector> connectors = List.of(new PraxisInbox(clients(), null, modulo.submissions, JSON, null));
    var self = new java.util.concurrent.atomic.AtomicReference<InboxService>();
    var lazy = mock(InboxService.class, call -> {
      call.getMethod().setAccessible(true);
      return call.getMethod().invoke(self.get(), call.getArguments());
    });
    var inbox = new InboxService(jdbc, JSON, modulo.manager, modulo.signing, modulo.cards,
        new InboxDeliveries(jdbc, modulo.manager, lazy, connectors), connectors);
    inbox.setEvents(modulo.events);
    self.set(inbox);
    var card = inbox.get(5, jdbc.queryForObject("select id from inbox_cards where external_id=?", UUID.class, external));
    var receipt = inbox.resolve(5, "five", card.id(), new InboxService.Resolution("APPROVED", card.artifactSha256(), "keep it"));
    assertEquals("DELIVERED", receipt.delivery().state());
    until(() -> {
      modulo.runs.followAll();
      return "completed".equals(jdbc.queryForObject("select state from praxis_trigger_runs where graph_id=?", String.class, graph));
    });
    // The decision is an event of its own and names the run that asked.
    modulo.deliveries.deliverDue();
    assertEquals(graph, jdbc.queryForObject("select (envelope->>'statement')::jsonb->>'cause' from domain_events where event_id=?", String.class, "receipt:" + receipt.id()));
    assertEquals("DELIVERED", jdbc.queryForObject("select state from domain_events where event_id=?", String.class, "receipt:" + receipt.id()));
  }

  @Test void aPermittedWorkflowActsInModuloWithoutAskingAndNowhereElse() throws Exception {
    var modulo = new Modulo();
    var approvals = new PraxisApprovals(clients(), null, modulo.submissions, mock(com.modulo.audit.AuditEventService.class), JSON, modulo.signing, new PraxisEffectDecisions(jdbc, JSON));
    var permissions = new PraxisStandingPermissions(jdbc, approvals, modulo.cards);
    modulo.runs.setPermissions(permissions);
    modulo.runs.watch(5);
    // Its first step writes to Modulo, the second to somebody else.
    String propose = "import json, os; os.makedirs('.praxis/effects'); json.dump({'schema': 'praxis.effect-proposal', 'schema_version': 1, 'kind': 'message_send', 'target': '%s', "
        + "'payload': {'text': 'x'}}, open('.praxis/effects/m.json', 'w')); open('out', 'w').write('y')";
    String node = "[[nodes]]\nid = \"%s\"\nobjective = \"Send\"\nargv = [\"" + System.getenv().getOrDefault("PRAXIS_IT_PYTHON", "/usr/bin/python3") + "\", \"-c\", \"%s\"]\n"
        + "contract = { required_outputs = [\"out\"] }\n";
    JsonNode flow = client.installWorkflow("workflow_api = \"v1\"\nname = \"two-messages\"\nversion = \"1.0.0\"\n"
        + node.formatted("here", propose.formatted("modulo/commands")) + node.formatted("there", propose.formatted("ops")), WHO.onBehalfOf());
    ObjectNode wanted = JSON.createObjectNode().put("name", "permitted").put("kind", "event");
    wanted.putObject("event").put("type", DomainEvents.NOTE_SAVED);
    wanted.set("workflow", JSON.createObjectNode().put("name", "two-messages").put("version", "1.0.0").put("digest", flow.path("digest").asText()));
    JsonNode made = client.createTrigger(wanted, WHO.onBehalfOf());
    new TransactionTemplate(modulo.manager).executeWithoutResult(status ->
        modulo.events.emit(5, DomainEvents.NOTE_SAVED, "permitted-1", Instant.now(), null, JSON.createObjectNode().put("note_id", 1)));
    modulo.deliveries.deliverDue();
    BooleanSupplier both = () -> {
      modulo.runs.followAll();
      for (String process : jdbc.queryForList("select s.process_id from praxis_submissions s join praxis_trigger_runs r on r.graph_id = split_part(s.idempotency_key, ':', 2) where r.event_id='permitted-1'", String.class)) {
        client.approvals(process, WHO.onBehalfOf()).path("approvals").forEach(effect -> PraxisInbox.offer(modulo.cards, JSON, 5, process, effect));
      }
      return 2 == open();
    };
    until(both);
    // Without a permission nothing moves, nor with one for another version.
    modulo.runs.followAll();
    assertEquals(2, open());
    assertEquals("workflow_changed", assertThrows(PraxisException.class, () -> permissions.set(5, made, "0".repeat(64), true)).code());
    permissions.set(5, made, flow.path("digest").asText(), true);
    client.switchTrigger(made.path("id").asText(), false, WHO.onBehalfOf());
    modulo.runs.followAll();
    assertEquals(2, open());

    client.switchTrigger(made.path("id").asText(), true, WHO.onBehalfOf());
    modulo.runs.followAll();
    assertEquals(List.of("message send → ops"), jdbc.queryForList("select title from inbox_cards where owner_id=5 and state='OPEN' and kind='effect_release'", String.class));
    String statement = jdbc.queryForObject("select envelope->>'statement' from praxis_effect_decisions where owner_id=5 and status='accepted'", String.class);
    assertTrue(statement.contains("Standing permission, not reviewed one by one"), statement);
    permissions.forget(5, made.path("id").asText());
    assertFalse(permissions.holds(5, made));
  }

  private static int open() {
    return jdbc.queryForObject("select count(*) from inbox_cards where owner_id=5 and state='OPEN' and kind='effect_release'", Integer.class);
  }

  @Test void praxisRefusesAnotherOwnerAndAnotherKey() throws Exception {
    var modulo = new Modulo();
    var pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("k"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("p"), pair.getPublic().getEncoded());
    var stranger = new DomainEvents(jdbc, JSON, new ApprovalSigningService(jdbc, JSON, keys.resolve("k").toString(), keys.resolve("p").toString(), true), true);
    new TransactionTemplate(modulo.manager).executeWithoutResult(status -> {
      stranger.emit(5, DomainEvents.CAPTURE_CREATED, "forged", Instant.now(), null, JSON.createObjectNode().put("kind", "x"));
      modulo.events.emit(5, DomainEvents.CAPTURE_CREATED, "foreign", Instant.now(), null, JSON.createObjectNode().put("kind", "x"));
    });
    JsonNode foreign = JSON.readTree(jdbc.queryForObject("select envelope::text from domain_events where event_id='foreign'", String.class));
    assertEquals("event_owner_not_allowed", assertThrows(PraxisException.class, () -> client.event(foreign, "user-6")).code());
    ObjectNode changed = foreign.deepCopy();
    changed.put("statement", foreign.path("statement").asText().replace("foreign", "altered"));
    assertEquals("event_signature_invalid", assertThrows(PraxisException.class, () -> client.event(changed, WHO.onBehalfOf())).code());
    modulo.deliveries.deliverDue();
    assertEquals("event_signer_unknown", jdbc.queryForObject("select last_error from domain_events where event_id='forged' and state='REFUSED'", String.class));
    assertEquals(0, runsOf("forged").size());
  }
}
