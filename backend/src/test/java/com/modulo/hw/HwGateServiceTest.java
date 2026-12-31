package com.modulo.hw;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.swe.SweGitHub;
import com.modulo.swe.SweProblem;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import org.assertj.core.api.ThrowableAssert.ThrowingCallable;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** Stage gates, budgets and the traceability matrix against the real schema. */
@Testcontainers
class HwGateServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final String ENG = "internal_eng";
  private static final String CLEAN = "{\"$schema\":\"https://schemas.kicad.org/%s.v1.json\",\"kicad_version\":\"9.0\",\"included_severities\":[\"error\",\"warning\",\"exclusion\"],"
      + "\"violations\":[],\"unconnected_items\":[],\"schematic_parity\":[],\"sheets\":[{\"path\":\"/\",\"violations\":[]}]}";
  private static final List<String> LOOK = List.of("pin_mux", "decoupling", "test_points", "polarity", "keepouts");
  private static DriverManagerDataSource source;
  @TempDir static Path keys;
  private static KeyPair pair;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final SweGitHub github = mock(SweGitHub.class);
  private final HwGovernanceService hardware = new HwGovernanceService(jdbc, new DataSourceTransactionManager(source), json);
  private final HwDesignService design = new HwDesignService(jdbc, hardware, github, json);
  private HwGateService gates;
  private final UUID system = UUID.randomUUID();
  private final UUID top = UUID.randomUUID();
  private final UUID power = UUID.randomUUID();
  private final UUID logic = UUID.randomUUID();

  @BeforeAll
  static void migrate() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
    pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public"), pair.getPublic().getEncoded());
  }

  @BeforeEach
  void one() {
    gates = new HwGateService(jdbc, hardware, new ApprovalSigningService(jdbc, json, keys.resolve("private").toString(), keys.resolve("public").toString(), true), json);
    jdbc.update("delete from hw_systems");
    jdbc.update("delete from swe_requirement_traces");
    hardware.saveSystem(1, ENG, system, body("{'name':'Radian','revision':'B'}"));
    block(top, "SYS", "'block_kind':'system','tpm_budgets_json':[{'metric':'current_ma','unit':'mA','allocated':500}]");
    block(power, "PWR", "'parent_id':'" + top + "','block_kind':'analog_power','rdl_or_sheet_path':'Power','clauses_json':[{'id':'REQ-001','text':'The rail SHALL be 3.3 V.'}],"
        + "'tpm_budgets_json':[{'metric':'current_ma','unit':'mA','allocated':200,'estimated':180}]");
    block(logic, "FPGA", "'parent_id':'" + top + "','block_kind':'fpga_die','rdl_or_sheet_path':'Logic','clauses_json':[{'id':'REQ-001','text':'The FIFO SHALL never overflow.'}],"
        + "'tpm_budgets_json':[{'metric':'current_ma','unit':'mA','allocated':300,'estimated':250}]");
  }

  private void block(UUID id, String code, String more) {
    hardware.save(1, ENG, system, "blocks", id, body("{'code':'" + code + "','name':'" + code + "'," + more + "}"));
  }

  private JsonNode body(String text) {
    try {
      return json.readTree(text.replace('\'', '"'));
    } catch (com.fasterxml.jackson.core.JsonProcessingException wrong) {
      throw new IllegalStateException(wrong);
    }
  }

  private void upload(UUID block, String kind, String name, String text) {
    hardware.upload(1, ENG, system, block, "B", kind, name, text.getBytes(StandardCharsets.UTF_8));
  }

  private static SweProblem refused(int status, String code, ThrowingCallable call) {
    var thrown = org.assertj.core.api.Assertions.catchThrowableOfType(SweProblem.class, call);
    assertThat(thrown).as(code).isNotNull().hasMessage(code);
    assertThat(thrown.status()).isEqualTo(status);
    return thrown;
  }

  private JsonNode pass(String gate, String waivers) {
    var body = json.createObjectNode();
    body.set("looked_at", json.valueToTree(LOOK));
    body.set("waivers", this.body(waivers));
    return gates.pass(1, ENG, system, "B", gate, body);
  }

  private String unmet(ThrowingCallable call) {
    return refused(409, "gate_unmet", call).details().get("unmet").toString();
  }

  private JsonNode row(JsonNode matrix, String key) {
    for (JsonNode one : matrix.path("rows")) if (one.path("key").asText().equals(key)) return one;
    throw new AssertionError(key);
  }

  /** SAB-HW-UI-04 */
  @Test
  void anErratumThatIsNotFixedInCadHoldsTheGerberFreeze() throws Exception {
    UUID erratum = UUID.randomUUID();
    hardware.save(1, ENG, system, "errata", erratum, body("{'found_in_rev':'A','target_fix_rev':'B','title':'3V3 too high','severity':'critical_respin'}"));
    pass("SRR", "{}");
    pass("PDR", "{}");
    pass("CDR", "{}");
    assertThat(unmet(() -> pass("GERBER_FREEZE", "{}"))).contains("id=erc").contains("id=drc").contains("3V3 too high");
    upload(null, "erc", "erc", CLEAN.formatted("erc"));
    upload(null, "drc", "drc", CLEAN.formatted("drc"));
    assertThat(unmet(() -> pass("GERBER_FREEZE", "{}"))).contains("errata").doesNotContain("id=erc");
    // Only what a person has to look at: without it, the gate stays closed.
    hardware.save(1, ENG, system, "errata", erratum, body("{'fix_verified_in_cad':true}"));
    assertThat(unmet(() -> gates.pass(1, ENG, system, "B", "GERBER_FREEZE", body("{'looked_at':['pin_mux']}")))).contains("polarity").doesNotContain("pin_mux").doesNotContain("errata");
    JsonNode review = pass("GERBER_FREEZE", "{}");

    String digest = review.path("package_sha256").asText();
    assertThat(review.path("package_json").path("reports")).hasSize(2);
    JsonNode receipt = review.path("receipt_json");
    assertThat(receipt.path("statement").asText()).contains(digest).contains("GERBER_FREEZE");
    var key = KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(pair.getPublic().getEncoded()));
    assertThat(ApprovalSigningService.verify(key, receipt.path("statement").asText().getBytes(StandardCharsets.UTF_8), Base64.getDecoder().decode(receipt.path("signature").asText()))).isTrue();
    refused(409, "gate_already_passed", () -> pass("GERBER_FREEZE", "{}"));
    refused(409, "revision_frozen", () -> upload(null, "drc", "drc", CLEAN.formatted("drc")));
  }

  @Test
  void aWaiverIsKeptWithItsReason() {
    hardware.save(1, ENG, system, "errata", UUID.randomUUID(), body("{'found_in_rev':'A','target_fix_rev':'B','title':'Silk','severity':'silk_minor'}"));
    JsonNode review = pass("GERBER_FREEZE", "{'previous_gate':'Respin','erc':'No ERC tool','drc':'By the fab','errata':'Silk only'}");
    assertThat(review.path("waivers_json").path("errata").asText()).isEqualTo("Silk only");
    assertThat(review.path("package_json").path("items").toString()).contains("\"waived\"").contains("Silk");
    assertThat(unmet(() -> pass("PRR", "{'boards':'  '}"))).contains("boards");
    refused(404, "not_found", () -> gates.gates(2, ENG, system, "B"));
    refused(404, "not_found", () -> gates.gates(1, "pdk_nda_airgap", system, "B"));
  }

  /** SAB-HW-UI-05 */
  @Test
  void theNeedsOfTheRailsGoOverWhatTheirParentWasGiven() {
    assertThat(current(top).path("current").asDouble()).isEqualTo(430);
    assertThat(current(top).path("over").asBoolean()).isFalse();
    hardware.save(1, ENG, system, "blocks", logic, body("{'tpm_budgets_json':[{'metric':'current_ma','unit':'mA','allocated':300,'estimated':250,'measured':340}]}"));
    assertThat(current(top).path("current").asDouble()).isEqualTo(520);
    assertThat(current(top).path("over").asBoolean()).isTrue();
    assertThat(current(top).path("measured").asBoolean()).isFalse();
    assertThat(current(top).path("margin").asDouble()).isEqualTo(-20);
    pass("SRR", "{}");
    assertThat(unmet(() -> pass("PDR", "{}"))).contains("SYS current_ma").contains("FPGA current_ma").doesNotContain("PWR");
  }

  @Test
  void aReportMeasuresTheBudgetOfItsBlock() {
    upload(logic, "timing", "report.json", "{\"fmax\":{\"clk\":{\"achieved\":92.5,\"constraint\":100.0}},\"utilization\":{\"TRELLIS_COMB\":{\"used\":1200,\"available\":24000}}}");
    JsonNode rows = hardware.board(1, ENG, system).path("rollup");
    assertThat(rows).anySatisfy(one -> {
      assertThat(one.path("block_id").asText()).isEqualTo(top.toString());
      assertThat(one.path("metric").asText()).isEqualTo("fmax_mhz");
      assertThat(one.path("current").asDouble()).isEqualTo(92.5);
    });
    assertThat(rows).anySatisfy(one -> assertThat(one.path("metric").asText() + one.path("current").asDouble() + one.path("from").asText()).isEqualTo("lut1200.0report"));
  }

  private JsonNode current(UUID block) {
    for (JsonNode one : hardware.board(1, ENG, system).path("rollup")) {
      if (one.path("block_id").asText().equals(block.toString()) && one.path("metric").asText().equals("current_ma")) return one;
    }
    throw new AssertionError();
  }

  /** SAB-HW-UI-03 */
  @Test
  void aProofThatNeverReachedItsCoverVerifiesNothing() {
    String proof = "{\"passed\":true,\"status\":\"proved_unbounded\",\"engine\":\"e\",\"cover_vacuity_failures\":0,\"outcomes\":[{\"name\":\"p\",\"status\":\"proved\",\"cover_hits\":%d}]}";
    upload(logic, "formal", "fifo", proof.formatted(0));
    JsonNode row = row(design.htm(1, ENG, system), "FPGA/REQ-001");
    assertThat(row.path("status").asText()).isEqualTo("failed");
    assertThat(row.path("reasons").toString()).contains("vacuous:formal:fifo");
    refused(409, "UNVERIFIED_REQUIREMENT", () -> design.confirm(1, ENG, system, "FPGA/REQ-001", null));
    pass("SRR", "{}");
    pass("PDR", "{}");
    assertThat(unmet(() -> pass("CDR", "{}"))).contains("proofs").contains("fifo");
    upload(logic, "formal", "fifo", proof.formatted(4));
    assertThat(design.confirm(1, ENG, system, "FPGA/REQ-001", null).path("status").asText()).isEqualTo("verified");
    pass("CDR", "{}");
    // Another report is another proof.
    upload(logic, "formal", "fifo", proof.formatted(5));
    assertThat(row(design.htm(1, ENG, system), "FPGA/REQ-001").path("status").asText()).isEqualTo("drift");
  }

  /** SAB-HW-UI-06 */
  @Test
  void aRegisterMapThatChangedWithoutItsPacIsADrift() {
    upload(null, "rdl", "registers.rdl", HwReportsTest.RDL);
    upload(null, "regmap", "pac.rs", HwReportsTest.rust(HwReportsTest.RDL, ""));
    assertThat(design.registers(1, ENG, system).path("maps").path(0).path("files").path(0).path("drifts")).isEmpty();
    assertThat(design.export(1, ENG, system).path("stale_registers")).isEmpty();
    upload(null, "rdl", "registers.rdl", HwReportsTest.RDL.replace("@ 0x4", "@ 0x8"));
    JsonNode matrix = design.htm(1, ENG, system);
    assertThat(row(matrix, "FPGA/REQ-001").path("code_name").asText()).isEqualTo("ArtifactDrift");
    assertThat(row(matrix, "FPGA/REQ-001").path("reasons").toString()).contains("register_map:pac.rs");
    assertThat(row(matrix, "PWR/REQ-001").path("status").asText()).isEqualTo("unverified");
    assertThat(refused(409, "ArtifactDrift", () -> design.export(1, ENG, system)).details().get("requirements").toString()).contains("FPGA/REQ-001");
  }

  @Test
  void aBenchStepProvesARequirement() {
    UUID run = UUID.randomUUID();
    String step = "{'revision':'B','serial':'SN-001','steps_json':[{'name':'3V3 rail','expected':3.3,'tolerance_pct':3,'observed':%s}]}";
    hardware.save(1, ENG, system, "runs", run, body(step.formatted("3.31")));
    hardware.save(1, ENG, system, "traces", UUID.randomUUID(), body("{'requirement_key':'PWR/REQ-001','test_refs':['bench:3V3 rail']}"));
    assertThat(design.confirm(1, ENG, system, "PWR/REQ-001", "Measured").path("status").asText()).isEqualTo("verified");
    hardware.save(1, ENG, system, "runs", run, body("{'steps_json':[{'name':'3V3 rail','expected':3.3,'tolerance_pct':3,'observed':3.6}]}"));
    assertThat(row(design.htm(1, ENG, system), "PWR/REQ-001").path("reasons").toString()).contains("failed:bench:3V3 rail").contains("changed:bench:3V3 rail");
  }

  @Test
  void theRepositoryIsAskedOnlyForWorkThatIsPublic() {
    String vhdl = new String(HwReportsTest.file("synth_top.vhd"), StandardCharsets.UTF_8);
    when(github.source("KrasForge/Radian")).thenReturn(new SweGitHub.Source("c".repeat(40), Map.of("rtl/synth_top.vhd", vhdl, "regs/uart.rdl", HwReportsTest.RDL, "README.md", "x")));
    hardware.saveSystem(1, ENG, system, body("{'repo':'KrasForge/Radian'}"));
    JsonNode rtl = design.rtl(1, ENG, system, null);
    assertThat(rtl.path("matrix").path("top").asText()).isEqualTo("synth_top");
    assertThat(rtl.path("matrix").path("blocks")).isNotEmpty();
    assertThat(design.registers(1, ENG, system).path("maps").path(0).path("file").asText()).isEqualTo("regs/uart.rdl");

    SweGitHub silent = mock(SweGitHub.class);
    UUID secret = UUID.randomUUID();
    hardware.saveSystem(1, "pdk_nda_airgap", secret, body("{'name':'Secret','repo':'KrasForge/Radian'}"));
    HwDesignService inside = new HwDesignService(jdbc, hardware, silent, json);
    assertThat(inside.rtl(1, "pdk_nda_airgap", secret, null).path("source_problem").asText()).isEqualTo("enclave_stays_inside");
    inside.registers(1, "pdk_nda_airgap", secret);
    inside.htm(1, "pdk_nda_airgap", secret);
    verify(silent, never()).source(any());
    refused(404, "not_found", () -> inside.htm(1, ENG, secret));
    refused(404, "not_found", () -> inside.htm(2, ENG, system));
  }

  @Test
  void theRegistersOfASystemAreItsOwn() {
    UUID raid = UUID.randomUUID();
    hardware.save(1, ENG, system, "raid", raid, body("{'raid_kind':'risk','title':'Fab is late','likelihood_1_5':3,'impact_1_5':4}"));
    assertThat(hardware.board(1, ENG, system).path("raid").path(0).path("history").path(0).path("exposure").asInt()).isEqualTo(12);
    refused(422, "single_human_approver", () -> hardware.save(1, ENG, system, "daci", UUID.randomUUID(), body("{'topic':'x','driver':'y','approver':'agent'}")));
    hardware.save(1, ENG, system, "daci", UUID.randomUUID(), body("{'topic':'Regulator','driver':'agent'}"));
    refused(404, "not_found", () -> hardware.save(1, ENG, UUID.randomUUID(), "raid", UUID.randomUUID(), body("{'raid_kind':'issue','title':'x'}")));
    hardware.delete(1, ENG, "raid", raid);
    assertThat(hardware.board(1, ENG, system).path("raid")).isEmpty();
    assertThatThrownBy(() -> hardware.save(1, ENG, system, "nothing", raid, body("{}"))).hasMessage("not_found");
  }
}
