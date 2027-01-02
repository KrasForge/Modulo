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
import java.util.function.Function;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;

class NoesisEnclaveScopesVerifierTest {
  private final ObjectMapper json = new ObjectMapper();
  @TempDir Path temp;

  private Path writeCredentials() throws Exception {
    String token = "c".repeat(32);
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
      int toolStatusCode,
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
          exchange.getResponseHeaders().set("Mcp-Session-Id", "session-enclave-1");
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
          if (toolStatusCode != 200) {
            byte[] errBody = resultPayload.getBytes(StandardCharsets.UTF_8);
            exchange.getResponseHeaders().set("Content-Type", "application/json");
            exchange.sendResponseHeaders(toolStatusCode, errBody.length);
            exchange.getResponseBody().write(errBody);
          } else {
            exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
            byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":" + id
                + ",\"result\":" + resultPayload + "}\r\n\r\n")
                .getBytes(StandardCharsets.UTF_8);
            exchange.sendResponseHeaders(200, body.length);
            exchange.getResponseBody().write(body);
          }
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

  // enclave-scopes-verifier/REQ-012
  @Test
  void canonicalEnclavesAndRestrictedCustodyTiersMatchContract() {
    assertEquals(
        Set.of("engagement_airgap", "pdk_nda_airgap", "personal_vault", "internal_eng"),
        NoesisIntakeBridge.CANONICAL_ENCLAVES);
    assertEquals(
        Set.of("engagement_airgap", "pdk_nda_airgap", "personal_vault"),
        NoesisIntakeBridge.RESTRICTED_CUSTODY_TIERS);
    assertFalse(NoesisIntakeBridge.RESTRICTED_CUSTODY_TIERS.contains("internal_eng"));
  }

  // enclave-scopes-verifier/REQ-013
  @Test
  void inspectAndListPassThroughAccessDegradedAndRedactedPayloads() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    String payload = "{\"content\":[{\"type\":\"text\",\"text\":"
        + "\"{\\\"session_id\\\":\\\"intake_1\\\",\\\"access_degraded\\\":true,"
        + "\\\"references\\\":[{\\\"document_id\\\":\\\"doc:open\\\"},{\\\"redacted\\\":true}],"
        + "\\\"data\\\":{\\\"redacted\\\":true}}\"}]}";
    withMockServer(200, params -> payload, captured, bridge -> {
      ObjectNode inspectArgs = json.createObjectNode();
      inspectArgs.put("session_id", "intake_1");
      JsonNode inspected = bridge.call(1L, "internal_eng", "inspect_intake_mode", inspectArgs);
      assertTrue(inspected.path("access_degraded").asBoolean());
      assertTrue(inspected.path("references").get(1).path("redacted").asBoolean());
      assertTrue(inspected.path("data").path("redacted").asBoolean());

      ObjectNode listArgs = json.createObjectNode();
      JsonNode listed = bridge.call(1L, "internal_eng", "list_intake_modes", listArgs);
      assertTrue(listed.path("access_degraded").asBoolean());
    });
  }

  // enclave-scopes-verifier/REQ-014
  @Test
  void http403MapsToForbiddenUnauthorizedForFailClosedTools() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(403, params -> "{\"error\":\"unauthorized\"}", captured, bridge -> {
      ObjectNode args = json.createObjectNode();
      args.put("session_id", "intake_1");
      NoesisIntakeBridge.BridgeException ex1 = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "pdk_nda_airgap", "export_intake_mode", args));
      assertEquals(HttpStatus.FORBIDDEN, ex1.status());
      assertEquals("unauthorized", ex1.code());

      NoesisIntakeBridge.BridgeException ex2 = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "pdk_nda_airgap", "export_modulo_intake_handoff", args));
      assertEquals(HttpStatus.FORBIDDEN, ex2.status());
      assertEquals("unauthorized", ex2.code());
    });
  }

  // enclave-scopes-verifier/REQ-014
  @Test
  void toolErrorUnauthorizedMapsToForbiddenForCompleteAndPromote() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    String toolError = "{\"isError\":true,\"content\":[{\"type\":\"text\",\"text\":"
        + "\"403 unauthorized: current read scope required for all linked references\"}]}";
    withMockServer(200, params -> toolError, captured, bridge -> {
      ObjectNode completeArgs = json.createObjectNode();
      completeArgs.put("session_id", "intake_1");
      completeArgs.put("action", "complete");
      NoesisIntakeBridge.BridgeException exComplete = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "personal_vault", "command_intake_mode", completeArgs));
      assertEquals(HttpStatus.FORBIDDEN, exComplete.status());
      assertEquals("unauthorized", exComplete.code());

      ObjectNode promoteArgs = json.createObjectNode();
      promoteArgs.put("session_id", "intake_1");
      promoteArgs.put("action", "promote");
      promoteArgs.put("promote_to_mode", "exploration");
      NoesisIntakeBridge.BridgeException exPromote = assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "personal_vault", "command_intake_mode", promoteArgs));
      assertEquals(HttpStatus.FORBIDDEN, exPromote.status());
      assertEquals("unauthorized", exPromote.code());
    });
  }

  // enclave-scopes-verifier/REQ-015
  // enclave-scopes-verifier/REQ-016
  @Test
  void verifyIntakeModeExportPassesThroughValidAndDigestMismatchResults() throws Exception {
    AtomicReference<JsonNode> captured = new AtomicReference<>();
    withMockServer(200, params -> {
      boolean tampered = params.path("arguments").path("bundle").path("tampered").asBoolean(false);
      if (tampered) {
        return "{\"content\":[{\"type\":\"text\",\"text\":"
            + "\"{\\\"contract\\\":\\\"noesis-intake-session-export-verification-v1\\\","
            + "\\\"valid\\\":false,\\\"reasons\\\":[\\\"digest_mismatch\\\"],"
            + "\\\"error\\\":\\\"digest_mismatch: bundle_sha256 expected aaa, got bbb\\\"}\"}]}";
      }
      return "{\"content\":[{\"type\":\"text\",\"text\":"
          + "\"{\\\"contract\\\":\\\"noesis-intake-session-export-verification-v1\\\","
          + "\\\"valid\\\":true,\\\"reasons\\\":[],\\\"revision_count\\\":3}\"}]}";
    }, captured, bridge -> {
      ObjectNode validArgs = json.createObjectNode();
      validArgs.putObject("bundle").put("contract", "noesis-intake-session-export-v1");
      JsonNode validRes = bridge.call(1L, "internal_eng", "verify_intake_mode_export", validArgs);
      assertTrue(validRes.path("valid").asBoolean());
      assertEquals(3, validRes.path("revision_count").asInt());

      ObjectNode badArgs = json.createObjectNode();
      badArgs.putObject("bundle")
          .put("contract", "noesis-intake-session-export-v1")
          .put("tampered", true);
      JsonNode badRes = bridge.call(1L, "internal_eng", "verify_intake_mode_export", badArgs);
      assertFalse(badRes.path("valid").asBoolean());
      assertEquals("digest_mismatch", badRes.path("reasons").get(0).asText());
      assertTrue(badRes.path("error").asText().contains("digest_mismatch"));
    });
  }
}
