package com.modulo.integrations.techne;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisRuns;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.file.*;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.mockito.ArgumentCaptor;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/** The catalogue in the resources was printed by {@code techne playbook list}. */
class MissionControllerTest {
  private static final PraxisIdentity.Principal USER = new PraxisIdentity.Principal(42, "user-42");
  private final ObjectMapper json = new ObjectMapper();
  private final PraxisRuns runs = mock(PraxisRuns.class);
  private final AtomicInteger asked = new AtomicInteger();
  private volatile int status = 200;
  @TempDir Path files;
  private HttpServer worker;
  private MockMvc mvc;

  @BeforeEach void start() throws Exception {
    worker = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    var entries = (ObjectNode) json.readTree(Path.of("src/test/resources/techne/catalogue-v1.json").toFile());
    for (var entry : entries.path("playbooks")) {
      if (entry.path("name").asText().equals("implementer")) ((ObjectNode) entry).putArray("repositories").add("KrasForge/*");
      if (entry.path("name").asText().equals("security-auditor")) ((ObjectNode) entry).putArray("missing").add("chora");
    }
    byte[] catalogue = json.writeValueAsBytes(entries);
    worker.createContext("/v1/playbooks", exchange -> {
      asked.incrementAndGet();
      boolean known = "Bearer catalogue-token".equals(exchange.getRequestHeaders().getFirst("Authorization"));
      exchange.sendResponseHeaders(known ? status : 401, catalogue.length);
      exchange.getResponseBody().write(catalogue);
      exchange.close();
    });
    worker.start();
    Files.writeString(files.resolve("token"), "catalogue-token\n");
    when(runs.configured()).thenReturn(true);
    when(runs.start(any(), anyString(), any(), any())).thenReturn(json.createObjectNode().put("process_id", "p-1"));
    mvc = with(new MissionCatalogue(json, "http://127.0.0.1:" + worker.getAddress().getPort(), files.resolve("token").toString(), "", "", ""));
  }

  @AfterEach void stop() { worker.stop(0); }

  private MockMvc with(MissionCatalogue catalogue) {
    var identity = mock(PraxisIdentity.class);
    when(identity.current()).thenReturn(USER);
    return MockMvcBuilders.standaloneSetup(new MissionController(catalogue, new Missions(catalogue, runs, json), identity))
        .setControllerAdvice(new MissionController.Errors()).build();
  }

  private MockHttpServletRequestBuilder mission(String body) {
    return post("/api/missions").header("Idempotency-Key", "form-1").contentType("application/json").content(body);
  }

  @Test void listsWhatAPersonNeedsAndAsksTheWorkerOnce() throws Exception {
    for (int i = 0; i < 2; i++) {
      mvc.perform(get("/api/missions")).andExpect(status().isOk()).andExpect(jsonPath("$.configured").value(true))
          .andExpect(jsonPath("$.missions[0].command").value("/research"))
          .andExpect(jsonPath("$.missions[0].depths.deep.wall_seconds").value(1800))
          .andExpect(jsonPath("$.missions[0].capabilities").doesNotExist()).andExpect(jsonPath("$.missions[0].submit").doesNotExist());
    }
    assertEquals(1, asked.get());
  }

  @Test void exposesFullCanonicalTechneSlashCatalogueWithoutLeakingCapabilities() throws Exception {
    String body = mvc.perform(get("/api/missions")).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    var root = json.readTree(body);
    var commands = new java.util.LinkedHashSet<String>();
    for (var mission : root.path("missions")) {
      assertFalse(mission.has("capabilities"));
      assertFalse(mission.has("submit"));
      if (mission.path("command").isTextual()) commands.add(mission.path("command").asText());
    }
    assertEquals(
        java.util.Set.of("/audit", "/bounty-scout", "/autopsy", "/patch-verify", "/hunt",
            "/implement", "/verify-spec", "/sim-system", "/stress-test", "/doc-repo",
            "/research", "/onboard-pack", "/backfill", "/sentinel", "/co-design", "/capacity-tune"),
        commands);
  }

