package com.modulo.integrations.praxis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.messaging.simp.SimpMessagingTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * MODULO-01 against a real {@code praxis.host} running the {@code local} executor: the bridge is
 * killed while a process runs, a new bridge resumes from {@code last_cursor}, and the outbox then
 * holds exactly the host's own event sequence. Run by {@code scripts/praxis-host-it.sh}.
 */
@Testcontainers
@EnabledIfEnvironmentVariable(named = "PRAXIS_IT_URL", matches = "https://.+")
class PraxisStreamHostIntegrationTest {
  private static final ObjectMapper JSON = new ObjectMapper();
  @Container
  static final PostgreSQLContainer<?> database = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static DriverManagerDataSource source;
  static PraxisClient client;

  @BeforeAll
  static void setUp() {
    source = new DriverManagerDataSource(database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("INSERT INTO users(id, username) VALUES (5, 'five') ON CONFLICT DO NOTHING");
    PraxisProperties properties = new PraxisProperties();
    properties.setEnabled(true);
    properties.setBaseUrl(System.getenv("PRAXIS_IT_URL"));
    properties.setCaFile(System.getenv("PRAXIS_IT_CA"));
    properties.setClientCertFile(System.getenv("PRAXIS_IT_CERT"));
    properties.setClientKeyFile(System.getenv("PRAXIS_IT_KEY"));
    properties.setTokenFile(System.getenv("PRAXIS_IT_TOKEN_FILE"));
    client = new PraxisClient(properties, JSON);
  }

  private PraxisStreamBridge bridge(PraxisStreamStore store, DataSourceTransactionManager manager) {
    @SuppressWarnings("unchecked")
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    PraxisStreamBridge bridge = new PraxisStreamBridge(clients, store, mock(SimpMessagingTemplate.class), manager, JSON);
    bridge.setLeaseSeconds(1);
    return bridge;
  }

  @Test
  void aKilledBridgeResumesALocalProcessWithTheHostsExactEventSequence() throws Exception {
    killAndResume("local");
  }

  /** The same with the process placed on a remote worker registered at the host (Praxis #297). */
  @Test
  void aKilledBridgeResumesARemoteWorkerProcessWithTheHostsExactEventSequence() throws Exception {
    String executor = System.getenv("PRAXIS_IT_REMOTE_EXECUTOR");
    org.junit.jupiter.api.Assumptions.assumeTrue(executor != null && !executor.isBlank(), "no remote worker configured");
    killAndResume(executor);
  }

  private void killAndResume(String executorName) throws Exception {
    String python = System.getenv().getOrDefault("PRAXIS_IT_PYTHON", "/usr/bin/python3");
    String script = "import time\nfrom pathlib import Path\n"
        + "for step in range(3):\n    print('step', step, flush=True)\n    time.sleep(1)\n"
        + "Path('output').write_text('done')\n";
    ObjectNode spec = JSON.createObjectNode().put("objective", "Bridge a " + executorName + " run").put("executor", executorName);
    spec.putObject("inputs").putArray("argv").add(python).add("-c").add(script);
    spec.putObject("contract").putArray("required_outputs").add("output");
    spec.putObject("metadata").putObject("modulo").put("source", "modulo-it");
    String processId = client.submit(spec, "it-" + UUID.randomUUID(), "user-5").path("process_id").asText();

    JdbcTemplate jdbc = new JdbcTemplate(source);
    DataSourceTransactionManager manager = new DataSourceTransactionManager(source);
    PraxisStreamStore store = new PraxisStreamStore(jdbc, manager, new com.modulo.inbox.InboxCards(jdbc), new ObjectMapper());
    store.subscribe(5, processId, "user-5");
    PraxisStreamBridge first = bridge(store, manager);
    first.supervise();
    long deadline = System.nanoTime() + Duration.ofSeconds(30).toNanos();
    while (count(jdbc, processId) == 0) {
      if (System.nanoTime() > deadline) throw new AssertionError("no event bridged");
      Thread.sleep(20);
    }
    first.kill();                                          // mid-run, lease left to expire
    assertThat(state(jdbc, processId)).isEqualTo("active");

    PraxisStreamBridge restarted = bridge(store, manager);
    deadline = System.nanoTime() + Duration.ofSeconds(60).toNanos();
    while (!"finished".equals(state(jdbc, processId))) {
      if (System.nanoTime() > deadline) throw new AssertionError("bridge did not finish: " + state(jdbc, processId));
      restarted.supervise();
      Thread.sleep(200);
    }

    List<Long> expected = new ArrayList<>();
    try (PraxisClient.EventStream all = client.events(processId, 0, false, "user-5")) {
      Optional<PraxisClient.Event> next;
      while ((next = all.next()).isPresent()) expected.add(next.get().cursor());
    }
    List<Long> bridged = jdbc.queryForList(
        "SELECT cursor FROM praxis_stream_events WHERE owner_id=5 AND process_id=? ORDER BY cursor", Long.class, processId);
    assertThat(expected).isNotEmpty();
    assertThat(bridged).containsExactlyElementsOf(expected);   // nothing lost, nothing twice
    // The task really ran (in Bubblewrap, locally or on the worker): a sandbox that cannot start fails it.
    assertThat(client.inspect(processId, "user-5").path("state").asText()).isEqualTo("completed");
    if (!"local".equals(executorName)) {
      assertThat(jdbc.queryForList("SELECT event_type FROM praxis_stream_events WHERE process_id=?", String.class, processId))
          .contains("worker.placed");
    }
  }

  private static long count(JdbcTemplate jdbc, String processId) {
    return jdbc.queryForObject("SELECT count(*) FROM praxis_stream_events WHERE process_id=?", Long.class, processId);
  }

  private static String state(JdbcTemplate jdbc, String processId) {
    return jdbc.queryForObject("SELECT state FROM praxis_stream_cursors WHERE process_id=?", String.class, processId);
  }
}
