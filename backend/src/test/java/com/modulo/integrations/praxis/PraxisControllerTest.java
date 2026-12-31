package com.modulo.integrations.praxis;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.asyncDispatch;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.content;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.request;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.audit.AuditEventService;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

class PraxisControllerTest {
  private final ObjectMapper json = new ObjectMapper();
  private final PraxisClient client = mock(PraxisClient.class);
  private final PraxisIdentity identity = mock(PraxisIdentity.class);
  private final PraxisSubmissions submissions = mock(PraxisSubmissions.class);
  private final PraxisStreamStore streams = mock(PraxisStreamStore.class);
  private final AuditEventService audit = mock(AuditEventService.class);
  private final PraxisProperties properties = new PraxisProperties();
  private PraxisController controller;
  private MockMvc mvc;

  @BeforeEach
  @SuppressWarnings("unchecked")
  void setUp() {
    ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getIfAvailable()).thenReturn(client);
    when(identity.current()).thenReturn(new PraxisIdentity.Principal(42, "user-42"));
    when(submissions.owns(eq(42L), anyString())).thenReturn(true);
    controller = new PraxisController(clients, identity, submissions, properties, json,
        new PraxisApprovals(clients, identity, submissions, audit, json, null, null), streams);
    mvc = MockMvcBuilders.standaloneSetup(controller).setControllerAdvice(new PraxisErrors())
        .defaultRequest(get("/").accept(MediaType.APPLICATION_JSON)).build();
  }

  private ObjectNode process(String executor, String state, boolean verified, String outcome) {
    ObjectNode process = json.createObjectNode().put("process_id", "p-1").put("attempt_id", "a-1").put("state", state);
    process.putObject("spec").put("executor", executor);
    if (outcome != null) process.putObject("result").putObject("outcome").put("status", outcome).put("reason", "fake.completed");
    else process.putNull("result");
    process.putObject("verification").put("approved", verified).putArray("required_failures").add("tests");
    return process;
  }

  @Test
  void aTaskOfInternalEngineeringGetsWhatTheDeploymentAllowsAndNoOther() throws Exception {
    String process = java.util.UUID.randomUUID().toString();
    when(client.submit(any(), anyString(), anyString())).thenReturn(json.createObjectNode().put("process_id", process));
    when(client.submitGraph(any(), anyString(), anyString())).thenReturn(
        (ObjectNode) json.readTree("{\"nodes\":{\"mission\":\"" + process + "\"}}"));
    String own = ",\"capabilities\":[{\"resource\":\"secret\",\"scope\":\"x\"}]}";
    send("internal_eng", "harness", own); // nothing is configured
    properties.setTaskNetwork(true);
    properties.setTaskTools(List.of("server/server_status"));
    properties.setTaskSecrets(List.of("github/agent"));
    properties.setTaskHint("Clone into repo/.");
    send("personal_vault", "harness", own);
    send("internal_eng", "claude", own);
    verify(client, never()).submitGraph(any(), any(), any());

    send("internal_eng", "harness", own);
    ArgumentCaptor<ObjectNode> graph = ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submitGraph(graph.capture(), eq("form-1"), eq("user-42"));
    var node = graph.getValue().path("nodes").path(0);
    assertThat(node.path("authority").toString())
        .isEqualTo("{\"fs_stage_write\":[\".\"],\"mcp_scopes\":[\"server/server_status\"],\"net_egress_fqdns\":[\"*\"],\"secret_handles\":[\"github/agent\"]}");
    assertThat(node.at("/spec/inputs/access").asText()).isEqualTo("Clone into repo/.");
    assertThat(node.path("spec").has("capabilities")).isFalse();
  }

  @Test
  void aTaskOnTheOwnersDevicesHasNoWayOut() throws Exception {
    String process = java.util.UUID.randomUUID().toString();
    when(client.submitGraph(any(), anyString(), anyString())).thenReturn(
        (ObjectNode) json.readTree("{\"nodes\":{\"mission\":\"" + process + "\"}}"));
    properties.setTaskNetwork(true);
    properties.setTaskTools(List.of("server/server_status"));
    properties.setTaskSecrets(List.of("github/agent"));
    properties.setTaskHint("Clone into repo/.");
    refuseDevices("internal_eng", "harness"); // the deployment has none
    properties.setTaskDeviceTools(List.of("device/device_status"));
    properties.setTaskDeviceHint("No internet.");
    refuseDevices("personal_vault", "harness");
    refuseDevices("internal_eng", "claude");
    verify(client, never()).submitGraph(any(), any(), any());

    send("internal_eng", "harness", ",\"devices\":true}");
    ArgumentCaptor<ObjectNode> graph = ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submitGraph(graph.capture(), eq("form-1"), eq("user-42"));
    var node = graph.getValue().path("nodes").path(0);
    assertThat(node.path("authority").toString()).isEqualTo("{\"fs_stage_write\":[\".\"],\"mcp_scopes\":[\"device/device_status\"]}");
    assertThat(node.at("/spec/inputs/access").asText()).isEqualTo("No internet.");
  }

  private void refuseDevices(String enclave, String executor) throws Exception {
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "form-1")
        .content("{\"objective\":\"Look\",\"executor\":\"" + executor + "\",\"enclave\":\"" + enclave + "\",\"devices\":true}"))
        .andExpect(status().is4xxClientError());
  }

  private void send(String enclave, String executor, String more) throws Exception {
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "form-1")
        .content("{\"objective\":\"Look\",\"executor\":\"" + executor + "\",\"enclave\":\"" + enclave + "\"" + more)).andExpect(status().is2xxSuccessful());
  }

  @Test
  void theDelegatedIdentityComesFromTheSessionNeverFromTheRequest() throws Exception {
    when(client.submit(any(), anyString(), anyString())).thenReturn(
        json.createObjectNode().put("process_id", "p-1").put("state", "pending").put("duplicate", false));

    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON)
            .header("Idempotency-Key", "form-1").header("X-Praxis-On-Behalf-Of", "admin")
            .content("{\"objective\":\"Summarize\",\"executor\":\"fake\",\"onBehalfOf\":\"admin\","
                + "\"capabilities\":[{\"resource\":\"*\"}],\"environment\":{\"X\":\"1\"},\"publish\":true,\"requiredOutputs\":[\"docs/report.md\",\"docs/report.md\"]}"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.process_id").value("p-1"));

    ArgumentCaptor<ObjectNode> spec = ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submit(spec.capture(), eq("form-1"), eq("user-42"));
    assertThat(spec.getValue().has("capabilities")).isFalse();
    assertThat(spec.getValue().has("environment")).isFalse();
    assertThat(spec.getValue().path("metadata").path("praxis_host").path("publish").asBoolean()).isTrue();
    assertThat(spec.getValue().path("contract").toString()).isEqualTo("{\"required_outputs\":[\"docs/report.md\"]}");
    verify(submissions).record(42, "p-1", "form-1", "Summarize", "fake", true);
    verify(streams).subscribe(42, "p-1", "user-42");
  }

  @Test
  void submissionsNeedAnIdempotencyKeyAndAConfiguredExecutor() throws Exception {
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON)
            .content("{\"objective\":\"x\",\"executor\":\"fake\"}"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("idempotency_key_required"));
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "k")
            .content("{\"objective\":\"x\",\"executor\":\"rogue\"}"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("unknown_executor"));
    verify(client, never()).submit(any(), anyString(), anyString());
  }

  @Test
  void aTaskSaysWhatItMustDeliverBeforeItsResultCanBePublished() throws Exception {
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "k")
            .content("{\"objective\":\"x\",\"executor\":\"fake\",\"publish\":true}"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("contract_required"));
    for (String outputs : List.of("\"a\"", "[\"\"]", "[1]", "[\"/etc/passwd\"]", "[\"../a\"]", "[\"a/../b\"]", "[\"a/..\"]",
        "[\".\"]", "[\".praxis/effects/1.json\"]", "[\"a\\\\b\"]", "[\"a\\nb\"]")) {
      mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "k")
              .content("{\"objective\":\"x\",\"executor\":\"fake\",\"requiredOutputs\":" + outputs + "}"))
          .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_required_outputs"));
    }
    verify(client, never()).submit(any(), anyString(), anyString());
  }

  @Test
  void executorOutcomeIsReportedSeparatelyFromVerification() throws Exception {
    when(client.inspect("p-1", "user-42")).thenReturn(process("fake", "completed", false, "completed"));

    mvc.perform(get("/api/praxis/processes/p-1"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.summary.finished").value(true))
        .andExpect(jsonPath("$.summary.execution.status").value("completed"))
        .andExpect(jsonPath("$.summary.verification.available").value(true))
        .andExpect(jsonPath("$.summary.verification.approved").value(false))
        .andExpect(jsonPath("$.summary.verification.requiredFailures[0]").value("tests"))
        .andExpect(jsonPath("$.summary.publishable").value(false))
        .andExpect(jsonPath("$.controls.cancel.supported").value(true))
        .andExpect(jsonPath("$.controls.cancel.available").value(false));
  }

  @Test
  void controlsTheExecutorDoesNotSupportAreRefusedWithoutCallingPraxis() throws Exception {
    when(client.inspect("p-1", "user-42")).thenReturn(process("claude", "running", false, null));

    mvc.perform(get("/api/praxis/processes/p-1"))
        .andExpect(jsonPath("$.controls.cancel.supported").value(false))
        .andExpect(jsonPath("$.controls.cancel.reason").value("executor_unsupported"));
    mvc.perform(post("/api/praxis/processes/p-1/control").contentType(MediaType.APPLICATION_JSON)
            .content("{\"operation\":\"cancel\",\"attemptId\":\"a-1\"}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("control_unsupported_by_executor"));
    verify(client, never()).control(anyString(), anyString(), anyString(), any(), any(), anyString());
  }

  @Test
  void harnessExecutorSupportsSuspendAndResumeControls() throws Exception {
    when(client.inspect("p-h", "user-42")).thenReturn(
        process("harness", "running", false, null),
        process("harness", "suspended", false, null));
    when(client.control("p-h", "a-1", "suspend", null, "self", "user-42")).thenReturn(json.createObjectNode().put("ok", true));
    when(client.control("p-h", "a-1", "resume", null, "self", "user-42")).thenReturn(json.createObjectNode().put("ok", true));

    mvc.perform(post("/api/praxis/processes/p-h/control").contentType(MediaType.APPLICATION_JSON)
            .content("{\"operation\":\"suspend\",\"attemptId\":\"a-1\"}"))
        .andExpect(status().isOk());
    mvc.perform(post("/api/praxis/processes/p-h/control").contentType(MediaType.APPLICATION_JSON)
            .content("{\"operation\":\"resume\",\"attemptId\":\"a-1\"}"))
        .andExpect(status().isOk());
    verify(client).control("p-h", "a-1", "suspend", null, "self", "user-42");
    verify(client).control("p-h", "a-1", "resume", null, "self", "user-42");
  }

  @Test
  void aParkedTaskWaitsForItsQuotaUnlessItsOwnerDecidesOtherwise() throws Exception {
    ObjectNode parked = process("harness", "suspended", false, null);
    parked.putObject("quota").put("parked_until_epoch_sec", 1798618200).put("pool_id", "ultra_gemini").put("window", "5h");
    when(client.inspect("p-1", "user-42")).thenAnswer(call -> parked.deepCopy());
    when(client.quotaResume("p-1", "a-1", "floor", "user-42")).thenReturn(json.createObjectNode().put("applied", true));

    mvc.perform(get("/api/praxis/processes/p-1"))
        .andExpect(jsonPath("$.quota.pool_id").value("ultra_gemini"))
        .andExpect(jsonPath("$.controls.quota_resume.available").value(true))
        .andExpect(jsonPath("$.controls.resume.available").value(false))
        .andExpect(jsonPath("$.controls.resume.reason").value("quota_parked"));
    mvc.perform(post("/api/praxis/processes/p-1/control").contentType(MediaType.APPLICATION_JSON)
            .content("{\"operation\":\"quota_resume\",\"mode\":\"floor\",\"attemptId\":\"a-1\"}"))
        .andExpect(status().isOk());
    verify(client).quotaResume("p-1", "a-1", "floor", "user-42");
    mvc.perform(post("/api/praxis/processes/p-1/control").contentType(MediaType.APPLICATION_JSON)
            .content("{\"operation\":\"quota_resume\",\"mode\":\"credits\",\"attemptId\":\"a-1\"}"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_quota_mode"));
  }

  @Test
  void quotaIsAskedForThePersonAndIsEmptyWithAPraxisWithoutPools() throws Exception {
    when(client.quota("user-42")).thenReturn(json.readTree("{\"available\":true,\"floor_pct\":20,\"pools\":[{\"id\":\"claude_max\"}],\"parked\":[]}"))
        .thenThrow(new PraxisException(404, "route_not_found", null, null))
        .thenThrow(new PraxisException(503, "praxis_unavailable", null, null));
    mvc.perform(get("/api/praxis/quota/status")).andExpect(status().isOk()).andExpect(jsonPath("$.pools[0].id").value("claude_max"));
    mvc.perform(get("/api/praxis/quota/status")).andExpect(status().isOk())
        .andExpect(jsonPath("$.available").value(false)).andExpect(jsonPath("$.pools").isEmpty());
    mvc.perform(get("/api/praxis/quota/status")).andExpect(status().isServiceUnavailable());
  }

  @Test
  void aTaskCarriesItsEnclaveAndOnlyAKnownOne() throws Exception {
    when(client.submit(any(), anyString(), anyString())).thenReturn(
        json.createObjectNode().put("process_id", "p-1").put("state", "pending").put("duplicate", false));
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "form-1")
            .content("{\"objective\":\"Read\",\"executor\":\"harness\",\"enclave\":\"pdk_nda_airgap\"}")).andExpect(status().isOk());
    org.mockito.ArgumentCaptor<ObjectNode> spec = org.mockito.ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submit(spec.capture(), anyString(), anyString());
    assertThat(spec.getValue().at("/metadata/harness/enclave").asText()).isEqualTo("pdk_nda_airgap");
    mvc.perform(post("/api/praxis/processes").contentType(MediaType.APPLICATION_JSON).header("Idempotency-Key", "form-2")
            .content("{\"objective\":\"Read\",\"executor\":\"harness\",\"enclave\":\"cloud\"}"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("unknown_enclave"));
  }

  @Test
  void praxisConflictsPassThroughAndItsAuthenticationFailuresDoNotLookLikeASessionProblem() throws Exception {
    when(client.inspect("p-1", "user-42")).thenReturn(process("fake", "running", false, null));
    when(client.control(eq("p-1"), eq("stale"), eq("cancel"), any(), eq("self"), eq("user-42")))
        .thenThrow(new PraxisException(409, "stale_process_attempt", null, null));
    when(client.approvals("p-1", "user-42")).thenThrow(new PraxisException(401, "authentication_required", null, null));
    when(client.publish("p-1", "user-42")).thenThrow(new PraxisException(429, "rate_limited", null, "12"));

    mvc.perform(post("/api/praxis/processes/p-1/control").contentType(MediaType.APPLICATION_JSON)
            .content("{\"operation\":\"cancel\",\"attemptId\":\"stale\"}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("stale_process_attempt"));
    mvc.perform(get("/api/praxis/processes/p-1/approvals"))
        .andExpect(status().isBadGateway()).andExpect(jsonPath("$.code").value("praxis_authentication_failed"));
    mvc.perform(post("/api/praxis/processes/p-1/publication"))
        .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "12"));
  }

  @Test
  void approvalDecisionsCarryVersionAttemptAndReason() throws Exception {
    when(client.decide(anyString(), anyString(), any(Long.class), anyString(), anyBoolean(), anyString(), anyString()))
        .thenReturn(json.createObjectNode());
    mvc.perform(post("/api/praxis/processes/p-1/approvals").contentType(MediaType.APPLICATION_JSON)
            .content("{\"effectId\":\"e-1\",\"version\":2,\"attemptId\":\"a-1\",\"approved\":false,\"reason\":\"Wrong target\"}"))
        .andExpect(status().isOk());
    verify(client).decide("p-1", "e-1", 2, "a-1", false, "Wrong target", "user-42");
    verify(audit).record(eq(PraxisApprovals.AUDIT_EVENT), any(), any(), any(), eq("REJECTED"), any(), anyString());

    when(client.decide(eq("p-1"), eq("e-1"), eq(2L), eq("stale"), anyBoolean(), anyString(), eq("user-42")))
        .thenThrow(new PraxisException(409, "stale_process_attempt", null, null));
    mvc.perform(post("/api/praxis/processes/p-1/approvals").contentType(MediaType.APPLICATION_JSON)
            .content("{\"effectId\":\"e-1\",\"version\":2,\"attemptId\":\"stale\",\"approved\":true,\"reason\":\"ok\"}"))
        .andExpect(status().isConflict()).andExpect(jsonPath("$.code").value("stale_process_attempt"));
    verify(audit, never()).record(any(), any(), any(), any(), eq("APPROVED"), any(), any());

    mvc.perform(post("/api/praxis/processes/p-1/approvals").contentType(MediaType.APPLICATION_JSON)
            .content("{\"effectId\":\"e-1\",\"version\":2,\"attemptId\":\"a-1\",\"approved\":true}"))
        .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("reason_required"));
  }

  @Test
  void liveEventsAreRelayedWithPraxisCursorsAndEndWhenTheProcessFinishes() throws Exception {
    String upstream = "id: 3\nevent: praxis\ndata: {\"cursor\": 3, \"event\": {\"process_id\": \"p-1\", \"type\": \"process.created\"}}\n\n"
        + "id: 8\nevent: praxis\ndata: {\"cursor\": 8, \"event\": {\"process_id\": \"p-1\", \"type\": \"process.completed\"}}\n\n";
    when(client.events("p-1", 2, false, "user-42")).thenReturn(new PraxisClient.EventStream(
        new ByteArrayInputStream(upstream.getBytes(StandardCharsets.UTF_8)), "p-1", 2, false, json));

    var started = mvc.perform(get("/api/praxis/processes/p-1/events").header("Last-Event-ID", "2")
            .accept(MediaType.TEXT_EVENT_STREAM))
        .andExpect(request().asyncStarted()).andReturn();
    Thread.sleep(200);
    String body = mvc.perform(asyncDispatch(started)).andExpect(status().isOk()).andReturn().getResponse().getContentAsString();
    assertThat(body).contains("id:3", "id:8", "event:praxis", "process.completed", "event:end");
    assertThat(body.indexOf("id:3")).isLessThan(body.indexOf("id:8"));
  }

  @Test
  void aStreamRefusedByPraxisIsAnOrdinaryHttpError() throws Exception {
    when(client.events("p-1", 0, false, "user-42")).thenThrow(new PraxisException(429, "stream_limited", null, "3"));
    mvc.perform(get("/api/praxis/processes/p-1/events").accept(MediaType.TEXT_EVENT_STREAM, MediaType.APPLICATION_JSON))
        .andExpect(status().isTooManyRequests()).andExpect(header().string("Retry-After", "3"))
        .andExpect(jsonPath("$.code").value("stream_limited"));
  }

  @Test
  void aDisabledIntegrationSaysSo() throws Exception {
    @SuppressWarnings("unchecked")
    ObjectProvider<PraxisClient> none = mock(ObjectProvider.class);
    MockMvc disabled = MockMvcBuilders.standaloneSetup(
        new PraxisController(none, identity, submissions, new PraxisProperties(), json,
            new PraxisApprovals(none, identity, submissions, audit, json, null, null), streams))
        .setControllerAdvice(new PraxisErrors())
        .defaultRequest(get("/").accept(MediaType.APPLICATION_JSON)).build();
    disabled.perform(get("/api/praxis/status")).andExpect(jsonPath("$.configured").value(false))
        .andExpect(jsonPath("$.executors.claude").isEmpty());
    disabled.perform(get("/api/praxis/processes/p-1"))
        .andExpect(status().isServiceUnavailable()).andExpect(jsonPath("$.code").value("praxis_not_configured"));
    disabled.perform(get("/api/praxis/approvals"))
        .andExpect(status().isOk()).andExpect(jsonPath("$.configured").value(false))
        .andExpect(jsonPath("$.approvals").isEmpty());
    verify(submissions, never()).list(any(Long.class));
  }

  @Test
  void streamReplaysOnlyTheSignedInUsersEventsAndAdvancesPastSettledRowsOnly() throws Exception {
    List<Map<String, Object>> rows = new java.util.ArrayList<>();
    for (long id = 11; id <= 13; id++) {
      Map<String, Object> row = new java.util.LinkedHashMap<>();
      row.put("id", id);
      row.put("processId", "p-1");
      row.put("cursor", id - 10);
      row.put("settled", id < 13);
      rows.add(row);
    }
    when(streams.replay(42, 10, null)).thenReturn(rows);
    mvc.perform(get("/api/praxis/stream").param("after", "10"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.events.length()").value(3))
        .andExpect(jsonPath("$.events[0].settled").doesNotExist())
        .andExpect(jsonPath("$.next").value(12))
        .andExpect(jsonPath("$.complete").value(true));
    mvc.perform(get("/api/praxis/stream").param("after", "-1")).andExpect(status().is4xxClientError());
    mvc.perform(get("/api/praxis/stream").param("processId", "../x")).andExpect(status().is4xxClientError());
  }
}
