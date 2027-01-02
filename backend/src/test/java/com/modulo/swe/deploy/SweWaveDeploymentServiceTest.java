package com.modulo.swe.deploy;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.reset;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisProperties;
import com.modulo.integrations.praxis.PraxisRuns;
import com.modulo.integrations.praxis.PraxisSubmissions;
import com.modulo.swe.SweGitHub;
import com.modulo.swe.SweGovernanceService;
import com.modulo.swe.SweProblem;
import com.modulo.swe.deploy.SweWaveDeploymentService.LaunchRequest;
import com.modulo.swe.deploy.SweWaveDeploymentService.PreflightRequest;
import com.modulo.swe.deploy.SweWaveDeploymentService.SteerRequest;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicReference;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/**
 * Sabotage gates SAB-DEPLOY-02 through SAB-DEPLOY-05 against real PostgreSQL + Flyway V65.
 */
@Testcontainers
class SweWaveDeploymentServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final String REPO = "KrasForge/Example";
  private static final String ENG = "internal_eng";
  private static final String AIRGAP = "engagement_airgap";
  private static DriverManagerDataSource source;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final Map<String, String> answers = new ConcurrentHashMap<>();
  private final Map<String, String> files = new ConcurrentHashMap<>();
  private final AtomicReference<JsonNode> quotaSnapshot = new AtomicReference<>();
  private HttpServer server;
  private SweGovernanceService governance;
  private SweWaveDeploymentService deploy;

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
  }

  @BeforeEach
  void start() throws Exception {
    jdbc.update("delete from swe_deployment_cells");
    jdbc.update("delete from swe_deployment_runs");
    jdbc.update("delete from swe_wbs_packages");
    jdbc.update("delete from inbox_decision_ledger");
    answers.clear();
    files.clear();
    quotaSnapshot.set(null);

    answers.put("/repos/" + REPO + "/commits?per_page=1", "[{\"sha\":\"aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa\"}]");
    files.put("src/a/one.ts", "export const one = 1;\n");
    files.put("src/b/two.ts", "export const two = 2;\n");

    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", exchange -> {
      String path = exchange.getRequestURI().toString();
      byte[] body = path.contains("/zip/") ? zip() : answers.getOrDefault(path, "").getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(body.length == 0 ? 404 : 200, body.length == 0 ? -1 : body.length);
      if (body.length > 0) exchange.getResponseBody().write(body);
      exchange.close();
    });
    server.start();
    String at = "http://127.0.0.1:" + server.getAddress().getPort();
    SweGitHub github = new SweGitHub(at, at, json);
    var tx = new DataSourceTransactionManager(source);
    governance = new SweGovernanceService(jdbc, tx, github, json);
    deploy = new SweWaveDeploymentService(jdbc, tx, github, json, null, ignored -> quotaSnapshot.get());
  }

  @AfterEach
  void stop() {
    server.stop(0);
  }

  private byte[] zip() {
    var bytes = new ByteArrayOutputStream();
    try (var zip = new ZipOutputStream(bytes)) {
      for (var file : files.entrySet()) {
        zip.putNextEntry(new ZipEntry("Example-x/" + file.getKey()));
        zip.write(file.getValue().getBytes(StandardCharsets.UTF_8));
      }
    } catch (java.io.IOException impossible) {
      throw new IllegalStateException(impossible);
    }
    return bytes.toByteArray();
  }

  private UUID savePkg(String enclave, String code, String title, String component, int hill, boolean withEars) {
    UUID id = UUID.randomUUID();
    ObjectNode body = json.createObjectNode()
        .put("wbs_code", code)
        .put("title", title)
        .put("pbs_component_ref", component)
        .put("hill_position_pct", hill);
    if (withEars) {
      body.putArray("acceptance_ears_json").addObject()
          .put("id", "REQ-001")
          .put("text", "WHEN triggered, the system SHALL complete " + title + ".");
    }
    governance.savePackage(1L, enclave, REPO, id, body);
    return id;
  }

  /** SAB-DEPLOY-02: Uphill (< 50%), missing EARS, and DSM-cyclic packages are blocked with 422. */
  @Test
  void sabDeploy02BlocksUphillAndCyclicPackages() {
    // Introduce a 2-way DSM cycle between src/a/ and src/b/
    files.put("src/a/one.ts", "import { two } from '../b/two';\nexport const one = two;\n");
    files.put("src/b/two.ts", "import { one } from '../a/one';\nexport const two = one;\n");

    UUID uphillId = savePkg(ENG, "1.1", "Uphill task", "src/c/", 35, true);
    UUID noEarsId = savePkg(ENG, "1.2", "No EARS task", "src/d/", 35, false);
    UUID cyclicId = savePkg(ENG, "1.3", "Cyclic module task", "src/a/one.ts", 65, true);

    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    assertThat(pre.path("ready_count").asInt()).isEqualTo(0);
    assertThat(pre.path("blocked_count").asInt()).isEqualTo(3);

    assertThatThrownBy(() -> deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(uphillId.toString(), noEarsId.toString(), cyclicId.toString()),
        4, pre.path("capsule_sha256").asText(), pre.path("base_commit_sha").asText(),
        "auto", "manual_gate", null)))
        .isInstanceOf(SweProblem.class)
        .satisfies(err -> {
          SweProblem p = (SweProblem) err;
          assertThat(p.status()).isEqualTo(422);
          assertThat(p.getMessage()).isEqualTo("UPHILL_OR_CYCLIC_PACKAGE_BLOCKED");
        });
  }

  /** SAB-DEPLOY-03: Overlapping predicted file touch-sets partition into Wave 0 + stacked Wave 1. */
  @Test
  void sabDeploy03PartitionsOverlappingWriteSetsIntoStackedWaves() {
    savePkg(ENG, "2.1", "First touch", "src/a/one.ts", 70, true);
    savePkg(ENG, "2.2", "Second overlapping touch", "src/a/one.ts", 70, true);
    savePkg(ENG, "2.3", "Disjoint touch", "src/b/two.ts", 70, true);

    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    assertThat(pre.path("ready_count").asInt()).isEqualTo(3);
    assertThat(pre.path("waves").size()).isEqualTo(2);
    assertThat(pre.path("waves").get(0).path("cells").size()).isEqualTo(2);
    assertThat(pre.path("waves").get(1).path("cells").size()).isEqualTo(1);
    JsonNode wave1Cell = pre.path("waves").get(1).path("cells").get(0);
    assertThat(wave1Cell.path("worktree_branch").asText()).startsWith("stack/");
    assertThat(wave1Cell.path("parent_branch").asText()).startsWith("agent/");
  }

  /** SAB-DEPLOY-04: Modifying a package after preflight fails launch with 409 ArtifactDrift; fresh digest signs & launches. */
  @Test
  void sabDeploy04RejectsArtifactDriftAndRecordsSignedReceiptOnMatch() {
    UUID pkgId = savePkg(ENG, "3.1", "Initial title", "src/a/one.ts", 70, true);
    JsonNode pre1 = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));

    // Mutate package after preflight
    governance.savePackage(1L, ENG, REPO, pkgId, json.createObjectNode().put("title", "Edited after preflight"));

    assertThatThrownBy(() -> deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(pkgId.toString()), 4,
        pre1.path("capsule_sha256").asText(), pre1.path("base_commit_sha").asText(),
        "auto", "manual_gate", "go")))
        .isInstanceOf(SweProblem.class)
        .satisfies(err -> {
          SweProblem p = (SweProblem) err;
          assertThat(p.status()).isEqualTo(409);
          assertThat(p.getMessage()).isEqualTo("ArtifactDrift");
        });

    // Fresh preflight matches and launches cleanly with signed ledger receipt
    JsonNode pre2 = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    JsonNode run = deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(pkgId.toString()), 4,
        pre2.path("capsule_sha256").asText(), pre2.path("base_commit_sha").asText(),
        "auto", "manual_gate", "approved"));

    assertThat(run.path("status").asText()).isEqualTo("running");
    assertThat(run.path("approval_receipt_id").asText()).startsWith("swe-deploy-");
    assertThat(run.path("cells").size()).isEqualTo(1);
    assertThat(run.path("cells").get(0).path("status").asText()).isEqualTo("running");

    Integer ledgerCount = jdbc.queryForObject(
        "select count(*) from inbox_decision_ledger where receipt_id=?",
        Integer.class, run.path("approval_receipt_id").asText());
    assertThat(ledgerCount).isEqualTo(1);

    // Steering and wave advancement work cleanly
    UUID depId = UUID.fromString(run.path("deployment_id").asText());
    UUID cellId = UUID.fromString(run.path("cells").get(0).path("cell_id").asText());
    JsonNode steered = deploy.steerCell(1L, null, depId, cellId, new SteerRequest(ENG, "pause", "Hold for review"));
    assertThat(steered.path("status").asText()).isEqualTo("paused");
    assertThat(steered.path("cells").get(0).path("steering_notes_json").size()).isEqualTo(1);
  }

  /** SAB-DEPLOY-05: TLP:RED rejects cloud pools with 403 CUSTODY_EGRESS_DENIED; internal_eng <= 20% parks cells as quota_parked. */
  @Test
  void sabDeploy05EnforcesCustodyFirewallAndQuotaFloor() throws Exception {
    UUID airgapPkg = savePkg(AIRGAP, "4.1", "Airgap task", "src/a/one.ts", 70, true);
    JsonNode airgapPre = deploy.preflight(1L, null, new PreflightRequest(AIRGAP, REPO, null, null, 4));
    assertThat(airgapPre.path("cloud_pools_locked").asBoolean()).isTrue();
    assertThat(airgapPre.path("recommended_pool").asText()).isEqualTo("local_llama");

    assertThatThrownBy(() -> deploy.launch(1L, null, new LaunchRequest(
        AIRGAP, REPO, null, List.of(airgapPkg.toString()), 4,
        airgapPre.path("capsule_sha256").asText(), airgapPre.path("base_commit_sha").asText(),
        "claude", "manual_gate", null)))
        .isInstanceOf(SweProblem.class)
        .satisfies(err -> {
          SweProblem p = (SweProblem) err;
          assertThat(p.status()).isEqualTo(403);
          assertThat(p.getMessage()).isEqualTo("CUSTODY_EGRESS_DENIED");
        });

    // internal_eng with 19% cloud quota remaining transitions Wave 0 cells to quota_parked
    quotaSnapshot.set(json.readTree("{\"pools\":[{\"id\":\"claude\",\"remaining_pct\":19},{\"id\":\"codex\",\"remaining_pct\":15}]}"));
    UUID engPkg = savePkg(ENG, "4.2", "Cloud task", "src/b/two.ts", 70, true);
    JsonNode engPre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    assertThat(engPre.path("quota_parked_expected").asBoolean()).isTrue();

    JsonNode parkedRun = deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(engPkg.toString()), 4,
        engPre.path("capsule_sha256").asText(), engPre.path("base_commit_sha").asText(),
        "auto", "manual_gate", null, 15, Boolean.TRUE));
    assertThat(parkedRun.path("status").asText()).isEqualTo("quota_parked");
    assertThat(parkedRun.path("max_turns").asInt()).isEqualTo(15);
    assertThat(parkedRun.path("run_basanos_reaudit").asBoolean()).isTrue();
    assertThat(parkedRun.path("cells").get(0).path("status").asText()).isEqualTo("quota_parked");
    assertThat(parkedRun.path("cells").get(0).path("parked_until_utc").asText()).isNotBlank();
  }

  /** Verifies abort_and_bundle returns WBS package to ready, and inline #048 arbitration signs and merges. */
  @Test
  void steerAbortReturnsReadyAndArbitrationSigns048Receipt() {
    UUID pkgAbort = savePkg(ENG, "5.1", "Abortable cell", "src/a/one.ts", 70, true);
    UUID pkgMerge = savePkg(ENG, "5.2", "Arbitrated cell", "src/b/two.ts", 70, true);

    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    JsonNode run = deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(pkgAbort.toString(), pkgMerge.toString()), 4,
        pre.path("capsule_sha256").asText(), pre.path("base_commit_sha").asText(),
        "auto", "manual_gate", "go", 12, Boolean.TRUE));

    UUID depId = UUID.fromString(run.path("deployment_id").asText());
    UUID abortCellId = null;
    UUID mergeCellId = null;
    for (JsonNode c : run.path("cells")) {
      if (pkgAbort.toString().equals(c.path("package_id").asText())) abortCellId = UUID.fromString(c.path("cell_id").asText());
      if (pkgMerge.toString().equals(c.path("package_id").asText())) mergeCellId = UUID.fromString(c.path("cell_id").asText());
    }
    assertThat(abortCellId).isNotNull();
    assertThat(mergeCellId).isNotNull();

    // Abort returns WBS package to ready
    deploy.steerCell(1L, null, depId, abortCellId, new SteerRequest(ENG, "abort_and_bundle", "Cancel cell"));
    String abortPkgStatus = jdbc.queryForObject(
        "select status from swe_wbs_packages where package_id=?", String.class, pkgAbort);
    assertThat(abortPkgStatus).isEqualTo("ready");

    // Request changes resumes cell to running with line-anchored note
    JsonNode rev = deploy.steerCell(1L, null, depId, mergeCellId,
        new SteerRequest(ENG, "request_changes", "src/b/two.ts:4 — use UnixStream"));
    JsonNode mergeCell = null;
    for (JsonNode c : rev.path("cells")) {
      if (mergeCellId.toString().equals(c.path("cell_id").asText())) mergeCell = c;
    }
    assertThat(mergeCell.path("status").asText()).isEqualTo("running");

    // Inline #048 arbitration signs receipt, merges cell & WBS package, completes run
    JsonNode signed = deploy.steerCell(1L, null, depId, mergeCellId,
        new SteerRequest(ENG, "sign_arbitration", "Verified mutants >= 85%"));
    assertThat(signed.path("status").asText()).isEqualTo("completed");
    String mergePkgStatus = jdbc.queryForObject(
        "select status from swe_wbs_packages where package_id=?", String.class, pkgMerge);
    assertThat(mergePkgStatus).isEqualTo("merged");
    Integer arbReceipts = jdbc.queryForObject(
        "select count(*) from inbox_decision_ledger where gate_plugin_id='swe.diff_arbitrator_048'",
        Integer.class);
    assertThat(arbReceipts).isEqualTo(1);
  }

  /** Verifies harness ProcessSpec validity (no invalid schema field, harness executor, enclave capabilities) and finish hook. */
  @Test
  void buildsValidHarnessSpecEnforcesRedCustodyAndTransitionsOnFinishHook() {
    PraxisProperties props = new PraxisProperties();
    props.setTaskNetwork(true);
    props.setTaskSecrets(List.of("github/agent"));
    props.setTaskTools(List.of("server/server_status"));
    props.setTaskHint("Clone from GitHub and push to agent/...");
    var tx = new DataSourceTransactionManager(source);
    SweWaveDeploymentService svcWithProps = new SweWaveDeploymentService(
        jdbc, tx, new SweGitHub("http://127.0.0.1:" + server.getAddress().getPort(),
            "http://127.0.0.1:" + server.getAddress().getPort(), json),
        json, null, props, ignored -> null);

    UUID pkgId = savePkg(ENG, "6.1", "Harness dispatch test", "src/a/one.ts", 70, true);
    var cell = new SweWavePartitioner.PlannedCell(
        pkgId.toString(), "6.1", "Harness dispatch test", 0, 20.0, false,
        "src/a/one.ts", List.of("src/a/one.ts"), "agent/wbs-6-1", "main", List.of(), List.of());

    JsonNode pkgRow = governance.board(1L, ENG, REPO).path("packages").get(0);
    ObjectNode engSpec = svcWithProps.buildPraxisCellSpec(ENG, REPO, "gemini", 12, cell, pkgRow);
    assertThat(engSpec.has("schema")).isFalse();
    assertThat(engSpec.path("executor").asText()).isEqualTo("harness");
    assertThat(engSpec.path("metadata").path("harness").path("enclave").asText()).isEqualTo(ENG);
    assertThat(engSpec.path("metadata").path("harness").path("pool").asText()).isEqualTo("ultra_gemini");
    ObjectNode autoSpec = svcWithProps.buildPraxisCellSpec(ENG, REPO, "auto", 12, cell, pkgRow);
    assertThat(autoSpec.path("metadata").path("harness").has("pool")).isFalse();
    assertThat(engSpec.path("inputs").path("spec").asText()).contains("REQ-001");
    assertThat(engSpec.path("inputs").path("access").asText()).contains("Clone from GitHub");
    assertThat(engSpec.path("capabilities").size()).isEqualTo(3);

    // TLP:RED enclave grants zero network/secret capabilities (DEPLOY-INV-05)
    ObjectNode redSpec = svcWithProps.buildPraxisCellSpec(AIRGAP, REPO, "local_llama", 12, cell, pkgRow);
    assertThat(redSpec.path("capabilities").isMissingNode() || redSpec.path("capabilities").isEmpty()).isTrue();
    assertThat(redSpec.path("inputs").has("access")).isFalse();

    // SweWaveCellFinishHook transitions completed cell -> pr_ready and WBS package -> arbitration with PR #
    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, List.of(pkgId.toString()), 4));
    JsonNode run = deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(pkgId.toString()), 4,
        pre.path("capsule_sha256").asText(), pre.path("base_commit_sha").asText(),
        "gemini", "manual_gate", null));
    String depId = run.path("deployment_id").asText();
    String cellId = run.path("cells").get(0).path("cell_id").asText();

    PraxisSubmissions subs = new PraxisSubmissions(jdbc);
    String procId = "proc-wave-cell-61";
    subs.record(1L, procId, "swe-wave:" + depId + ":" + cellId + ":r1", "Implement WBS 6.1", "harness", false);
    SweWaveCellFinishHook hook = new SweWaveCellFinishHook(subs, jdbc, tx, json);
    ObjectNode completed = json.createObjectNode();
    completed.put("state", "completed");
    completed.putObject("metadata").putObject("harness").put("enclave", ENG);
    completed.putObject("result").putObject("outcome")
        .put("stdout", "Opened https://github.com/KrasForge/Example/pull/245 — diff mutants: 91.5% killed.");

    hook.onFinished(1L, procId, completed);

    String cellStatus = jdbc.queryForObject(
        "select status from swe_deployment_cells where cell_id=?", String.class, UUID.fromString(cellId));
    Integer prNum = jdbc.queryForObject(
        "select pr_number from swe_deployment_cells where cell_id=?", Integer.class, UUID.fromString(cellId));
    String pkgStatus = jdbc.queryForObject(
        "select status from swe_wbs_packages where package_id=?", String.class, pkgId);
    assertThat(cellStatus).isEqualTo("pr_ready");
    assertThat(prNum).isEqualTo(245);
    assertThat(pkgStatus).isEqualTo("arbitration");
  }

  /** A process that fails must not leave its cell "running" for ever, and a retry that completes has to count. */
  @Test
  void aFailedCellShowsAsFailedAndARetryCanStillFinishIt() {
    var tx = new DataSourceTransactionManager(source);
    UUID pkgId = savePkg(ENG, "6.2", "Failed and retried", "src/a/one.ts", 70, true);
    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, List.of(pkgId.toString()), 4));
    JsonNode run = deploy.launch(1L, null, new LaunchRequest(
        ENG, REPO, null, List.of(pkgId.toString()), 4,
        pre.path("capsule_sha256").asText(), pre.path("base_commit_sha").asText(), "gemini", "manual_gate", null));
    UUID depId = UUID.fromString(run.path("deployment_id").asText());
    UUID cellId = UUID.fromString(run.path("cells").get(0).path("cell_id").asText());
    String procId = "proc-wave-cell-62";
    PraxisSubmissions subs = new PraxisSubmissions(jdbc);
    subs.record(1L, procId, "swe-wave:" + depId + ":" + cellId, "Implement WBS 6.2", "harness", false);
    subs.record(1L, "proc-older", "swe-wave:" + depId + ":" + cellId + ":r1", "Implement WBS 6.2", "harness", false);
    jdbc.update("update swe_deployment_cells set status='running', praxis_process_id=? where cell_id=?", procId, cellId);
    SweWaveCellFinishHook hook = new SweWaveCellFinishHook(subs, jdbc, tx, json);
    ObjectNode failed = json.createObjectNode().put("state", "failed");
    failed.putObject("result").putObject("outcome").put("reason", "harness_model_error");

    hook.onFailed(1L, "proc-older", failed);          // a process the cell no longer follows says nothing about it
    assertThat(cellStatus(cellId)).isEqualTo("running");

    hook.onFailed(1L, procId, failed);
    assertThat(cellStatus(cellId)).isEqualTo("failed");
    assertThat(runStatus(depId)).isEqualTo("paused");
    assertThat(jdbc.queryForObject("select steering_notes_json->-1->>'note' from swe_deployment_cells where cell_id=?",
        String.class, cellId)).isEqualTo("harness_model_error");

    PraxisRuns praxis = mock(PraxisRuns.class);
    var user = PraxisIdentity.of(1L);
    when(praxis.configured()).thenReturn(true);
    when(praxis.inspect(procId, user)).thenReturn(json.createObjectNode().put("attempt_id", "a-1").put("state", "failed"));
    SweWaveDeploymentService live = new SweWaveDeploymentService(jdbc, tx, null, json, praxis, ignored -> null);
    when(praxis.control(procId, "a-1", "retry", user)).thenThrow(new IllegalStateException("retry_exhausted"));
    live.steerCell(1L, user, depId, cellId, new SteerRequest(ENG, "retry_verify", "again"));
    assertThat(cellStatus(cellId)).isEqualTo("failed");    // Praxis refused: nothing runs

    reset(praxis);
    when(praxis.configured()).thenReturn(true);
    when(praxis.inspect(procId, user)).thenReturn(json.createObjectNode().put("attempt_id", "a-1").put("state", "failed"));
    live.steerCell(1L, user, depId, cellId, new SteerRequest(ENG, "retry_verify", "again"));
    verify(praxis).control(procId, "a-1", "retry", user);
    assertThat(cellStatus(cellId)).isEqualTo("verifying");
    assertThat(runStatus(depId)).isEqualTo("running");

    ObjectNode completed = json.createObjectNode().put("state", "completed");
    completed.putObject("result").putObject("outcome").put("stdout", "https://github.com/KrasForge/Example/pull/246");
    hook.onFinished(1L, procId, completed);
    assertThat(cellStatus(cellId)).isEqualTo("pr_ready");
    hook.onFailed(1L, procId, failed);                // too late: the cell has its pull request
    assertThat(cellStatus(cellId)).isEqualTo("pr_ready");
  }

  /** One automatic run through every stall it has to get over without a click, up to its end. */
  @Test
  void anAutomaticRunRepairsItselfUntilItIsFinished() {
    PraxisRuns praxis = mock(PraxisRuns.class);
    SweWaveDeploymentService live = live(praxis);
    savePkg(ENG, "8.1", "Repairs itself", "src/a/one.ts", 70, true);
    UUID run = launch("auto_on_green");
    UUID cell = jdbc.queryForObject("select cell_id from swe_deployment_cells where deployment_id=?", UUID.class, run);
    var user = PraxisIdentity.of(1L);
    PraxisSubmissions subs = new PraxisSubmissions(jdbc);
    for (String id : List.of("p-auto-1", "p-auto-2", "p-auto-3")) subs.record(1L, id, "swe-wave:" + run + ":" + cell + ":" + id, "x", "harness", false);
    when(praxis.start(any(), anyString(), eq(user))).thenReturn(process("p-auto-1", ""), process("p-auto-2", ""), process("p-auto-3", ""));

    // It never started.
    live.advanceFinishedWaves();
    assertThat(processOf(cell)).as("a dispatch may still be under way").isNull();
    age(cell, 6);
    live.advanceFinishedWaves();
    assertThat(processOf(cell)).isEqualTo("p-auto-1");

    // It failed while nobody listened; Praxis retries it, after a pause.
    when(praxis.inspect("p-auto-1", user)).thenReturn(process("p-auto-1", "failed"));
    age(cell, 1);
    live.advanceFinishedWaves();
    assertThat(cellStatus(cell)).isEqualTo("failed");
    live.advanceFinishedWaves();
    verify(praxis, never()).control(any(), any(), any(), any());
    age(cell, 6);
    live.advanceFinishedWaves();
    verify(praxis).control("p-auto-1", "a-1", "retry", user);
    assertThat(cellStatus(cell)).isEqualTo("running");
    assertThat(runStatus(run)).isEqualTo("running");

    // It failed again and Praxis refuses: a new process.
    when(praxis.control("p-auto-1", "a-1", "retry", user)).thenThrow(new PraxisException(409, "control_rejected"));
    age(cell, 1);
    live.advanceFinishedWaves();
    age(cell, 16);
    live.advanceFinishedWaves();
    assertThat(processOf(cell)).isEqualTo("p-auto-2");

    // Done, but without a pull request: once more.
    when(praxis.inspect("p-auto-2", user)).thenReturn(process("p-auto-2", "completed"));
    age(cell, 1);
    live.advanceFinishedWaves();
    assertThat(cellStatus(cell)).isEqualTo("pr_ready");
    String branch = jdbc.queryForObject("select worktree_branch from swe_deployment_cells where cell_id=?", String.class, cell);
    answers.put("/repos/" + REPO + "/pulls?state=all&sort=created&direction=desc&per_page=10&head="
        + java.net.URLEncoder.encode("KrasForge:" + SweWaveDeploymentService.pushedBranch(branch), StandardCharsets.UTF_8), "[]");
    age(cell, 11);
    live.advanceFinishedWaves();
    assertThat(cellStatus(cell)).isEqualTo("failed");
    age(cell, 31);
    live.advanceFinishedWaves();
    assertThat(processOf(cell)).isEqualTo("p-auto-3");

    // The completion is missed as well, and it was the last wave.
    ObjectNode done = process("p-auto-3", "completed");
    done.putObject("result").putObject("outcome").put("stdout", "https://github.com/KrasForge/Example/pull/301");
    when(praxis.inspect("p-auto-3", user)).thenReturn(done);
    age(cell, 1);
    live.advanceFinishedWaves();
    assertThat(cellStatus(cell)).isEqualTo("pr_ready");
    assertThat(runStatus(run)).isEqualTo("completed");
  }

  @Test
  void automaticRetriesEndAndNeverOverruleTheUser() {
    PraxisRuns praxis = mock(PraxisRuns.class);
    SweWaveDeploymentService live = live(praxis);
    savePkg(ENG, "8.2", "Keeps failing", "src/a/one.ts", 70, true);
    UUID run = launch("manual_gate");
    UUID cell = jdbc.queryForObject("select cell_id from swe_deployment_cells where deployment_id=?", UUID.class, run);
    var user = PraxisIdentity.of(1L);
    when(praxis.inspect("p-user", user)).thenReturn(process("p-user", "failed"));
    jdbc.update("update swe_deployment_cells set status='failed', praxis_process_id='p-user' where cell_id=?", cell);

    age(cell, 600);
    live.advanceFinishedWaves();                      // a manual run waits for its user
    verify(praxis, never()).control(any(), any(), any(), any());
    deploy.setHandoff(1L, ENG, run, "auto_on_green");

    for (String chosen : List.of("paused", "aborted")) {
      jdbc.update("update swe_deployment_cells set status=? where cell_id=?", chosen, cell);
      age(cell, 600);
      live.advanceFinishedWaves();
      assertThat(cellStatus(cell)).isEqualTo(chosen);
    }
    jdbc.update("update swe_deployment_cells set status='failed' where cell_id=?", cell);
    when(praxis.inspect("p-user", user)).thenReturn(process("p-user", "cancelled"));
    live.advanceFinishedWaves();
    when(praxis.inspect("p-user", user)).thenThrow(new PraxisException(503, "praxis_unreachable"));
    live.advanceFinishedWaves();                      // does not use up an attempt
    verify(praxis, never()).control(any(), any(), any(), any());

    reset(praxis);
    when(praxis.configured()).thenReturn(true);
    when(praxis.inspect("p-user", user)).thenReturn(process("p-user", "failed"));
    for (int sweep = 0; sweep < 10; sweep++) {
      live.advanceFinishedWaves();
      jdbc.update("update swe_deployment_cells set status='failed' where cell_id=?", cell);
      age(cell, 600);
    }
    verify(praxis, times(SweWaveDeploymentService.RETRY_AFTER.size())).control("p-user", "a-1", "retry", user);
    assertThat(jdbc.queryForObject("select count(*) from swe_deployment_cells, jsonb_array_elements(steering_notes_json) n "
        + "where cell_id=? and n->>'action'='gave_up'", Integer.class, cell)).isEqualTo(1);

    live.steerCell(1L, user, run, cell, new SteerRequest(ENG, "retry_verify", "cause fixed"));
    assertThat(SweWaveDeploymentService.automaticRetries(live.listDeployments(1L, ENG, REPO).findPath("cells").get(0))).isZero();
  }

  @Test
  void anAutomaticRunGoesOnWhenItsQuotaIsBack() {
    PraxisRuns praxis = mock(PraxisRuns.class);
    SweWaveDeploymentService live = live(praxis);
    savePkg(ENG, "8.3", "Waits for quota", "src/a/one.ts", 70, true);
    UUID run = launch("auto_on_green");
    UUID cell = jdbc.queryForObject("select cell_id from swe_deployment_cells where deployment_id=?", UUID.class, run);
    jdbc.update("update swe_deployment_cells set status='quota_parked', started_at=null where cell_id=?", cell);
    when(praxis.start(any(), anyString(), any())).thenReturn(process("p-quota", ""));
    ObjectNode low = json.createObjectNode();
    low.putArray("pools").addObject().put("id", "ultra_gemini").put("remaining_pct", 5);
    assertThat(SweWaveDeploymentService.isCloudQuotaAtOrBelowFloor(low, "gemini")).isTrue();
    quotaSnapshot.set(low);
    live.advanceFinishedWaves();
    assertThat(cellStatus(cell)).isEqualTo("quota_parked");

    quotaSnapshot.set(json.createObjectNode());
    live.advanceFinishedWaves();
    assertThat(cellStatus(cell)).isEqualTo("running");
    assertThat(processOf(cell)).isEqualTo("p-quota");
  }

  private SweWaveDeploymentService live(PraxisRuns praxis) {
    when(praxis.configured()).thenReturn(true);
    var tx = new DataSourceTransactionManager(source);
    String at = "http://127.0.0.1:" + server.getAddress().getPort();
    SweWaveDeploymentService live = new SweWaveDeploymentService(
        jdbc, tx, new SweGitHub(at, at, json), json, praxis, ignored -> quotaSnapshot.get());
    live.setCellHook(new SweWaveCellFinishHook(new PraxisSubmissions(jdbc), jdbc, tx, json));
    return live;
  }

  private UUID launch(String handoff) {
    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    return UUID.fromString(deploy.launch(1L, null, new LaunchRequest(ENG, REPO, null, null, 4,
        pre.path("capsule_sha256").asText(), pre.path("base_commit_sha").asText(), "gemini", handoff, null))
        .path("deployment_id").asText());
  }

  private ObjectNode process(String id, String state) {
    return json.createObjectNode().put("process_id", id).put("attempt_id", "a-1").put("state", state);
  }

  private void age(UUID cell, int minutes) {
    jdbc.update("update swe_deployment_cells set updated_at=clock_timestamp() - ? * interval '1 minute' where cell_id=?", minutes, cell);
  }

  private String processOf(UUID cell) {
    return jdbc.queryForObject("select praxis_process_id from swe_deployment_cells where cell_id=?", String.class, cell);
  }

  private String cellStatus(UUID cellId) {
    return jdbc.queryForObject("select status from swe_deployment_cells where cell_id=?", String.class, cellId);
  }

  private String runStatus(UUID deploymentId) {
    return jdbc.queryForObject("select status from swe_deployment_runs where deployment_id=?", String.class, deploymentId);
  }

  private void finish(String cellId, String status, Integer pr) {
    jdbc.update("update swe_deployment_cells set status=?, pr_number=? where cell_id=?", status, pr, UUID.fromString(cellId));
  }

  private int wave(UUID deployment) {
    return jdbc.queryForObject("select current_wave_index from swe_deployment_runs where deployment_id=?", Integer.class, deployment);
  }

  /** An automatic run goes on only when every cell of the wave has a pull request, and a manual one never does. */
  @Test
  void advancesAFinishedWaveOnlyInAutomaticMode() {
    savePkg(ENG, "7.1", "First touch", "src/a/one.ts", 70, true);
    savePkg(ENG, "7.2", "Second overlapping touch", "src/a/one.ts", 70, true);
    savePkg(ENG, "7.3", "Disjoint touch", "src/b/two.ts", 70, true);
    JsonNode pre = deploy.preflight(1L, null, new PreflightRequest(ENG, REPO, null, null, 4));
    JsonNode run = deploy.launch(1L, null, new LaunchRequest(ENG, REPO, null, null, 4,
        pre.path("capsule_sha256").asText(), pre.path("base_commit_sha").asText(), "gemini", "manual_gate", null));
    UUID id = UUID.fromString(run.path("deployment_id").asText());
    JsonNode one = run.path("cells").get(0);
    JsonNode two = run.path("cells").get(1);
    assertThat(two.path("wave_index").asInt()).isZero();
    finish(one.path("cell_id").asText(), "pr_ready", 11);
    finish(two.path("cell_id").asText(), "pr_ready", 12);

    deploy.advanceIfFinished(1L, ENG, id);
    assertThat(wave(id)).as("manual gate").isZero();

    String approved = run.path("approval_receipt_id").asText();
    JsonNode switched = deploy.setHandoff(1L, ENG, id, "auto_on_green");
    assertThat(switched.path("wave_handoff_mode").asText()).isEqualTo("auto_on_green");
    assertThat(switched.path("approval_receipt_id").asText()).isNotEqualTo(approved);

    for (String unfinished : List.of("running", "failed", "aborted", "paused")) {
      finish(two.path("cell_id").asText(), unfinished, 12);
      deploy.advanceIfFinished(1L, ENG, id);
      assertThat(wave(id)).as(unfinished).isZero();
    }

    // Done without a pull request: GitHub knows none, then only an old one, then the right one.
    finish(two.path("cell_id").asText(), "pr_ready", null);
    String branch = SweWaveDeploymentService.pushedBranch(two.path("worktree_branch").asText());
    String asked = "/repos/" + REPO + "/pulls?state=all&sort=created&direction=desc&per_page=10&head="
        + java.net.URLEncoder.encode("KrasForge:" + branch, StandardCharsets.UTF_8);
    answers.put(asked, "[{\"number\":5,\"state\":\"open\",\"created_at\":\"2020-01-01T00:00:00Z\"}]");
    deploy.advanceIfFinished(1L, ENG, id);
    assertThat(wave(id)).as("old pull request").isZero();

    SweGitHub fresh = new SweGitHub("http://127.0.0.1:" + server.getAddress().getPort(), "http://127.0.0.1", json);
    SweWaveDeploymentService later = new SweWaveDeploymentService(
        jdbc, new DataSourceTransactionManager(source), fresh, json, null, ignored -> quotaSnapshot.get());
    answers.put(asked, "[{\"number\":13,\"state\":\"open\",\"created_at\":\"2999-01-01T00:00:00Z\"}]");

    quotaSnapshot.set(json.createObjectNode());
    later.advanceIfFinished(1L, ENG, id);
    assertThat(wave(id)).isEqualTo(1);
    assertThat(jdbc.queryForObject("select pr_number from swe_deployment_cells where cell_id=?", Integer.class,
        UUID.fromString(two.path("cell_id").asText()))).isEqualTo(13);

    later.advanceIfFinished(1L, ENG, id);
    assertThat(wave(id)).as("the new wave is still running").isEqualTo(1);

    jdbc.update("update swe_deployment_cells set status='pr_ready', pr_number=14 where deployment_id=? and wave_index=1", id);
    later.advanceIfFinished(1L, ENG, id);
    assertThat(jdbc.queryForObject("select status from swe_deployment_runs where deployment_id=?", String.class, id))
        .isEqualTo("completed");
  }

  @Test
  void stackedCellBuildsOnTheBranchItsParentWasPushedAs() {
    var cell = new SweWavePartitioner.PlannedCell(UUID.randomUUID().toString(), "8.1", "Stacked", 2, 20.0, false,
        "src/a/one.ts", List.of("src/a/one.ts"), "stack/example/wave-2/b", "stack/example/wave-1/a", List.of(), List.of());
    JsonNode harness = deploy.buildPraxisCellSpec(ENG, REPO, "gemini", 12, cell, null).path("metadata").path("harness");
    assertThat(harness.path("parent_branch").asText()).isEqualTo("agent/stack-example-wave-1-a");
    assertThat(harness.path("branch").asText()).isEqualTo("agent/stack-example-wave-2-b");
  }
}
