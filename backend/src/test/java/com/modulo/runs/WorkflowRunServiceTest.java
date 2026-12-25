package com.modulo.runs;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.util.*;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;

@Testcontainers
class WorkflowRunServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(
          org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16")
              .asCompatibleSubstituteFor("postgres"));

  static DriverManagerDataSource source;
  JdbcTemplate jdbc;
  WorkflowRunService runs;
  AuthenticatedUserService owner;

  @BeforeAll
  static void schema() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    try (var c = source.getConnection()) {
      c.createStatement().execute("CREATE TABLE users(id BIGINT PRIMARY KEY)");
      c.createStatement()
          .execute(
              "CREATE TABLE plugin_registry(id BIGSERIAL PRIMARY KEY,name TEXT UNIQUE,version"
                  + " TEXT,description TEXT,author TEXT,type TEXT,runtime TEXT,status TEXT,config"
                  + " JSONB,created_at TIMESTAMP DEFAULT NOW(),updated_at TIMESTAMP DEFAULT"
                  + " NOW())");
      c.createStatement()
          .execute(
              "CREATE TABLE plugin_execution_logs(id BIGSERIAL PRIMARY KEY,plugin_id"
                  + " BIGINT,execution_type TEXT,status TEXT,message TEXT,execution_time_ms"
                  + " BIGINT,created_at TIMESTAMP DEFAULT NOW())");
      c.createStatement()
          .execute(
              new String(
                  new ClassPathResource("db/postgresql/V7__Structured_workflow_runs.sql")
                      .getInputStream()
                      .readAllBytes(),
                  java.nio.charset.StandardCharsets.UTF_8));
      c.createStatement()
          .execute(
              new String(
                  new ClassPathResource("db/postgresql/V9__Workflow_recovery.sql")
                      .getInputStream()
                      .readAllBytes(),
                  java.nio.charset.StandardCharsets.UTF_8));
      c.createStatement()
          .execute(
              new String(
                  new ClassPathResource("db/postgresql/V10__Durable_workflow_scheduling.sql")
                      .getInputStream()
                      .readAllBytes(),
                  java.nio.charset.StandardCharsets.UTF_8));
      c.createStatement()
          .execute(
              "CREATE TABLE notifications(id BIGSERIAL PRIMARY KEY,user_id TEXT,type TEXT,message"
                  + " TEXT,is_read BOOLEAN,created_at TIMESTAMP)");
      c.createStatement()
          .execute(
              new String(
                  new ClassPathResource("db/postgresql/V11__Workflow_operations.sql")
                      .getInputStream()
                      .readAllBytes(),
                  java.nio.charset.StandardCharsets.UTF_8));
      c.createStatement()
          .execute(
              new String(
                  new ClassPathResource("db/postgresql/V12__Human_approval_runtime.sql")
                      .getInputStream()
                      .readAllBytes(),
                  java.nio.charset.StandardCharsets.UTF_8));
      c.createStatement()
          .execute(
              new String(
                  new ClassPathResource("db/postgresql/V13__Approval_decision_signatures.sql")
                      .getInputStream()
                      .readAllBytes(),
                  java.nio.charset.StandardCharsets.UTF_8));
      c.createStatement()
          .execute(
              "ALTER TABLE workflow_steps ADD COLUMN duration_ms BIGINT CHECK(duration_ms>=0)");
    }
  }

  @BeforeEach
  void setup() {
    jdbc = new JdbcTemplate(source);
    jdbc.execute("TRUNCATE users,plugin_registry,plugin_execution_logs CASCADE");
    jdbc.update("INSERT INTO users VALUES (1),(2)");
    var users = mock(UserRepository.class);
    var user = new User();
    user.setId(1L);
    user.setUsername("alice");
    when(users.findById(1L)).thenReturn(Optional.of(user));
    runs = new WorkflowRunService(jdbc, new DataSourceTransactionManager(source), users);
    owner = mock(AuthenticatedUserService.class);
    when(owner.requireUserId()).thenReturn(1L);
  }

  long registerPolicy(long ownerId, String name) {
    return jdbc.queryForObject(
        "INSERT INTO plugin_registry(name,owner_id,blueprint_name,version,description,author,type,runtime,status,config)"
            + " VALUES (?,?,?,'1','','1','INTERNAL','BLUEPRINT','ACTIVE','{\"irVersion\":1,\"nodes\":[],\"edges\":[]}'::jsonb)"
            + " RETURNING id",
        Long.class,
        "blueprint." + UUID.randomUUID(),
        ownerId,
        name);
  }

  WorkflowRunService.Lease create(long id, String event) {
    return runs.create(id, 1, "1", "a".repeat(64), "trigger", "trigger.manual", event);
  }

  @Test
  void executionQueriesFilterAndDenyOtherOwners() {
    long id = registerPolicy(1L, "daily");
    var lease = create(id, "event");
    runs.begin(lease);
    var step = runs.startStep(lease, 1, "node", "logic.branch", Map.of("token", "NEVER"));
    runs.finishStep(lease, step, "SUCCEEDED", Map.of(), null, 12L);
    runs.transition(lease, "RUNNING", "SUCCEEDED", null);
    var controller = new WorkflowQueryController(jdbc, owner);
    assertEquals(
        1L, controller.list("daily", "SUCCEEDED", id, "trigger.manual", null, null, 0, 0, 25).get("total"));
    assertEquals(
        0L, controller.list("daily", "FAILED", null, "", null, null, 0, 0, 25).get("total"));
    assertEquals(1L, controller.detail(lease.id(), 0).get("stepTotal"));
    assertEquals(List.of("node"), controller.detail(lease.id(), 0).get("nodeIds"));
    when(owner.requireUserId()).thenReturn(2L);
    assertEquals(0L, controller.list("", "", null, "", null, null, 0, 0, 25).get("total"));
    assertThrows(ResponseStatusException.class, () -> controller.detail(lease.id(), 0));
    assertThrows(
        ResponseStatusException.class, () -> controller.list("", "", null, "", null, null, 0, -1, 25));
  }

  @Test
  void cancellationStopsAtBoundaryAndWinsCompletionRace() {
    var lease = create(registerPolicy(1L, "cancel"), "event");
    runs.begin(lease);
    var step = runs.startStep(lease, 1, "write", "action.approval.request", Map.of());
    runs.requestCancellation(lease.id(), 1);
    runs.finishStep(lease, step, "SUCCEEDED", Map.of(), null, 10L);
    assertThrows(WorkflowCancelledException.class, () -> runs.checkCancellation(lease));
    runs.transition(lease, "RUNNING", "SUCCEEDED", null);
    assertEquals(
        "CANCELLED",
        jdbc.queryForObject("SELECT state FROM workflow_runs WHERE id=?", String.class, lease.id()));
    assertEquals(
        1L,
        jdbc.queryForObject(
            "SELECT cancelled_by FROM workflow_runs WHERE id=?", Long.class, lease.id()));
    assertThrows(ResponseStatusException.class, () -> runs.requestCancellation(lease.id(), 2));
  }

  @Test
  void retryRequiresConsentPreservesLineageAndDeduplicatesRequests() {
    var original = create(registerPolicy(1L, "retry"), "event");
    runs.begin(original);
    var step = runs.startStep(original, 1, "write", "action.approval.request", Map.of());
    runs.finishStep(original, step, "SUCCEEDED", Map.of(), null);
    runs.transition(original, "RUNNING", "FAILED", "NODE_FAILURE");
    UUID request = UUID.randomUUID();
    assertThrows(
        ResponseStatusException.class, () -> runs.createRetry(original.id(), 1, request, 0, false));
    var retry = runs.createRetry(original.id(), 1, request, 0, true);
    assertTrue(retry.created());
    assertEquals(retry.id(), runs.createRetry(original.id(), 1, request, 0, true).id());
    assertEquals(
        original.id(),
        jdbc.queryForObject(
            "SELECT parent_run_id FROM workflow_runs WHERE id=?", UUID.class, retry.id()));
    assertEquals(
        2,
        jdbc.queryForObject(
            "SELECT attempt FROM workflow_runs WHERE id=?", Integer.class, retry.id()));
    assertEquals(
        "FAILED",
        jdbc.queryForObject(
            "SELECT state FROM workflow_runs WHERE id=?", String.class, original.id()));
    assertThrows(
        ResponseStatusException.class,
        () -> runs.createRetry(original.id(), 2, UUID.randomUUID(), 0, true));
  }

  @Test
  void duplicateTriggerCreatesExactlyOneRunUnderConcurrency() throws Exception {
    long id = registerPolicy(1L, "same");
    var pool = Executors.newFixedThreadPool(4);
    try {
      var jobs = new ArrayList<Future<WorkflowRunService.Lease>>();
      for (int i = 0; i < 8; i++) jobs.add(pool.submit(() -> create(id, "event")));
      var leases = new ArrayList<WorkflowRunService.Lease>();
      for (var job : jobs) leases.add(job.get(10, TimeUnit.SECONDS));
      assertEquals(1, leases.stream().filter(WorkflowRunService.Lease::created).count());
      assertEquals(1, leases.stream().map(WorkflowRunService.Lease::id).distinct().count());
      assertEquals(1L, jdbc.queryForObject("SELECT count(*) FROM workflow_runs", Long.class));
    } finally {
      pool.shutdownNow();
    }
  }

  @Test
  void orderedStepsHaveBoundedMetadataAndTerminalStatesCannotRegress() {
    var lease = create(registerPolicy(1L, "ordered"), "event");
    runs.begin(lease);
    var first =
        runs.startStep(
            lease,
            1,
            "trigger",
            "trigger.manual",
            Map.of("token", "NEVER-STORE-THIS", "note", Map.of("content", "PRIVATE-CONTENT")));
    runs.finishStep(lease, first, "SUCCEEDED", Map.of("output", "PRIVATE-OUTPUT"), null);
    var second = runs.startStep(lease, 2, "action", "logic.branch", Map.of());
    runs.finishStep(lease, second, "FAILED", Map.of(), "NODE_FAILURE");
    runs.transition(lease, "RUNNING", "FAILED", "NODE_FAILURE");
    assertEquals(
        List.of(1, 2),
        jdbc.queryForList("SELECT sequence FROM workflow_steps ORDER BY sequence", Integer.class));
    String metadata =
        jdbc.queryForObject(
            "SELECT input_metadata::text || output_metadata::text FROM workflow_steps WHERE id=?",
            String.class,
            first);
    assertFalse(metadata.contains("NEVER"));
    assertFalse(metadata.contains("PRIVATE"));
    assertTrue(metadata.contains("fields"));
    assertThrows(Exception.class, () -> runs.transition(lease, "FAILED", "RUNNING", null));
    assertEquals(
        "FAILED",
        jdbc.queryForObject(
            "SELECT state FROM workflow_runs WHERE id=?", String.class, lease.id()));
    assertThrows(
        Exception.class,
        () ->
            jdbc.update(
                "UPDATE workflow_steps SET input_metadata=CAST(? AS jsonb) WHERE id=?",
                "{\"huge\":\"" + "x".repeat(5000) + "\"}",
                first));
  }

  @Test
  void waitingAndRetryAttemptsPreserveOrderedStepHistory() {
    var lease = create(registerPolicy(1L, "retry-history"), "event");
    runs.begin(lease);
    var first = runs.startStep(lease, 1, "node", "action.approval.request", Map.of());
    runs.finishStep(lease, first, "RETRY_WAIT", Map.of(), "TRANSIENT");
    runs.transition(lease, "RUNNING", "RETRY_WAIT", "TRANSIENT");
    runs.transition(lease, "RETRY_WAIT", "RUNNING", null);
    var retry = runs.startStep(lease, 1, "node", "action.approval.request", Map.of());
    runs.finishStep(lease, retry, "SUCCEEDED", Map.of(), null);
    runs.transition(lease, "RUNNING", "WAITING", null);
    runs.transition(lease, "WAITING", "RUNNING", null);
    runs.transition(lease, "RUNNING", "SUCCEEDED", null);
    assertEquals(
        List.of(1, 2),
        jdbc.queryForList("SELECT attempt FROM workflow_steps ORDER BY attempt", Integer.class));
    assertEquals(2, jdbc.queryForObject("SELECT attempt FROM workflow_runs", Integer.class));
  }

  @Test
  void ownerIsolationDeniesCreatingRunForAnotherOwnersPolicy() {
    long alice = registerPolicy(1L, "shared-name");
    assertThrows(
        ResponseStatusException.class,
        () -> runs.create(alice, 2, "1", "a".repeat(64), "trigger", "trigger.manual", "forged"));
  }

  @Test
  void retentionCascadesStepsButKeepsWaitingRunsAndLegacyLogs() {
    long policyId = registerPolicy(1L, "retention");
    var lease = create(policyId, "done");
    runs.begin(lease);
    var step = runs.startStep(lease, 1, "node", "logic.branch", Map.of());
    runs.finishStep(lease, step, "SUCCEEDED", Map.of(), null);
    runs.transition(lease, "RUNNING", "SUCCEEDED", null);
    var waiting = create(policyId, "wait");
    runs.begin(waiting);
    runs.transition(waiting, "RUNNING", "WAITING", null);
    jdbc.update("UPDATE workflow_runs SET retain_until=CURRENT_TIMESTAMP - interval '1 day'");
    jdbc.update(
        "INSERT INTO plugin_execution_logs(plugin_id,message) VALUES (?,'legacy')", policyId);
    assertEquals(1, runs.pruneExpired());
    assertEquals(0L, jdbc.queryForObject("SELECT count(*) FROM workflow_steps", Long.class));
    assertEquals(1L, jdbc.queryForObject("SELECT count(*) FROM workflow_runs", Long.class));
    assertEquals(1L, jdbc.queryForObject("SELECT count(*) FROM plugin_execution_logs", Long.class));
    jdbc.update("DELETE FROM plugin_registry WHERE id=?", policyId);
    assertNull(jdbc.queryForObject("SELECT blueprint_id FROM workflow_runs", Long.class));
    jdbc.update("DELETE FROM users WHERE id=1");
    assertEquals(0L, jdbc.queryForObject("SELECT count(*) FROM workflow_runs", Long.class));
  }

  @Test
  void executionIdentityIsRestoredEvenWhenAnActionFails() {
    var lease = create(registerPolicy(1L, "identity"), "event");
    var original = SecurityContextHolder.getContext();
    assertThrows(
        IllegalStateException.class,
        () ->
            runs.asOwner(
                lease,
                () -> {
                  assertEquals(
                      "alice", SecurityContextHolder.getContext().getAuthentication().getName());
                  throw new IllegalStateException();
                }));
    assertSame(original, SecurityContextHolder.getContext());
  }
}
