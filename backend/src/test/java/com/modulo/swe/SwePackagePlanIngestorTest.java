package com.modulo.swe;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisSubmissions;
import java.util.UUID;
import org.flywaydb.core.Flyway;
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

@Testcontainers
class SwePackagePlanIngestorTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static DriverManagerDataSource source;

  private final ObjectMapper json = new ObjectMapper();
  private JdbcTemplate jdbc;
  private SweGovernanceService governance;
  private PraxisSubmissions submissions;
  private SwePackagePlanIngestor ingestor;

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (12, 'pkgplanner')");
  }

  @BeforeEach
  void setUp() {
    jdbc = new JdbcTemplate(source);
    jdbc.update("delete from swe_wbs_packages");
    jdbc.update("delete from praxis_submissions");
    var tx = new DataSourceTransactionManager(source);
    governance = new SweGovernanceService(
        jdbc, tx, new SweGitHub("http://127.0.0.1:9", "http://127.0.0.1:9", json), json);
    submissions = new PraxisSubmissions(jdbc);
    ingestor = new SwePackagePlanIngestor(submissions, governance, jdbc, tx, json);
  }

  private UUID seedUphillPackage() {
    UUID id = UUID.randomUUID();
    ObjectNode body = json.createObjectNode()
        .put("wbs_code", "1.1")
        .put("title", "Canonical Tool-Allowlist & Schema Contract Reconciliation")
        .put("pbs_component_ref", "NoesisIntakeBridge.java")
        .put("hill_position_pct", 25);
    body.putArray("open_questions")
        .add("Allowlist count 68 vs 67?")
        .add("Credential file migration hard cutover?");
    body.putArray("acceptance_ears_json").addObject()
        .put("id", "REQ-001")
        .put("text", "The contract SHALL publish a manifest.");
    governance.savePackage(12L, "internal_eng", "KrasForge/Modulo", id, body);
    return id;
  }

  private ObjectNode completedProcess(String objective, String stdout) {
    ObjectNode proc = json.createObjectNode();
    proc.put("state", "completed");
    proc.putObject("metadata").putObject("harness").put("enclave", "internal_eng");
    proc.putObject("spec").put("objective", objective);
    proc.putObject("result").putObject("outcome").put("stdout", stdout);
    return proc;
  }

  @Test
  void clearsOpenQuestionsMovesOverCrestAndTransitionsToReadyOnMarkdownPlan() {
    UUID pkgId = seedUphillPackage();
    String procId = "proc-plan-11";
    submissions.record(12L, procId, "task:swe-plan:" + pkgId + ":nonce1", "Plan 1.1", "harness", false);

    String markdownOut = """
        # WBS 1.1 Plan

        ## Answers to Open Questions
        1. Count is 68 unique entries in NoesisIntakeBridge.TOOLS.
        2. Hard cutover to nested {userId: {enclave: {token}}}.

        ## Proposed Acceptance Clauses (EARS)
        - **AC-001 (Ubiquitous):** The reconciliation contract SHALL publish a manifest for all 68 entries.
        - **AC-002 (Event-driven):** WHEN CI runs, the validator SHALL fail if allowlist drifts.
        """;

    ingestor.onFinished(12L, procId, completedProcess("Plan Canonical Tool-Allowlist", markdownOut));

    JsonNode board = governance.board(12L, "internal_eng", "KrasForge/Modulo");
    JsonNode pkg = board.path("packages").get(0);
    assertThat(pkg.path("open_questions")).isEmpty();
    assertThat(pkg.path("hill_position_pct").asInt()).isGreaterThanOrEqualTo(55);
    assertThat(pkg.path("status").asText()).isEqualTo("ready");
    assertThat(pkg.path("acceptance_ears_json").size()).isEqualTo(2);
    assertThat(pkg.path("acceptance_ears_json").get(0).path("id").asText()).isEqualTo("REQ-001");
    assertThat(pkg.path("design_note").asText()).contains("[Planned by Praxis proc-plan-11]");

    // Replay is strictly idempotent
    long revAfterFirst = pkg.path("revision").asLong();
    ingestor.onFinished(12L, procId, completedProcess("Plan Canonical Tool-Allowlist", markdownOut));
    JsonNode pkgAfterReplay = governance.board(12L, "internal_eng", "KrasForge/Modulo").path("packages").get(0);
    assertThat(pkgAfterReplay.path("revision").asLong()).isEqualTo(revAfterFirst);
  }

  @Test
  void ignoresCapsulePrRunsSharingSwePlanPrefix() {
    UUID pkgId = seedUphillPackage();
    String procId = "proc-capsule-pr";
    submissions.record(12L, procId, "task:swe-plan:" + pkgId + ":nonce2", "Put the specification of 1.1", "harness", false);

    ingestor.onFinished(12L, procId, completedProcess("Put the specification of 1.1 into KrasForge/Modulo", "Opened PR #42"));

    JsonNode pkg = governance.board(12L, "internal_eng", "KrasForge/Modulo").path("packages").get(0);
    assertThat(pkg.path("open_questions").size()).isEqualTo(2);
    assertThat(pkg.path("hill_position_pct").asInt()).isEqualTo(25);
  }

  @Test
  void appliesStructuredJsonResolutionAndPreservesRemainingQuestionsIfAny() {
    UUID pkgId = seedUphillPackage();
    String procId = "proc-json-plan";
    submissions.record(12L, procId, "task:swe-plan:" + pkgId + ":nonce3", "Plan 1.1", "harness", false);

    String jsonOut = """
        Summary of findings:
        ```json
        {
          "design_note": "Resolved allowlist to 68 canonical entries.",
          "acceptance_ears": [
            {"text": "WHEN called, the system SHALL validate all 68 allowlisted tools."}
          ],
          "open_questions": []
        }
        ```
        """;

    ingestor.onFinished(12L, procId, completedProcess("Plan Canonical Tool-Allowlist", jsonOut));

    JsonNode pkg = governance.board(12L, "internal_eng", "KrasForge/Modulo").path("packages").get(0);
    assertThat(pkg.path("open_questions")).isEmpty();
    assertThat(pkg.path("hill_position_pct").asInt()).isEqualTo(55);
    assertThat(pkg.path("status").asText()).isEqualTo("ready");
    assertThat(pkg.path("design_note").asText()).contains("Resolved allowlist to 68 canonical entries.");
  }
}
