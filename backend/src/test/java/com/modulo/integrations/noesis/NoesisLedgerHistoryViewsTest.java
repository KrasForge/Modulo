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

class NoesisLedgerHistoryViewsTest {
  private final ObjectMapper json = new ObjectMapper();
  @TempDir Path temp;

  private Path writeCredentials() throws Exception {
    String token = "d".repeat(32);
    Path credentials = temp.resolve("noesis-credentials.json");
    Files.writeString(credentials,
        "{\"1\":{\"internal_eng\":{\"token\":\"" + token + "\"},"
            + "\"pdk_nda_airgap\":{\"token\":\"" + token + "\"},"
            + "\"personal_vault\":{\"token\":\"" + token + "\"},"
            + "\"engagement_airgap\":{\"token\":\"" + token + "\"}}}");
    Files.setPosixFilePermissions(credentials,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    return credentials;
  }

  private void withMockServer(
      Function<JsonNode, ObjectNode> structuredResult,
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
          exchange.getResponseHeaders().set("Mcp-Session-Id", "session-ledger-1");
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
          ObjectNode structured = structuredResult.apply(req.path("params"));
          ObjectNode rpc = json.createObjectNode();
          rpc.put("jsonrpc", "2.0");
          rpc.put("id", id);
          rpc.putObject("result").set("structuredContent", structured);
          byte[] body = json.writeValueAsBytes(rpc);
          exchange.getResponseHeaders().set("Content-Type", "application/json");
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        }
      } finally {
        exchange.close();
      }
    });
    server.start();
    try {
      String url = "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp";
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(json, url, credentials.toString());
      check.accept(bridge);
    } finally {
      server.stop(0);
    }
  }

  // ledger-history-views/REQ-037
  @Test
  void listIntakeModesInjectsActiveEnclaveForwardsCursorAndFiltersForeignSessions() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(params -> {
      ObjectNode page = json.createObjectNode();
      page.put("next_cursor", "cur-page-2");
      page.put("access_degraded", true);
      ArrayNode sessions = page.putArray("sessions");
      sessions.addObject().put("session_id", "s-own").put("namespace", "personal_vault");
      sessions.addObject().put("session_id", "s-foreign").put("namespace", "internal_eng");
      sessions.addObject().put("redacted", true);
      return page;
    }, captured, bridge -> {
      ObjectNode args = json.createObjectNode();
      args.put("mode", "Exploration");
      args.put("limit", 50);
      args.put("cursor", "cur-page-1");

      JsonNode result = bridge.call(1L, "personal_vault", "list_intake_modes", args);

      assertEquals("personal_vault", captured.get().path("namespace").asText());
      assertEquals("cur-page-1", captured.get().path("cursor").asText());
      assertEquals(50, captured.get().path("limit").asInt());
      assertEquals("cur-page-2", result.path("next_cursor").asText());
      assertTrue(result.path("access_degraded").asBoolean());
      assertEquals(2, result.path("sessions").size());
      assertEquals("s-own", result.path("sessions").get(0).path("session_id").asText());
      assertTrue(result.path("sessions").get(1).path("redacted").asBoolean());
    });
  }

  // ledger-history-views/REQ-037
  @Test
  void listIntakeModesRejectsCrossEnclaveInvalidCursorAndInvalidLimit() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(params -> json.createObjectNode(), captured, bridge -> {
      ObjectNode wrongNs = json.createObjectNode().put("namespace", "internal_eng");
      NoesisIntakeBridge.BridgeException nsEx = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "personal_vault", "list_intake_modes", wrongNs));
      assertEquals(HttpStatus.FORBIDDEN, nsEx.status());
      assertEquals("NOESIS_ENCLAVE_MISMATCH", nsEx.code());

      ObjectNode wrongEnclave = json.createObjectNode().put("enclave", "engagement_airgap");
      NoesisIntakeBridge.BridgeException enclaveEx = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "personal_vault", "list_intake_modes", wrongEnclave));
      assertEquals(HttpStatus.FORBIDDEN, enclaveEx.status());
      assertEquals("NOESIS_ENCLAVE_MISMATCH", enclaveEx.code());

      ObjectNode blankCursor = json.createObjectNode().put("cursor", "   ");
      NoesisIntakeBridge.BridgeException cursorEx = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "personal_vault", "list_intake_modes", blankCursor));
      assertEquals(HttpStatus.BAD_REQUEST, cursorEx.status());
      assertEquals("NOESIS_CURSOR_INVALID", cursorEx.code());

      ObjectNode badLimit = json.createObjectNode().put("limit", 101);
      NoesisIntakeBridge.BridgeException limitEx = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "personal_vault", "list_intake_modes", badLimit));
      assertEquals(HttpStatus.BAD_REQUEST, limitEx.status());
      assertEquals("NOESIS_LIMIT_INVALID", limitEx.code());

      assertNull(captured.get());
    });
  }

  @FunctionalInterface
  private interface ThrowingBridgeConsumer {
    void accept(NoesisIntakeBridge bridge) throws Exception;
  }
}
