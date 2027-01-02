package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.observability.HttpTracing;
import com.modulo.observability.RecordedSpans;
import com.modulo.security.AuthenticatedUserService;
import com.sun.net.httpserver.HttpServer;
import io.opentelemetry.api.OpenTelemetry;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.mock.web.MockHttpServletRequest;

class NoesisDistillControllerTest {
  @TempDir Path temp;
  private final ObjectMapper json = new ObjectMapper();

  private Path writeCredentials(String content) throws Exception {
    Path file = temp.resolve("creds-" + System.nanoTime() + ".json");
    Files.writeString(file, content);
    Files.setPosixFilePermissions(file,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    return file;
  }

  // tool-allowlist-reconcile/REQ-004
  @Test
  void routesDistillThroughDedicatedEndpointAndPreservesCustodyAndTlp() throws Exception {
    String token = "d".repeat(32);
    Path creds = writeCredentials("{\"7\":{\"internal_eng\":{\"token\":\"" + token + "\"}}}");
    AtomicReference<String> calledTool = new AtomicReference<>();
    AtomicReference<JsonNode> calledArgs = new AtomicReference<>();
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      try {
        JsonNode body = json.readTree(exchange.getRequestBody());
        String method = body.path("method").asText();
        if (method.equals("notifications/initialized")) {
          exchange.sendResponseHeaders(202, -1);
          return;
        }
        String reply;
        if (method.equals("initialize")) {
          reply = "{\"jsonrpc\":\"2.0\",\"id\":" + body.path("id").asInt()
              + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}";
        } else {
          calledTool.set(body.path("params").path("name").asText());
          calledArgs.set(body.path("params").path("arguments"));
          reply = "{\"jsonrpc\":\"2.0\",\"id\":" + body.path("id").asInt()
              + ",\"result\":{\"structuredContent\":{\"ok\":true,\"custody_tier\":\"internal_eng\"}}}";
        }
        byte[] bytes = reply.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Mcp-Session-Id", "distill-1");
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
      } finally {
        exchange.close();
      }
    });
    server.start();
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(
          json, "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", creds.toString());
      AuthenticatedUserService users = mock(AuthenticatedUserService.class);
      when(users.requireUserId()).thenReturn(7L);
      NoesisDistillController distillController = new NoesisDistillController(users, bridge, json);
      NoesisIntakeController intakeController = new NoesisIntakeController(users, bridge, json);

      // Intake /call MUST reject distill_session_artifacts
      MockHttpServletRequest intakeReq = new MockHttpServletRequest("POST", "/api/integrations/noesis/intake/call");
      intakeReq.setContent("{\"tool\":\"distill_session_artifacts\",\"arguments\":{}}".getBytes(StandardCharsets.UTF_8));
      var rejected = assertThrows(NoesisIntakeBridge.BridgeException.class, () -> intakeController.call(intakeReq));
      assertEquals("NOESIS_TOOL_UNSUPPORTED", rejected.code());
      assertEquals(HttpStatus.BAD_REQUEST, rejected.status());

      // Dedicated /distill endpoint routes distill_session_artifacts and preserves custody_tier & tlp_level
      MockHttpServletRequest distillReq = new MockHttpServletRequest("POST", "/api/integrations/noesis/distill");
      distillReq.setContent(("{\"session_bundle\":{\"session_id\":\"s-1\","
          + "\"custody_tier\":\"internal_eng\",\"tlp_level\":\"TLP:AMBER\"}}")
          .getBytes(StandardCharsets.UTF_8));
      var response = distillController.distill(distillReq);
      assertEquals(HttpStatus.OK, response.getStatusCode());
      assertEquals("distill_session_artifacts", calledTool.get());
      assertEquals("internal_eng", calledArgs.get().path("session_bundle").path("custody_tier").asText());
      assertEquals("TLP:AMBER", calledArgs.get().path("session_bundle").path("tlp_level").asText());
      assertEquals("internal_eng", calledArgs.get().path("target_custody_tier").asText());

      // Custody tier mutation MUST fail closed
      MockHttpServletRequest mutateReq = new MockHttpServletRequest("POST", "/api/integrations/noesis/distill");
      mutateReq.setContent(("{\"session_bundle\":{\"session_id\":\"s-2\","
          + "\"custody_tier\":\"personal_vault\",\"tlp_level\":\"TLP:RED\"},"
          + "\"target_custody_tier\":\"internal_eng\"}")
          .getBytes(StandardCharsets.UTF_8));
      var mutateErr = assertThrows(NoesisIntakeBridge.BridgeException.class, () -> distillController.distill(mutateReq));
      assertEquals("CUSTODY_EGRESS_DENIED", mutateErr.code());
      assertEquals(HttpStatus.FORBIDDEN, mutateErr.status());

      // Monotonic TLP downgrade MUST fail closed
      MockHttpServletRequest downgradeReq = new MockHttpServletRequest("POST", "/api/integrations/noesis/distill");
      downgradeReq.setContent(("{\"session_bundle\":{\"session_id\":\"s-3\","
          + "\"custody_tier\":\"personal_vault\",\"tlp_level\":\"TLP:RED\"},"
          + "\"target_tlp\":\"TLP:AMBER\"}")
          .getBytes(StandardCharsets.UTF_8));
      var downgradeErr = assertThrows(NoesisIntakeBridge.BridgeException.class, () -> distillController.distill(downgradeReq));
      assertEquals("CUSTODY_EGRESS_DENIED", downgradeErr.code());
      assertEquals(HttpStatus.FORBIDDEN, downgradeErr.status());
    } finally {
      server.stop(0);
    }
  }

  // tool-allowlist-reconcile/REQ-005
  @Test
  void blocksCloudLlmEgressAndEmitsNoRemoteOtlpSpanForRestrictedTiers() throws Exception {
    String token = "r".repeat(32);
    Path creds = writeCredentials(
        "{\"7\":{\"internal_eng\":{\"token\":\"" + token + "\"},"
            + "\"personal_vault\":{\"token\":\"" + token + "\"},"
            + "\"engagement_airgap\":{\"token\":\"" + token + "\"},"
            + "\"pdk_nda_airgap\":{\"token\":\"" + token + "\"}}}");
    RecordedSpans recorded = new RecordedSpans();
    HttpTracing.use(recorded.telemetry);
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(json, "http://127.0.0.1:9999/mcp", creds.toString());
      for (String tier : List.of("personal_vault", "engagement_airgap", "pdk_nda_airgap")) {
        JsonNode req = json.readTree("{\"session_bundle\":{\"session_id\":\"sec-1\","
            + "\"custody_tier\":\"" + tier + "\",\"tlp_level\":\"TLP:RED\"},"
            + "\"allow_cloud_llm\":true}");
        var err = assertThrows(NoesisIntakeBridge.BridgeException.class,
            () -> bridge.distill(7L, tier, req));
        assertEquals("CUSTODY_EGRESS_DENIED", err.code());
        assertEquals(HttpStatus.FORBIDDEN, err.status());
        assertTrue(recorded.spans.isEmpty(), "OBS-INV-02: no remote OTLP span may be emitted for " + tier);

        JsonNode cloudProfileReq = json.readTree("{\"session_bundle\":{\"session_id\":\"sec-2\","
            + "\"custody_tier\":\"" + tier + "\",\"tlp_level\":\"TLP:RED\"},"
            + "\"model_profile\":\"openai-gpt-5-cloud\"}");
        var profileErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
            () -> bridge.distill(7L, tier, cloudProfileReq));
        assertEquals("CUSTODY_EGRESS_DENIED", profileErr.code());
        assertTrue(recorded.spans.isEmpty(), "OBS-INV-02: no remote OTLP span may be emitted for cloud profile");
      }

      // Allowed local-only distill on restricted tier MUST also emit zero remote OTLP spans
      AtomicReference<String> seenTraceparent = new AtomicReference<>();
      HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
      server.createContext("/mcp", exchange -> {
        try {
          String tp = exchange.getRequestHeaders().getFirst("traceparent");
          if (tp != null) seenTraceparent.set(tp);
          JsonNode body = json.readTree(exchange.getRequestBody());
          String method = body.path("method").asText();
          if (method.equals("notifications/initialized")) {
            exchange.sendResponseHeaders(202, -1);
            return;
          }
          String reply = method.equals("initialize")
              ? "{\"jsonrpc\":\"2.0\",\"id\":" + body.path("id").asInt()
                  + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}"
              : "{\"jsonrpc\":\"2.0\",\"id\":" + body.path("id").asInt()
                  + ",\"result\":{\"structuredContent\":{\"ok\":true}}}";
          byte[] bytes = reply.getBytes(StandardCharsets.UTF_8);
          exchange.getResponseHeaders().set("Content-Type", "application/json");
          exchange.getResponseHeaders().set("Mcp-Session-Id", "distill-local");
          exchange.sendResponseHeaders(200, bytes.length);
          exchange.getResponseBody().write(bytes);
        } finally {
          exchange.close();
        }
      });
      server.start();
      try {
        NoesisIntakeBridge live = new NoesisIntakeBridge(
            json, "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", creds.toString());
        JsonNode localReq = json.readTree("{\"session_bundle\":{\"session_id\":\"sec-local\","
            + "\"custody_tier\":\"personal_vault\",\"tlp_level\":\"TLP:RED\"},"
            + "\"model_profile\":\"local-llama.cpp-q4\",\"allow_cloud_llm\":false}");
        JsonNode out = live.distill(7L, "personal_vault", localReq);
        assertTrue(out.path("ok").asBoolean());
        assertTrue(recorded.spans.isEmpty(), "OBS-INV-02: restricted distill must emit no remote OTLP span");
        assertNull(seenTraceparent.get(), "OBS-INV-02: restricted distill must not propagate traceparent");
      } finally {
        server.stop(0);
      }
    } finally {
      HttpTracing.use(OpenTelemetry.noop());
    }
  }
}
