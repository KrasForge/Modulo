package com.modulo.hw;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.swe.SweProblem;
import java.nio.charset.StandardCharsets;
import java.util.UUID;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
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

/** Systems, bench runs, reports and custody against the real schema. */
@Testcontainers
class HwGovernanceServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final String ENG = "internal_eng";
  private static final String NDA = "pdk_nda_airgap";
  private static DriverManagerDataSource source;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final HwGovernanceService service = new HwGovernanceService(jdbc, new DataSourceTransactionManager(source), json);
  private final UUID system = UUID.randomUUID();

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
  }

  @BeforeEach
  void one() {
    jdbc.update("delete from hw_systems");
    jdbc.update("delete from hw_instruments");
    service.saveSystem(1, ENG, system, body("{'name':'Radian','revision':'A'}"));
  }

  private JsonNode body(String text) {
    try {
      return json.readTree(text.replace('\'', '"'));
    } catch (com.fasterxml.jackson.core.JsonProcessingException wrong) {
      throw new IllegalStateException(wrong);
    }
  }

  private static void refused(int status, String code, ThrowingCallable call) {
    assertThatThrownBy(call).isInstanceOf(SweProblem.class).hasMessage(code).satisfies(problem -> assertThat(((SweProblem) problem).status()).isEqualTo(status));
  }

  private JsonNode upload(String kind, String name, String text) {
    return service.upload(1, ENG, system, null, "A", kind, name, text.getBytes(StandardCharsets.UTF_8));
  }

  @Test
  void theServerJudgesTheStepsOfARun() {
    UUID run = UUID.randomUUID();
    JsonNode saved = service.save(1, ENG, system, "runs", run, body("{'revision':'A','serial':'SN-001','steps_json':["
        + "{'name':'3V3 rail','expected':3.30,'tolerance_pct':3,'observed':3.399,'outcome':'fail'},{'name':'Ripple','expected':50,'limit':'at_most','observed':42},"
        + "{'name':'IDCODE','expected_text':'0x4BA0 0477','observed_text':'0x4ba00477'},{'name':'Loopback','expected_text':'ok','observed_text':''}]}"));
    assertThat(saved.path("steps_json")).extracting(step -> step.path("outcome").asText()).containsExactly("pass", "pass", "pass", "open");
    assertThat(saved.path("result").asText()).isEqualTo("open");
    saved = service.save(1, ENG, system, "runs", run, body("{'steps_json':[{'name':'3V3 rail','expected':3.30,'tolerance_pct':3,'observed':3.41,'outcome':'pass'}],'result':'pass'}"));
    assertThat(saved.path("result").asText()).isEqualTo("fail");
    JsonNode erratum = service.save(1, ENG, system, "errata", UUID.randomUUID(), body("{'found_in_rev':'A','target_fix_rev':'B','title':'3V3 too high','linked_bench_run_id':'" + run + "'}"));
    assertThat(erratum.path("fix_verified_in_cad").asBoolean()).isFalse();
    service.delete(1, ENG, "runs", run);
    assertThat(service.board(1, ENG, system).path("errata").path(0).path("linked_bench_run_id").isNull()).isTrue();
  }

  @Test
  void aReportKeepsItsDigestAndItsOwnVerdict() {
    JsonNode capture = upload("capture", "scl.csv", "Time [s],SCL\n0,1\n1,0\n");
    assertThat(capture.path("sha256").asText()).isEqualTo(HwRegisters.sha256("Time [s],SCL\n0,1\n1,0\n".getBytes(StandardCharsets.UTF_8)));
    JsonNode listed = service.board(1, ENG, system).path("evidence").path(0);
    assertThat(listed.path("summary").has("channels")).isFalse();
    assertThat(listed.path("summary").path("samples").asInt()).isEqualTo(2);
    assertThat(service.evidence(1, ENG, UUID.fromString(capture.path("evidence_id").asText())).path("summary").path("channels")).hasSize(1);
    refused(422, "report_unreadable", () -> upload("erc", "erc", "{}"));
    refused(400, "unknown_kind", () -> upload("else", "x", "{}"));
    refused(404, "not_found", () -> service.upload(1, ENG, system, UUID.randomUUID(), "A", "capture", "x", "t,a\n0,1\n1,0\n".getBytes(StandardCharsets.UTF_8)));
  }

  @Test
  void aFrozenBoardTakesNoOtherLayoutReport() {
    String drc = new String(HwReportsTest.file("drc.json"), StandardCharsets.UTF_8);
    UUID kept = UUID.fromString(upload("drc", "drc", drc).path("evidence_id").asText());
    jdbc.update("insert into hw_gate_reviews(review_id, owner_id, custody_tier, system_id, revision, gate, package_json, package_sha256) values (gen_random_uuid(), 1, ?, ?, 'A', 'GERBER_FREEZE', '{}', repeat('0', 64))", ENG, system);
    refused(409, "revision_frozen", () -> upload("drc", "drc", drc));
    refused(409, "revision_frozen", () -> service.delete(1, ENG, "evidence", kept));
    upload("capture", "later", "t,a\n0,1\n1,0\n");
    service.upload(1, ENG, system, null, "B", "drc", "drc", drc.getBytes(StandardCharsets.UTF_8));
  }

  @Test
  void theScheduleAndTheTreeHaveNoCircles() {
    UUID a = UUID.randomUUID(), b = UUID.randomUUID();
    service.save(1, ENG, system, "tasks", a, body("{'title':'Order boards','task_kind':'fab','optimistic_days':5,'likely_days':7.5,'pessimistic_days':14}"));
    service.save(1, ENG, system, "tasks", b, body("{'title':'Assemble'}"));
    service.save(1, ENG, system, "links", UUID.randomUUID(), body("{'predecessor_id':'" + a + "','successor_id':'" + b + "'}"));
    refused(409, "schedule_cycle", () -> service.save(1, ENG, system, "links", UUID.randomUUID(), body("{'predecessor_id':'" + b + "','successor_id':'" + a + "'}")));
    service.save(1, ENG, system, "blocks", a, body("{'code':'SYS','name':'System','block_kind':'system'}"));
    service.save(1, ENG, system, "blocks", b, body("{'code':'PWR','name':'Power','parent_id':'" + a + "'}"));
    refused(409, "parent_cycle", () -> service.save(1, ENG, system, "blocks", a, body("{'parent_id':'" + b + "'}")));
    JsonNode risk = service.save(1, ENG, system, "dfmea", UUID.randomUUID(), body("{'failure_mode':'Inrush','severity_1_10':8,'occurrence_1_10':4,'detection_1_10':5}"));
    assertThat(risk.path("rpn_score").asInt()).isEqualTo(160);
    refused(422, "invalid_record", () -> service.save(1, ENG, system, "dfmea", UUID.randomUUID(), body("{'failure_mode':'x','severity_1_10':8,'occurrence_1_10':4,'detection_1_10':5,'status':'mitigated_verified'}")));
  }

  /** SAB-HW-UI-02 */
  @Test
  void workUnderAPdkAgreementIsNeitherSeenElsewhereNorSentToACloud() {
    UUID secret = UUID.randomUUID(), block = UUID.randomUUID();
    service.saveSystem(1, NDA, secret, body("{'name':'Tapeout sky-secret','repo':''}"));
    service.save(1, NDA, secret, "blocks", block, body("{'code':'SECRETCELL','name':'Secret cell'}"));
    service.save(1, NDA, null, "instruments", UUID.randomUUID(), body("{'name':'Secret probe station'}"));
    service.upload(1, NDA, secret, null, "A", "capture", "secret.csv", "t,secret\n0,1\n1,0\n".getBytes(StandardCharsets.UTF_8));
    assertThat(service.board(1, ENG, null).toString()).doesNotContainIgnoringCase("secret");
    assertThat(service.board(1, ENG, system).toString()).doesNotContainIgnoringCase("secret");
    refused(404, "not_found", () -> service.board(1, ENG, secret));
    refused(404, "not_found", () -> service.save(1, ENG, secret, "blocks", block, body("{'name':'x'}")));
    refused(404, "not_found", () -> service.save(1, ENG, system, "blocks", block, body("{'code':'X','name':'x'}")));
    refused(404, "not_found", () -> service.delete(1, ENG, "blocks", block));
    refused(404, "not_found", () -> service.board(2, NDA, secret));

    for (UUID one : new UUID[] {block, secret}) {
      String key = "task:hw:" + one + ":r";
      refused(409, "CUSTODY_EGRESS_DENIED", () -> service.check(1, key, ENG, "harness"));
      refused(409, "CUSTODY_EGRESS_DENIED", () -> service.check(1, key, NDA, "claude-code"));
      service.check(1, key, NDA, "harness");
      refused(404, "not_found", () -> service.check(2, key, NDA, "harness"));
    }
    refused(409, "CUSTODY_EGRESS_DENIED", () -> service.check(1, "task:todo:1:r", NDA, "gemini"));
    service.check(1, "task:hw:" + system + ":r", ENG, "harness");
    refused(409, "wrong_enclave", () -> service.check(1, "task:hw:" + system + ":r", "personal_vault", "harness"));
    service.check(1, "task:todo:1:r", ENG, "claude-code");
  }

  @Test
  void aDeletedSystemLeavesNothing() {
    jdbc.update("insert into swe_raid_register(raid_id, owner_id, custody_tier, repo, raid_kind, title) values (gen_random_uuid(), 1, ?, ?, 'issue', 'x')", ENG, "hw:" + system);
    upload("capture", "x", "t,a\n0,1\n1,0\n");
    service.deleteSystem(1, ENG, system);
    assertThat(jdbc.queryForObject("select count(*) from hw_evidence", Integer.class)).isZero();
    assertThat(jdbc.queryForObject("select count(*) from swe_raid_register where repo = ?", Integer.class, "hw:" + system)).isZero();
  }
}
