package com.modulo.swe;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.io.ByteArrayOutputStream;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.zip.ZipEntry;
import java.util.zip.ZipOutputStream;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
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

/** The gates SAB-SWE-03 to 05 against the real schema, and against a GitHub made of a local server. */
@Testcontainers
class SweGovernanceServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final String REPO = "KrasForge/Example";
  private static final String ENG = "internal_eng";
  private static DriverManagerDataSource source;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final Map<String, String> answers = new ConcurrentHashMap<>();
  private final Map<String, String> files = new ConcurrentHashMap<>();
  private HttpServer server;
  private SweGovernanceService service;

  @BeforeAll
  static void migrate() {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
  }

  @BeforeEach
  void start() throws Exception {
    jdbc.update("delete from swe_wbs_packages");
    jdbc.update("delete from swe_requirement_traces");
    server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/", exchange -> {
      String path = exchange.getRequestURI().toString();
      byte[] body = path.contains("/zip/") ? zip() : answers.getOrDefault(path, "").getBytes(StandardCharsets.UTF_8);
      exchange.sendResponseHeaders(body.length == 0 ? 404 : 200, body.length == 0 ? -1 : body.length);
      if (body.length > 0) exchange.getResponseBody().write(body);
      exchange.close();
    });
    server.start();
    fresh();
  }

  /** Without what was kept from GitHub. */
  private void fresh() {
    String at = "http://127.0.0.1:" + server.getAddress().getPort();
    service = new SweGovernanceService(jdbc, new DataSourceTransactionManager(source), new SweGitHub(at, at, json), json);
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

  private JsonNode body(String text) {
    try {
      return json.readTree(text.replace('\'', '"'));
    } catch (com.fasterxml.jackson.core.JsonProcessingException wrong) {
      throw new IllegalArgumentException(wrong);
    }
  }

  private static final String CLEAR = "'acceptance_ears_json':[{'id':'REQ-001','text':'WHEN a, it SHALL b.'}],'hill_position_pct':60";

  private UUID add(String code, String more) {
    UUID id = UUID.randomUUID();
    service.savePackage(1, ENG, REPO, id, body("{'wbs_code':'" + code + "','title':'Package " + code + "'" + (more.isEmpty() ? "" : "," + more) + "}"));
    return id;
  }

  private static void refused(int status, String code, ThrowingCallable call) {
    assertThatThrownBy(call).isInstanceOfSatisfying(SweProblem.class, problem -> {
      assertThat(problem.getMessage()).isEqualTo(code);
      assertThat(problem.status()).isEqualTo(status);
    });
  }

  @Test
  void anAgentBuildsNothingThatIsStillUphill() {
    UUID id = add("1.1", "");
    refused(409, "package_is_uphill", () -> service.check(1, "task:swe:" + id + ":r", ENG, "harness"));
    service.check(1, "task:swe-plan:" + id + ":r", ENG, "harness");
    service.check(1, "task:todo:anything:r", ENG, "harness");
    refused(409, "package_is_uphill", () -> service.savePackage(1, ENG, REPO, id, body("{'hill_position_pct':50}")));
    service.savePackage(1, ENG, REPO, id, body("{" + CLEAR + "}"));
    service.check(1, "task:swe:" + id + ":r", ENG, "harness");
    refused(409, "wrong_enclave", () -> service.check(1, "task:swe:" + id + ":r", "personal_vault", "harness"));
    refused(404, "not_found", () -> service.check(2, "task:swe:" + id + ":r", ENG, "harness"));
    refused(404, "not_found", () -> service.check(1, "task:swe:x:r", ENG, "harness"));
    // A new question sends it back.
    assertThat(service.savePackage(1, ENG, REPO, id, body("{'open_questions':['Which port?']}")).path("hill_position_pct").asInt()).isEqualTo(45);
    refused(409, "package_is_uphill", () -> service.check(1, "task:swe:" + id + ":r", ENG, "harness"));
  }

  @Test
  void aCycleIsRefusedInTheScheduleAndInTheTree() {
    UUID a = add("1", ""), b = add("2", ""), c = add("3", "");
    link(a, b);
    link(b, c);
    refused(409, "schedule_cycle", () -> link(c, a));
    assertThat(service.board(1, ENG, REPO).path("links")).hasSize(2);
    service.savePackage(1, ENG, REPO, b, body("{'parent_id':'" + a + "'}"));
    refused(409, "parent_cycle", () -> service.savePackage(1, ENG, REPO, a, body("{'parent_id':'" + b + "'}")));
    refused(422, "invalid_record", () -> service.savePackage(1, ENG, REPO, UUID.randomUUID(), body("{'wbs_code':'1','title':'Twice'}")));
  }

  private void link(UUID from, UUID to) {
    service.saveLink(1, ENG, REPO, UUID.randomUUID(), body("{'predecessor_id':'" + from + "','successor_id':'" + to + "','relation_type':'SS','lag_minutes':-5}"));
  }

  @Test
  void aCardMovesOnlyWhenItsStageIsDoneOrSomebodySaysWhy() {
    UUID id = add("1", "");
    refused(409, "exit_criteria_unmet", () -> service.move(1, ENG, id, "ready", null));
    service.savePackage(1, ENG, REPO, id, body("{" + CLEAR + "}"));
    service.move(1, ENG, id, "ready", null);
    service.move(1, ENG, id, "in_progress", null);
    refused(409, "exit_criteria_unmet", () -> service.move(1, ENG, id, "verifying", null));
    service.savePackage(1, ENG, REPO, id, body("{'pr_number':7}"));
    service.move(1, ENG, id, "verifying", null);
    String sha = "a".repeat(40);
    answers.put("/repos/" + REPO + "/pulls/7", "{\"merged\":false,\"head\":{\"sha\":\"" + sha + "\"}}");
    answers.put("/repos/" + REPO + "/commits/" + sha + "/check-runs?filter=latest&per_page=100",
        "{\"total_count\":2,\"check_runs\":[{\"name\":\"mutants\",\"status\":\"completed\",\"conclusion\":\"failure\"},{\"name\":\"build\",\"status\":\"completed\",\"conclusion\":\"success\"}]}");
    assertThatThrownBy(() -> service.move(1, ENG, id, "arbitration", " ")).isInstanceOfSatisfying(SweProblem.class,
        problem -> assertThat(problem.details()).isEqualTo(Map.of("unmet", java.util.List.of("check:mutants"))));
    service.move(1, ENG, id, "arbitration", "known red on main");
    refused(409, "exit_criteria_unmet", () -> service.move(1, ENG, id, "merged", null));
    fresh();
    answers.put("/repos/" + REPO + "/pulls/7", "{\"merged\":true,\"head\":{\"sha\":\"" + sha + "\"}}");
    assertThat(service.move(1, ENG, id, "merged", null).path("hill_position_pct").asInt()).isEqualTo(100);
    JsonNode transitions = service.board(1, ENG, REPO).path("transitions");
    assertThat(transitions).hasSize(6);
    assertThat(transitions.get(4).path("override_reason").asText()).isEqualTo("known red on main (check:mutants)");
  }

  @Test
  void aFourthPackageInProgressNeedsAReason() {
    for (int i = 1; i <= 3; i++) {
      UUID id = add(Integer.toString(i), CLEAR);
      service.move(1, ENG, id, "in_progress", null);
    }
    UUID fourth = add("4", CLEAR);
    refused(409, "exit_criteria_unmet", () -> service.move(1, ENG, fourth, "in_progress", null));
    assertThat(service.move(1, ENG, fourth, "in_progress", "hotfix").path("status").asText()).isEqualTo("in_progress");
    assertThat(service.move(1, ENG, fourth, "ready", null).path("status").asText()).isEqualTo("ready");
  }

  @Test
  void exactlyOneHumanApproves() {
    UUID id = UUID.randomUUID();
    String row = "'topic':'Schema freeze','driver':'Techne'";
    for (String approver : new String[] {"'approver':'Praxis'", "'approvers':['human','Logos']", "'approver_kind':'agent'", "'approver_id':2"}) {
      refused(422, "single_human_approver", () -> service.saveRegister(1, ENG, REPO, "daci", id, body("{" + row + "," + approver + "}")));
    }
    JsonNode saved = service.saveRegister(1, ENG, REPO, "daci", id, body("{" + row + "}"));
    assertThat(saved.path("approver_id").asLong()).isEqualTo(1);
    // Nor does the schema take it from anybody who writes past the service.
    assertThatThrownBy(() -> jdbc.update("update swe_daci_matrix set approver_kind='agent'")).hasMessageContaining("swe_daci_approver_is_human");
    assertThatThrownBy(() -> jdbc.update("update swe_daci_matrix set approver_id=2")).hasMessageContaining("swe_daci_approver_is_the_principal");
  }

  @Test
  void aConfirmedRequirementDriftsWhenItsFunctionChanges() {
    commit('b');
    add("1", CLEAR + ",'change_capsule_id':'swe-1'");
    files.put("src/a.py", "def run():\n    return 1\n\n\ndef other():\n    return 1\n");
    files.put("tests/test_a.py", "# swe-1/REQ-001\ndef test_run():\n    assert run() == 1\n");
    assertThat(row().path("code_name").asText()).isEqualTo("UNVERIFIED_REQUIREMENT");
    refused(409, "UNVERIFIED_REQUIREMENT", () -> service.confirm(1, ENG, REPO, "swe-1/REQ-001", null));
    service.saveRegister(1, ENG, REPO, "traces", UUID.randomUUID(), body("{'requirement_key':'swe-1/REQ-001','code_refs':['src/a.py#run'],'test_refs':[]}"));
    checks('b', "failure");
    refused(409, "checks_not_green", () -> service.confirm(1, ENG, REPO, "swe-1/REQ-001", null));
    fresh();
    checks('b', "success");
    assertThat(service.confirm(1, ENG, REPO, "swe-1/REQ-001", null).path("status").asText()).isEqualTo("verified");
    assertThat(service.export(1, ENG, REPO).path("rows")).hasSize(1);

    commit('c');
    files.put("src/a.py", "def run():\n    return 1\n\n\ndef other():\n    return 5\n");
    assertThat(row().path("status").asText()).isEqualTo("verified");
    commit('d');
    files.put("src/a.py", "def run():\n    return 2\n\n\ndef other():\n    return 5\n");
    assertThat(row().path("status").asText()).isEqualTo("drift");
    assertThat(row().path("code_name").asText()).isEqualTo("ArtifactDrift");
    assertThat(row().path("reasons").get(0).asText()).isEqualTo("changed:src/a.py#run");
    refused(409, "ArtifactDrift", () -> service.export(1, ENG, REPO));
  }

  private JsonNode row() {
    return service.rtm(1, ENG, REPO).path("rows").get(0);
  }

  private void commit(char digit) {
    answers.put("/repos/" + REPO + "/commits?per_page=1", "[{\"sha\":\"" + String.valueOf(digit).repeat(40) + "\"}]");
    fresh();
  }

  private void checks(char digit, String conclusion) {
    answers.put("/repos/" + REPO + "/commits/" + String.valueOf(digit).repeat(40) + "/check-runs?filter=latest&per_page=100",
        "{\"total_count\":1,\"check_runs\":[{\"name\":\"test\",\"status\":\"completed\",\"conclusion\":\"" + conclusion + "\"}]}");
  }

  @Test
  void anEnclaveUnderCustodyAsksGitHubNothingAndSeesNoOther() {
    add("1", CLEAR);
    refused(409, "enclave_is_offline", () -> service.delivery("engagement_airgap", REPO));
    refused(409, "enclave_is_offline", () -> service.modules("engagement_airgap", REPO, ""));
    assertThat(service.rtm(1, "engagement_airgap", REPO).path("source_problem").asText()).isEqualTo("enclave_is_offline");
    assertThat(service.board(1, "engagement_airgap", REPO).path("packages")).isEmpty();
    assertThat(service.board(2, ENG, REPO).path("packages")).isEmpty();
    for (String wrong : new String[] {"a", "a/..", "a/b/c", "a/b?x", "http://a/b"}) refused(400, "invalid_repository", () -> service.delivery(ENG, wrong));
    refused(422, "repository_not_public", () -> service.delivery(ENG, "KrasForge/Private"));
  }

  @Test
  void aRiskNeedsAScoreAndAPostMortemEndsInARule() {
    refused(422, "invalid_record", () -> service.saveRegister(1, ENG, REPO, "raid", UUID.randomUUID(), body("{'raid_kind':'risk','title':'x'}")));
    UUID risk = UUID.randomUUID();
    service.saveRegister(1, ENG, REPO, "raid", risk, body("{'raid_kind':'risk','title':'x','likelihood_1_5':4,'impact_1_5':5}"));
    JsonNode history = service.saveRegister(1, ENG, REPO, "raid", risk, body("{'status':'mitigated'}")).path("history");
    assertThat(history.get(0).path("exposure").asInt()).isEqualTo(20);
    assertThat(history.get(1).path("exposure").asInt()).isZero();
    // The identifier of somebody else's record opens nothing.
    refused(404, "not_found", () -> service.saveRegister(2, ENG, REPO, "raid", risk, body("{'raid_kind':'issue','title':'y'}")));
    refused(404, "not_found", () -> service.delete(2, ENG, "raid", risk));
    refused(404, "not_found", () -> service.saveRegister(1, "personal_vault", REPO, "raid", risk, body("{'raid_kind':'issue','title':'y'}")));
    UUID post = UUID.randomUUID();
    service.saveRegister(1, ENG, REPO, "postmortems", post, body("{'title':'x','whys':['a'],'causes':{'code':['b']}}"));
    refused(422, "invalid_record", () -> service.saveRegister(1, ENG, REPO, "postmortems", post, body("{'status':'closed'}")));
    service.saveRegister(1, ENG, REPO, "postmortems", post, body("{'status':'closed','regression_rule':'test_x'}"));
    service.delete(1, ENG, "postmortems", post);
    refused(404, "not_found", () -> service.delete(1, ENG, "postmortems", post));
  }
}