  @Test void whatAMissionMayDoComesFromTheCatalogueAndNotFromTheBrowser() throws Exception {
    mvc.perform(mission("{\"mission\":\"epistemic-researcher\",\"depth\":\"deep\",\"inputs\":{\"question\":\"Why  is\\nthe sky blue?\"},"
        + "\"capabilities\":[{\"resource\":\"*\"}],\"metadata\":{\"harness\":{\"profile\":\"other\"}},\"executor\":\"local\"}")).andExpect(status().isOk());
    var spec = ArgumentCaptor.forClass(ObjectNode.class);
    verify(runs).start(spec.capture(), eq("form-1"), eq(USER), eq(1800));
    var sent = spec.getValue();
    assertEquals("/research Why is the sky blue?", sent.path("objective").asText());
    assertEquals("harness", sent.path("executor").asText());
    assertEquals("epistemic-researcher", sent.at("/metadata/harness/profile").asText());
    assertTrue(sent.at("/metadata/harness/profile_sha256").asText().startsWith("sha256:"));
    assertEquals("deep", sent.at("/metadata/harness/depth").asText());
    assertTrue(sent.path("capabilities").size() > 1);
    assertFalse(sent.path("capabilities").toString().contains("\"*\""));
  }

  private static String implement(String more) {
    return "{\"mission\":\"implementer\",\"depth\":\"recon\",\"inputs\":{\"goal\":\"fix it\",\"verify\":\"git diff\"}," + more + "}";
  }

  @Test void saysWhatAMissionLacksAndWhichCodeItMayHave() throws Exception {
    mvc.perform(get("/api/missions")).andExpect(jsonPath("$.missions[?(@.command=='/audit')].missing[0]").value("chora"))
        .andExpect(jsonPath("$.missions[?(@.command=='/implement')].repositories[0]").value("KrasForge/*"));
  }

  @Test void handsTheRepositoryAndTheEnclaveToTechne() throws Exception {
    mvc.perform(mission(implement("\"repository\":{\"name\":\"KrasForge/Modulo\",\"ref\":\"main\"},\"enclave\":\"internal_eng\""))).andExpect(status().isOk());
    mvc.perform(mission(implement("\"repository\":{\"name\":\"KrasForge/Modulo\",\"ref\":\"\"}"))).andExpect(status().isOk());
    var spec = ArgumentCaptor.forClass(ObjectNode.class);
    verify(runs, times(2)).start(spec.capture(), anyString(), any(), any());
    var harness = spec.getAllValues().get(0).path("metadata").path("harness");
    assertEquals("{\"name\":\"KrasForge/Modulo\",\"ref\":\"main\"}", harness.path("repository").toString());
    assertEquals("internal_eng", harness.path("enclave").asText());
    assertEquals("recon", harness.path("depth").asText());
    harness = spec.getAllValues().get(1).path("metadata").path("harness");
    assertEquals("{\"name\":\"KrasForge/Modulo\"}", harness.path("repository").toString());
    assertFalse(harness.has("enclave"));
  }

