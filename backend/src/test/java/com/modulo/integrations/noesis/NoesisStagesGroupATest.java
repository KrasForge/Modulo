package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.Set;
import java.util.concurrent.atomic.AtomicReference;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/** Bridge contract tests for packaged stage facades Group A (Modes 1-3, NOESIS-3205). */
class NoesisStagesGroupATest {
  private final ObjectMapper json = new ObjectMapper();
  @TempDir Path temp;

  private Path writeCredentials(String tokenAlpha, String tokenBeta) throws Exception {
    Path credentials = temp.resolve("noesis-credentials.json");
    String payload = "{\"1\":{\"internal_eng\":{\"token\":\"" + tokenAlpha
        + "\"},\"personal_vault\":{\"token\":\"" + tokenBeta + "\"}}}";
    Files.writeString(credentials, payload);
    Files.setPosixFilePermissions(
        credentials, Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    return credentials;
  }

  private HttpServer startMockMcp(
      AtomicReference<String> seenTool,
      AtomicReference<String> seenAuth,
      AtomicReference<String> responseJson) throws Exception {
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      try {
        seenAuth.set(exchange.getRequestHeaders().getFirst("Authorization"));
        JsonNode request = json.readTree(exchange.getRequestBody());
        String method = request.path("method").asText();
        if (method.equals("initialize")) {
          exchange.getResponseHeaders().set("Mcp-Session-Id", "sess-a");
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":"
              + request.path("id").asInt() + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}\r\n\r\n")
              .getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        } else if (method.equals("notifications/initialized")) {
          exchange.sendResponseHeaders(202, -1);
        } else {
          seenTool.set(request.path("params").path("name").asText());
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":"
              + request.path("id").asInt() + ",\"result\":{\"structuredContent\":"
              + responseJson.get() + "}}\r\n\r\n").getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        }
      } finally {
        exchange.close();
      }
    });
    server.start();
    return server;
  }

  // stages-group-a/REQ-017
  @Test
  void isolatesEnclavesAndPassesThroughSpilledArtifactHandle() throws Exception {
    String tokenAlpha = "a".repeat(32);
    String tokenBeta = "b".repeat(32);
    Path credentials = writeCredentials(tokenAlpha, tokenBeta);
    AtomicReference<String> seenTool = new AtomicReference<>();
    AtomicReference<String> seenAuth = new AtomicReference<>();
    String spilled = "{\"schema\":\"noesis.artifact-v1\",\"uri\":\"artifact://"
        + "c".repeat(64) + "\",\"byte_size\":3512,\"namespace\":\"personal_vault\"}";
    AtomicReference<String> responseJson = new AtomicReference<>(spilled);
    HttpServer server = startMockMcp(seenTool, seenAuth, responseJson);
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(
          json, "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", credentials.toString());
      JsonNode result = bridge.call(1L, "personal_vault", "inspect_intake_feed_item", json.createObjectNode());
      assertEquals("Bearer " + tokenBeta, seenAuth.get());
      assertEquals("inspect_intake_feed_item", seenTool.get());
      assertEquals("noesis.artifact-v1", result.path("schema").asText());
      assertTrue(result.path("uri").asText().startsWith("artifact://"));
      assertEquals("personal_vault", result.path("namespace").asText());
    } finally {
      server.stop(0);
    }
  }

  // stages-group-a/REQ-018
  @Test
  void awarenessAllowlistAndExitGateFieldsPassThrough() throws Exception {
    assertTrue(NoesisIntakeBridge.TOOLS.contains("triage_awareness_item"));
    assertTrue(NoesisIntakeBridge.TOOLS.contains("triage_awareness_batch"));
    assertTrue(NoesisIntakeBridge.TOOLS.contains("promote_awareness_item"));
    String tokenAlpha = "a".repeat(32);
    Path credentials = writeCredentials(tokenAlpha, "b".repeat(32));
    AtomicReference<String> seenTool = new AtomicReference<>();
    AtomicReference<String> seenAuth = new AtomicReference<>();
    AtomicReference<String> responseJson = new AtomicReference<>(
        "{\"status\":\"ok\",\"watermark_advanced\":true,\"uncited_summaries\":0,"
            + "\"promoted_items\":[\"item-1\"],\"promoted_count\":1}");
    HttpServer server = startMockMcp(seenTool, seenAuth, responseJson);
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(
          json, "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", credentials.toString());
      ObjectNode args = json.createObjectNode().put("item_id", "item-1").put("decision", "escalate");
      JsonNode result = bridge.call(1L, "internal_eng", "triage_awareness_item", args);
      assertEquals("Bearer " + tokenAlpha, seenAuth.get());
      assertTrue(result.path("watermark_advanced").asBoolean(false));
      assertEquals(0, result.path("uncited_summaries").asInt(-1));
      assertEquals(1, result.path("promoted_items").size());
    } finally {
      server.stop(0);
    }
  }

  // stages-group-a/REQ-019
  @Test
  void explorationAllowlistAndArtifactGraphPassThrough() throws Exception {
    assertTrue(NoesisIntakeBridge.TOOLS.contains("capture_exploration_page"));
    assertTrue(NoesisIntakeBridge.TOOLS.contains("visit_exploration_feed_item"));
    String tokenAlpha = "a".repeat(32);
    Path credentials = writeCredentials(tokenAlpha, "b".repeat(32));
    AtomicReference<String> seenTool = new AtomicReference<>();
    AtomicReference<String> seenAuth = new AtomicReference<>();
    AtomicReference<String> responseJson = new AtomicReference<>(
        "{\"status\":\"ok\",\"concept_map\":{\"nodes\":[{\"visit_id\":\"v1\"}],\"edges\":[]},"
            + "\"pack_gap_report\":{\"gap_count\":2,\"status\":\"gaps_found\"},"
            + "\"open_questions\":[\"Which pack covers consensus?\"]}");
    HttpServer server = startMockMcp(seenTool, seenAuth, responseJson);
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(
          json, "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", credentials.toString());
      JsonNode result = bridge.call(1L, "internal_eng", "capture_exploration_page", json.createObjectNode());
      assertEquals("capture_exploration_page", seenTool.get());
      assertEquals(1, result.path("concept_map").path("nodes").size());
      assertEquals(2, result.path("pack_gap_report").path("gap_count").asInt());
      assertEquals(1, result.path("open_questions").size());
    } finally {
      server.stop(0);
    }
  }

  // stages-group-a/REQ-020
  @Test
  void deepResearchAllowlistAndGateUnmetChecksPassThrough() throws Exception {
    assertTrue(NoesisIntakeBridge.TOOLS.contains("start_intake_research_topic"));
    assertTrue(NoesisIntakeBridge.TOOLS.contains("inspect_research_project"));
    String tokenAlpha = "a".repeat(32);
    Path credentials = writeCredentials(tokenAlpha, "b".repeat(32));
    AtomicReference<String> seenTool = new AtomicReference<>();
    AtomicReference<String> seenAuth = new AtomicReference<>();
    AtomicReference<String> responseJson = new AtomicReference<>(
        "{\"status\":\"ok\",\"active_research_count\":3,\"active_research_limit\":3,"
            + "\"exit_gate_passed\":false,\"unmet_checks\":["
            + "\"deep_research:claim_0_needs_2_independent_origins\","
            + "\"deep_research:counter_search_not_logged\"]}");
    HttpServer server = startMockMcp(seenTool, seenAuth, responseJson);
    try {
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(
          json, "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", credentials.toString());
      JsonNode result = bridge.call(1L, "internal_eng", "inspect_research_project", json.createObjectNode());
      assertEquals("inspect_research_project", seenTool.get());
      assertEquals(3, result.path("active_research_limit").asInt());
      assertFalse(result.path("exit_gate_passed").asBoolean(true));
      assertEquals(2, result.path("unmet_checks").size());
    } finally {
      server.stop(0);
    }
  }
}
