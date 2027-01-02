package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;

class NoesisIntakeLedgerWalTest {
  private final ObjectMapper json = new ObjectMapper();
  @TempDir Path temp;

  private Path writeCredentials() throws Exception {
    String token = "b".repeat(32);
    Path credentials = temp.resolve("noesis-credentials.json");
    Files.writeString(credentials, "{\"1\":{\"internal_eng\":{\"token\":\"" + token + "\"}}}");
    Files.setPosixFilePermissions(credentials,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    return credentials;
  }

  private void withMockServer(
      Function<JsonNode, String> toolResultJson,
      AtomicReference<JsonNode> capturedArgs,
      ThrowingBridgeConsumer check) throws Exception {
    Path credentials = writeCredentials();
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      try {
        JsonNode req = json.readTree(exchange.getRequestBody());
        String method = req.path("method").asText();
        int id = req.path("id").asInt();
        if ("initialize".equals(method)) {
          exchange.getResponseHeaders().set("Mcp-Session-Id", "session-wal-1");
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":" + id
              + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}\r\n\r\n")
              .getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        } else if ("notifications/initialized".equals(method)) {
          exchange.sendResponseHeaders(202, -1);
        } else {
          capturedArgs.set(req.path("params").path("arguments"));
          String resultPayload = toolResultJson.apply(req.path("params"));
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":" + id
              + ",\"result\":" + resultPayload + "}\r\n\r\n")
              .getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        }
      } finally {
        exchange.close();
      }
    });
    server.start();
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(json,
          "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", credentials.toString());
      check.accept(bridge);
    } finally {
      server.stop(0);
    }
  }

  @FunctionalInterface
  interface ThrowingBridgeConsumer {
    void accept(NoesisIntakeBridge bridge) throws Exception;
  }

  // intake-ledger-wal/REQ-003
  @Test
  void startIntakeDefaultsNamespaceAndEnforcesReferenceAndLinkLimits() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"structuredContent\":{\"session_id\":\"intake_1\",\"namespace\":\"internal_eng\"}}",
        captured,
        bridge -> {
          ObjectNode ok = json.createObjectNode().put("mode", "awareness");
          ArrayNode refs = ok.putArray("references");
          for (int i = 0; i < 1000; i++) refs.add("ref-" + i);
          ArrayNode ws = ok.putArray("workspace_links");
          for (int i = 0; i < 20; i++) ws.add("ws-" + i);
          ArrayNode pl = ok.putArray("plugin_links");
          for (int i = 0; i < 20; i++) pl.add("pl-" + i);

          JsonNode res = bridge.call(1L, "start_intake_mode", ok);
          assertEquals("internal_eng", res.path("namespace").asText());
          assertEquals("internal_eng", captured.get().path("namespace").asText());
          assertEquals(1000, captured.get().path("references").size());
          assertEquals(20, captured.get().path("workspace_links").size());
          assertEquals(20, captured.get().path("plugin_links").size());

          ObjectNode tooManyRefs = json.createObjectNode().put("mode", "awareness");
          ArrayNode refs1001 = tooManyRefs.putArray("references");
          for (int i = 0; i < 1001; i++) refs1001.add("ref-" + i);
          NoesisIntakeBridge.BridgeException refErr = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "start_intake_mode", tooManyRefs));
          assertEquals(HttpStatus.BAD_REQUEST, refErr.status());
          assertEquals("NOESIS_REFERENCES_LIMIT_EXCEEDED", refErr.code());

          ObjectNode tooManyWs = json.createObjectNode().put("mode", "awareness");
          ArrayNode ws21 = tooManyWs.putArray("workspace_links");
          for (int i = 0; i < 21; i++) ws21.add("ws-" + i);
          NoesisIntakeBridge.BridgeException wsErr = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "start_intake_mode", tooManyWs));
          assertEquals("NOESIS_WORKSPACE_LINKS_LIMIT_EXCEEDED", wsErr.code());

          ObjectNode tooManyPl = json.createObjectNode().put("mode", "awareness");
          ArrayNode pl21 = tooManyPl.putArray("plugin_links");
          for (int i = 0; i < 21; i++) pl21.add("pl-" + i);
          NoesisIntakeBridge.BridgeException plErr = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "start_intake_mode", tooManyPl));
          assertEquals("NOESIS_PLUGIN_LINKS_LIMIT_EXCEEDED", plErr.code());
        });
  }

  // intake-ledger-wal/REQ-004
  @Test
  void startIntakePassesThroughIdempotentFrozenSnapshot() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"structuredContent\":{\"session_id\":\"intake_same\",\"idempotent\":true,\"revision\":1,\"status\":\"active\"}}",
        captured,
        bridge -> {
          ObjectNode req = json.createObjectNode()
              .put("mode", "awareness")
              .put("namespace", "research")
              .put("request_key", "req-001");
          JsonNode res = bridge.call(1L, "start_intake_mode", req);
          assertTrue(res.path("idempotent").asBoolean());
          assertEquals("intake_same", res.path("session_id").asText());
          assertEquals(1, res.path("revision").asInt());
          assertEquals("research", captured.get().path("namespace").asText());
        });
  }

  // intake-ledger-wal/REQ-005
  @Test
  void idempotencyConflictMapsToHttp409() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"isError\":true,\"content\":[{\"type\":\"text\",\"text\":\"idempotency_conflict\"}]}",
        captured,
        bridge -> {
          ObjectNode req = json.createObjectNode()
              .put("mode", "awareness")
              .put("request_key", "req-dup");
          NoesisIntakeBridge.BridgeException err = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "start_intake_mode", req));
          assertEquals(HttpStatus.CONFLICT, err.status());
          assertEquals("idempotency_conflict", err.code());
        });
  }

  // intake-ledger-wal/REQ-006
  @Test
  void commandIntakeValidatesAndForwardsExpectedRevision() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"structuredContent\":{\"session_id\":\"intake_1\",\"revision\":2,\"status\":\"paused\"}}",
        captured,
        bridge -> {
          ObjectNode invalid = json.createObjectNode()
              .put("session_id", "intake_1")
              .put("action", "pause")
              .put("expected_revision", 0);
          NoesisIntakeBridge.BridgeException err = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "command_intake_mode", invalid));
          assertEquals(HttpStatus.BAD_REQUEST, err.status());
          assertEquals("NOESIS_EXPECTED_REVISION_INVALID", err.code());

          ObjectNode valid = json.createObjectNode()
              .put("session_id", "intake_1")
              .put("action", "pause")
              .put("expected_revision", 1);
          JsonNode res = bridge.call(1L, "command_intake_mode", valid);
          assertEquals(1, captured.get().path("expected_revision").asInt());
          assertEquals(2, res.path("revision").asInt());
        });
  }

  // intake-ledger-wal/REQ-007
  @Test
  void revisionConflictMapsToHttp409() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"isError\": true, \"content\": [{\"type\": \"text\", \"text\": \"{\\\"error\\\": {\\\"code\\\": \\\"revision_conflict\\\"}}\"}]}",
        captured,
        bridge -> {
          ObjectNode req = json.createObjectNode()
              .put("session_id", "intake_1")
              .put("action", "resume")
              .put("expected_revision", 1);
          NoesisIntakeBridge.BridgeException err = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "command_intake_mode", req));
          assertEquals(HttpStatus.CONFLICT, err.status());
          assertEquals("revision_conflict", err.code());
        });
  }

  // intake-ledger-wal/REQ-009
  @Test
  void promoteResponsePreservesPausedParentAndChildOrigin() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"structuredContent\":{\"action\":\"promote\",\"promoted\":true,"
            + "\"session\":{\"session_id\":\"intake_p\",\"mode\":\"awareness\",\"status\":\"paused\",\"time_budget_min\":15},"
            + "\"child_session\":{\"session_id\":\"intake_c\",\"mode\":\"deep_research\",\"origin_session_id\":\"intake_p\"}}}",
        captured,
        bridge -> {
          ObjectNode req = json.createObjectNode()
              .put("session_id", "intake_p")
              .put("action", "promote")
              .put("promote_to_mode", "deep_research")
              .put("expected_revision", 1);
          JsonNode res = bridge.call(1L, "command_intake_mode", req);
          assertEquals("paused", res.path("session").path("status").asText());
          assertEquals("awareness", res.path("session").path("mode").asText());
          assertEquals(15, res.path("session").path("time_budget_min").asInt());
          assertEquals("intake_p", res.path("child_session").path("origin_session_id").asText());
        });
  }

  // intake-ledger-wal/REQ-010
  @Test
  void budgetCapExceededMapsToHttp422() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"isError\":true,\"content\":[{\"type\":\"text\",\"text\":\"budget_cap_exceeded\"}]}",
        captured,
        bridge -> {
          ObjectNode req = json.createObjectNode()
              .put("session_id", "intake_aw")
              .put("action", "extend")
              .put("extend_minutes", 5)
              .put("expected_revision", 1);
          NoesisIntakeBridge.BridgeException err = assertThrows(
              NoesisIntakeBridge.BridgeException.class,
              () -> bridge.call(1L, "command_intake_mode", req));
          assertEquals(HttpStatus.UNPROCESSABLE_ENTITY, err.status());
          assertEquals("budget_cap_exceeded", err.code());
        });
  }

  // intake-ledger-wal/REQ-011
  @Test
  void completeWithUnmetChecksPassesThroughNonTerminalPayload() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(
        params -> "{\"structuredContent\":{\"session_id\":\"intake_aw\",\"status\":\"active\","
            + "\"exit_gate_passed\":false,\"unmet_checks\":[{\"code\":\"awareness:watermark_not_advanced\"}]}}",
        captured,
        bridge -> {
          ObjectNode req = json.createObjectNode()
              .put("session_id", "intake_aw")
              .put("action", "complete")
              .put("expected_revision", 1);
          JsonNode res = bridge.call(1L, "command_intake_mode", req);
          assertEquals("active", res.path("status").asText());
          assertFalse(res.path("exit_gate_passed").asBoolean());
          assertEquals("awareness:watermark_not_advanced",
              res.path("unmet_checks").get(0).path("code").asText());
        });
  }
}