  @ParameterizedTest
  @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
      "\"repository\":{\"name\":\"Other/Modulo\"} | repository_not_allowed",
      "\"repository\":{\"name\":\"KrasForge/../x\"} | invalid_repository",
      "\"repository\":{\"name\":\"KrasForge/Modulo\",\"ref\":\"--upload-pack=x\"} | invalid_repository",
      "\"repository\":\"KrasForge/Modulo\" | invalid_repository",
      "\"enclave\":\"moon\" | unknown_enclave"})
  void refusesOtherCodeAndOtherEnclaves(String more, String code) throws Exception {
    mvc.perform(mission(implement(more))).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value(code));
    verify(runs, never()).start(any(), any(), any(), any());
  }

  @Test void doesNotStartWhatLacksItsTools() throws Exception {
    mvc.perform(mission("{\"mission\":\"security-auditor\",\"depth\":\"recon\",\"inputs\":{\"target\":\"x\"}}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("mission_unavailable"));
    verify(runs, never()).start(any(), any(), any(), any());
  }

  @Test void aPlaybookWithoutDepthsRunsWithoutOne() throws Exception {
    mvc.perform(mission("{\"mission\":\"note-summary\",\"inputs\":{\"note\":\"text\"}}")).andExpect(status().isOk());
    var spec = ArgumentCaptor.forClass(ObjectNode.class);
    verify(runs).start(spec.capture(), anyString(), any(), any());
    assertFalse(spec.getValue().path("metadata").path("harness").has("depth"));
  }

  @ParameterizedTest
  @CsvSource(delimiter = '|', quoteCharacter = '~', value = {
      "{\"mission\":\"nothing\",\"inputs\":{}} | 404 | unknown_mission",
      "{\"mission\":\"epistemic-researcher\",\"inputs\":{\"question\":\"x\"}} | 400 | unknown_depth",
      "{\"mission\":\"epistemic-researcher\",\"depth\":\"endless\",\"inputs\":{\"question\":\"x\"}} | 400 | unknown_depth",
      "{\"mission\":\"note-summary\",\"depth\":\"deep\",\"inputs\":{\"note\":\"x\"}} | 400 | unknown_depth",
      "{\"mission\":\"epistemic-researcher\",\"depth\":\"deep\",\"inputs\":{\"question\":\" \"}} | 400 | missing_input",
      "{\"mission\":\"epistemic-researcher\",\"depth\":\"deep\",\"inputs\":{\"question\":\"x\",\"praxis.context\":1}} | 400 | unknown_input",
      "{\"mission\":\"epistemic-researcher\",\"depth\":\"deep\"} | 400 | invalid_inputs"})
  void refusesBeforeAnythingStarts(String body, int status, String code) throws Exception {
    mvc.perform(mission(body)).andExpect(status().is(status)).andExpect(jsonPath("$.code").value(code));
    verify(runs, never()).start(any(), any(), any());
  }

  @Test void withoutTechneThereAreNoMissionsAndWithoutAnAnswerAnError() throws Exception {
    with(new MissionCatalogue(json, "", "", "", "", "")).perform(get("/api/missions"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.configured").value(false));
    status = 500;
    mvc.perform(get("/api/missions")).andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("techne_unavailable"));
  }

  @Test void pausesRunningMissionAtTurnBoundaryAndResumesSuspendedMission() throws Exception {
    when(runs.inspect("run-42", USER)).thenReturn(
        json.createObjectNode().put("process_id", "run-42").put("attempt_id", "att-1").put("state", "running"),
        json.createObjectNode().put("process_id", "run-42").put("attempt_id", "att-1").put("state", "suspended"));
    when(runs.control("run-42", "att-1", "suspend", USER)).thenReturn(json.createObjectNode().put("accepted", true));
    when(runs.control("run-42", "att-1", "resume", USER)).thenReturn(json.createObjectNode().put("accepted", true));

    mvc.perform(post("/api/missions/run-42/pause"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.process_id").value("run-42"))
        .andExpect(jsonPath("$.status").value("harness_paused"))
        .andExpect(jsonPath("$.state").value("suspended"))
        .andExpect(jsonPath("$.paused").value(true));
    verify(runs).control("run-42", "att-1", "suspend", USER);

    mvc.perform(post("/api/missions/run-42/resume"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.process_id").value("run-42"))
        .andExpect(jsonPath("$.status").value("resumed"))
        .andExpect(jsonPath("$.state").value("running"))
        .andExpect(jsonPath("$.resumed").value(true));
    verify(runs).control("run-42", "att-1", "resume", USER);
  }

  @Test void pauseAndResumeDegradeGracefullyForInactiveStatesAndRejectBadRunIds() throws Exception {
    when(runs.inspect("run-done", USER)).thenReturn(
        json.createObjectNode().put("process_id", "run-done").put("attempt_id", "att-9").put("state", "completed"));
    when(runs.inspect("run-paused", USER)).thenReturn(
        json.createObjectNode().put("process_id", "run-paused").put("attempt_id", "att-2").put("state", "suspended"));

    mvc.perform(post("/api/missions/run-done/pause"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.paused").value(false))
        .andExpect(jsonPath("$.state").value("completed"));
    mvc.perform(post("/api/missions/run-done/resume"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.resumed").value(false))
        .andExpect(jsonPath("$.state").value("completed"));
    mvc.perform(post("/api/missions/run-paused/pause"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.paused").value(true))
        .andExpect(jsonPath("$.status").value("harness_paused"));
    verify(runs, never()).control(anyString(), anyString(), anyString(), any());

    mvc.perform(post("/api/missions/bad!id/pause"))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.code").value("invalid_run_id"));
  }
}
