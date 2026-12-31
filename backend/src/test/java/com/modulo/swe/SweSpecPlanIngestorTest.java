package com.modulo.swe;

import static org.assertj.core.api.Assertions.assertThat;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisSubmissions;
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
class SweSpecPlanIngestorTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static DriverManagerDataSource source;

  private final ObjectMapper json = new ObjectMapper();
  private JdbcTemplate jdbc;
  private SweGovernanceService governance;
  private PraxisSubmissions submissions;
  private SweSpecPlanIngestor ingestor;

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (11, 'planner')");
  }

  @BeforeEach
  void setUp() {
    jdbc = new JdbcTemplate(source);
    jdbc.update("delete from swe_wbs_packages");
    jdbc.update("delete from swe_raid_register");
    jdbc.update("delete from praxis_submissions");
    governance = new SweGovernanceService(
        jdbc, new DataSourceTransactionManager(source), new SweGitHub("http://127.0.0.1:9", "http://127.0.0.1:9", json), json);
    submissions = new PraxisSubmissions(jdbc);
    ingestor = new SweSpecPlanIngestor(submissions, governance, jdbc, json);
  }

  @Test
  void materializesStructuredJsonPlanIntoPlanBoardIdempotentlyAndRebasesSecondSpec() throws Exception {
    submissions.record(11L, "proc-plan-1", "task:spec:spec-alpha:nonce123", "Create full plan", "harness", false);

    String planOut = """
        Here is the generated implementation plan:

        ```json
        {
          "schema": "modulo.swe-plan-v1",
          "release_slice": "v1.2",
          "packages": [
            {
              "wbs_code": "1",
              "title": "Event Ledger Core",
              "pbs_component_ref": "backend/src/main/java/com/modulo/ledger",
              "story_backbone_step": "Storage"
            },
            {
              "wbs_code": "1.1",
              "title": "Create PostgreSQL ledger schema",
              "pbs_component_ref": "backend/src/main/resources/db/postgresql",
              "story_backbone_step": "Storage",
              "pert_optimistic_min": 20,
              "pert_likely_min": 45,
              "pert_pessimistic_min": 90,
              "wsjf_business_value": 13,
              "wsjf_time_criticality": 8,
              "wsjf_risk_reduction": 8,
              "change_capsule_id": "ledger-schema",
              "acceptance_ears": [
                { "id": "REQ-001", "text": "WHEN a posting is recorded, the system SHALL enforce balanced debits and credits." }
              ]
            },
            {
              "wbs_code": "1.2",
              "title": "Expose ledger REST queries",
              "pbs_component_ref": "backend/src/main/java/com/modulo/ledger",
              "story_backbone_step": "API",
              "depends_on": ["1.1"],
              "acceptance_ears": [
                { "id": "REQ-002", "text": "WHEN an authenticated user queries balances, the system SHALL return snapshot totals." }
              ]
            }
          ],
          "risks": [
            {
              "raid_kind": "risk",
              "title": "Concurrent balance updates contend on row lock",
              "likelihood_1_5": 3,
              "impact_1_5": 4,
              "mitigation_or_test": "Use advisory lock per account in stress test."
            }
          ]
        }
        ```
        """;

    ObjectNode completed = completedProcess("proc-plan-1", "internal_eng", "KrasForge/Modulo", "Event Ledger", planOut);
    ingestor.onFinished(11L, "proc-plan-1", completed);
    // Calling a second time must be a strict no-op.
    ingestor.onFinished(11L, "proc-plan-1", completed);

    ObjectNode board = governance.board(11L, "internal_eng", "KrasForge/Modulo");
    assertThat(board.path("packages")).hasSize(3);
    assertThat(board.path("packages").get(0).path("wbs_code").asText()).isEqualTo("1");
    assertThat(board.path("packages").get(1).path("wbs_code").asText()).isEqualTo("1.1");
    assertThat(board.path("packages").get(1).path("parent_id").asText())
        .isEqualTo(board.path("packages").get(0).path("package_id").asText());
    assertThat(board.path("packages").get(1).path("hill_position_pct").asInt()).isEqualTo(55);
    assertThat(board.path("links")).hasSize(1);
    assertThat(board.path("raid")).hasSize(1);

    // A second spec targeting the same repo automatically rebases root WBS "1" -> "2" so codes never collide.
    submissions.record(11L, "proc-plan-2", "task:spec:spec-beta:nonce456", "Create second plan", "harness", false);
    String markdownOnly = """
        ### 1.1 Add webhook signature verification
        - REQ-001: WHEN a webhook arrives, the system SHALL verify HMAC-SHA256 before queueing.
        ### 1.2 Replay failed webhook deliveries
        """;
    ingestor.onFinished(11L, "proc-plan-2",
        completedProcess("proc-plan-2", "internal_eng", "KrasForge/Modulo", "Webhooks", markdownOnly));

    ObjectNode updatedBoard = governance.board(11L, "internal_eng", "KrasForge/Modulo");
    assertThat(updatedBoard.path("packages")).hasSize(5);
    assertThat(updatedBoard.path("packages").get(3).path("wbs_code").asText()).isEqualTo("2.1");
    assertThat(updatedBoard.path("packages").get(4).path("wbs_code").asText()).isEqualTo("2.2");
  }

  private ObjectNode completedProcess(String id, String enclave, String targetRepo, String specTitle, String stdout) {
    ObjectNode node = json.createObjectNode().put("process_id", id).put("state", "completed");
    ObjectNode inputs = node.putObject("spec").put("objective", "Plan " + specTitle).putObject("inputs");
    inputs.put("target_repo", targetRepo).put("spec_title", specTitle);
    node.putObject("metadata").putObject("harness").put("enclave", enclave);
    node.putObject("result").putObject("outcome").put("status", "ok").put("stdout", stdout);
    return node;
  }
}
