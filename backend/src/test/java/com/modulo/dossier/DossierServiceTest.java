package com.modulo.dossier;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxFeeds;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.integrations.noesis.NoesisInbox;
import java.nio.charset.StandardCharsets;
import java.util.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** The reports and the proof were written by the code of Noesis and Logos. */
@Testcontainers
class DossierServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static final ObjectMapper JSON = new ObjectMapper();
  static JdbcTemplate jdbc;
  final McpClient noesis = mock(McpClient.class), metron = mock(McpClient.class);
  DossierService dossiers;

  @BeforeAll static void migrate() {
    var source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    jdbc = new JdbcTemplate(source);
    jdbc.update("insert into users(id, username) values (1, 'one'), (2, 'two')");
  }

  @BeforeEach void start() {
    jdbc.update("delete from dossiers");
    var inbox = mock(NoesisInbox.class);
    when(inbox.polled()).thenReturn(true);
    when(inbox.client()).thenReturn(noesis);
    var feeds = mock(InboxFeeds.class);
    when(feeds.reviewer()).thenReturn(Optional.of(1L));
    dossiers = new DossierService(jdbc, JSON, inbox, metron, feeds);
  }

  @Test void aDocumentIsKeptOnceHoweverItIsWritten() throws Exception {
    String report = file("dossier/report-1.json");
    var one = dossiers.keep(2, report);
    var again = dossiers.keep(2, JSON.readTree(report).toString());
    assertEquals(one, again);
    assertEquals(List.of(one), dossiers.list(2));
    assertEquals("Übernahmen 2024 🚀", one.title());
    assertEquals(1, one.revision());
    assertEquals("digest", one.integrity());
    assertEquals(JSON.readTree(report), JSON.readTree(dossiers.body(2, one.sha256())));
    // Two revisions are two documents of one series.
    var next = dossiers.keep(2, file("dossier/report-2.json"));
    assertNotEquals(one.sha256(), next.sha256());
    assertEquals(one.series(), next.series());
    // Another account has none of it.
    assertEquals(List.of(), dossiers.list(1));
    assertThrows(DossierException.class, () -> dossiers.body(1, one.sha256()));
    assertFalse(dossiers.delete(1, one.sha256()));
    assertTrue(dossiers.delete(2, one.sha256()));
  }

  @Test void proofsAndEvidenceAreRecognised() throws Exception {
    var proof = dossiers.keep(1, file("dossier/proof.json"));
    assertEquals(List.of(DossierFormat.PROOF, "policy/RetryBudget", "digest"), List.of(proof.kind(), proof.series(), proof.integrity()));
    var bundle = dossiers.keep(1, file("evidence/bundle.json"));
    assertEquals(List.of(DossierFormat.BUNDLE, "Acme acquired Beta in 2024."), List.of(bundle.kind(), bundle.title()));
    // Only who has Metron's key can check its seal, and the entry says so.
    var run = dossiers.keep(1, "{\"contract\":\"metron.wap-receipt-v1\",\"asset\":\"fx_rates\",\"status\":\"published\",\"signature\":{\"value\":\"x\"}}");
    assertEquals("unchecked", run.integrity());
  }

  @Test void whatWasChangedOrIsSomethingElseIsRefused() throws Exception {
    for (String name : List.of("dossier/report-1.json", "dossier/proof.json", "evidence/bundle.json")) {
      String text = file(name), changed = text.replace("2024", "2023").replace("VERIFIED_BOUNDED", "PROVEN_UNBOUNDED");
      assertNotEquals(text, changed, name);
      assertEquals("DossierInvalid", assertThrows(DossierException.class, () -> dossiers.keep(1, changed), name).getReason());
    }
    for (String text : List.of("", "[]", "{}", "{\"contract\":\"other\"}", file("dossier/proof.json") + "{}",
        "{\"contract\":\"metron.wap-receipt-v1\",\"asset\":\"a\",\"asset\":\"b\"}", "{\"contract\":\"metron.wap-receipt-v1\"}")) {
      assertThrows(DossierException.class, () -> dossiers.keep(1, text), text);
    }
    assertEquals(List.of(), dossiers.list(1));
  }

  @Test void onlyTheReviewerFetchesFromNoesisAndMetron() throws Exception {
    when(noesis.call(eq("export_authored_report"), any())).thenReturn(JSON.readTree(file("dossier/report-2.json")));
    when(metron.call(eq("get_contract_and_schema"), any())).thenReturn(JSON.readTree("{\"asset\":\"fx_rates\",\"title\":\"Exchange rates\"}"));
    when(metron.call(eq("list_assets_and_lineage"), any())).thenReturn(JSON.readTree("{\"assets\":[{\"asset\":\"fx_rates\"}]}"));
    assertEquals(new DossierService.Sources(true, true), dossiers.sources(1));
    assertEquals(new DossierService.Sources(false, false), dossiers.sources(2));
    assertThrows(DossierException.class, () -> dossiers.fetchReport(2, "public", "report:1"));
    assertThrows(DossierException.class, () -> dossiers.fetchTable(2, "fx_rates"));
    assertThrows(DossierException.class, () -> dossiers.tables(2));
    verifyNoInteractions(noesis, metron);

    assertEquals(2, dossiers.fetchReport(1, "public", "report:1").revision());
    verify(noesis).call("export_authored_report", Map.of("namespace", "public", "report_id", "report:1"));
    assertEquals("Exchange rates", dossiers.fetchTable(1, "fx_rates").title());

    // An upstream that changes a report on the way is refused as well.
    ObjectNode forged = (ObjectNode) JSON.readTree(file("dossier/report-1.json"));
    ((ObjectNode) forged.at("/report/content")).put("title", "Something else");
    when(noesis.call(eq("export_authored_report"), any())).thenReturn(forged);
    assertEquals("DossierInvalid", assertThrows(DossierException.class, () -> dossiers.fetchReport(1, "public", "report:1")).getReason());
    when(noesis.call(eq("export_authored_report"), any())).thenThrow(new IllegalStateException("down"));
    assertEquals("DossierSourceUnavailable", assertThrows(DossierException.class, () -> dossiers.fetchReport(1, "public", "report:1")).getReason());
  }

  private static String file(String name) throws Exception {
    try (var in = DossierServiceTest.class.getResourceAsStream("/" + name)) {
      return new String(in.readAllBytes(), StandardCharsets.UTF_8);
    }
  }
}
