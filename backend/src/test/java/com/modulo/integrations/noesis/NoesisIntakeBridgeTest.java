package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.attribute.PosixFilePermission;
import java.util.List;
import java.util.Set;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import java.time.Instant;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.oauth2.jwt.Jwt;
import org.springframework.security.oauth2.server.resource.authentication.JwtAuthenticationToken;

class NoesisIntakeBridgeTest {
  @TempDir Path temp;
  private final ObjectMapper json = new ObjectMapper();

  @Test
  void usesServerCredentialAndMcpSessionWithoutExposingToken() throws Exception {
    String token = "a".repeat(32);
    Path credentials = temp.resolve("noesis-credentials.json");
    Files.writeString(credentials, "{\"1\":{\"internal_eng\":{\"token\":\"" + token + "\"}}}");
    Files.setPosixFilePermissions(credentials,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    AtomicInteger calls = new AtomicInteger();
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      try {
        assertEquals("Bearer " + token, exchange.getRequestHeaders().getFirst("Authorization"));
        JsonNode request = json.readTree(exchange.getRequestBody());
        String method = request.path("method").asText();
        if (method.equals("initialize")) {
          assertEquals("2025-03-26", request.path("params").path("protocolVersion").asText());
          exchange.getResponseHeaders().set("Mcp-Session-Id", "session-1");
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":"
              + request.path("id").asInt() + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}\r\n\r\n")
              .getBytes(StandardCharsets.UTF_8);
          exchange.sendResponseHeaders(200, body.length);
          exchange.getResponseBody().write(body);
        } else if (method.equals("notifications/initialized")) {
          assertEquals("session-1", exchange.getRequestHeaders().getFirst("Mcp-Session-Id"));
          exchange.sendResponseHeaders(202, -1);
        } else {
          assertEquals("session-1", exchange.getRequestHeaders().getFirst("Mcp-Session-Id"));
          assertEquals("tools/call", method);
          assertEquals("discover_intake_modes", request.path("params").path("name").asText());
          calls.incrementAndGet();
          exchange.getResponseHeaders().set("Content-Type", "text/event-stream");
          byte[] body = ("event: message\r\ndata: {\"jsonrpc\":\"2.0\",\"id\":"
              + request.path("id").asInt() + ",\"result\":{\"structuredContent\":{\"contract\":\"noesis-intake-modes-v1\"}}}\r\n\r\n")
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
      JsonNode result = bridge.call(1L, "discover_intake_modes", json.createObjectNode());
      assertEquals("noesis-intake-modes-v1", result.path("contract").asText());
      assertFalse(result.toString().contains(token));
      assertEquals(1, calls.get());
      assertEquals("NOESIS_USER_NOT_MAPPED", assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(2L, "discover_intake_modes", json.createObjectNode())).code());
      assertEquals("NOESIS_TOOL_UNSUPPORTED", assertThrows(
          NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "create_research_project", json.createObjectNode())).code());
      assertTrue(NoesisIntakeBridge.TOOLS.contains("create_research_decision"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("preflight_intake_mode"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("start_intake_research_topic"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("inspect_research_project"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("inspect_research_decision"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("start_problem_session"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("record_problem_step"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("promote_problem_playbook"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("inspect_intake_playbook"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("revise_intake_playbook"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("start_guided_playbook_run"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("inspect_guided_playbook_run"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("command_guided_playbook_run"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("create_practice_pack"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("list_due_practice"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("start_practice_review"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("command_practice_review"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("scan_intake_maintenance"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("start_intake_maintenance"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("record_maintenance_finding"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("assess_maintenance_health"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("start_intake_iteration"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("record_intake_iteration_outcome"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("propose_intake_playbook_revision"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("accept_intake_playbook_revision"));
      assertTrue(NoesisIntakeBridge.TOOLS.contains("review_intake_iteration_stability"));
    } finally {
      server.stop(0);
    }
  }

  @Test
  void rejectsInsecureCredentialsAndUnconfiguredEndpoints() throws Exception {
    Path credentials = temp.resolve("insecure.json");
    Files.writeString(credentials, "{\"1\":{\"internal_eng\":{\"token\":\"" + "a".repeat(32) + "\"}}}");
    Files.setPosixFilePermissions(credentials, Set.of(
        PosixFilePermission.OWNER_READ, PosixFilePermission.GROUP_READ));
    NoesisIntakeBridge bridge = new NoesisIntakeBridge(json,
        "http://127.0.0.1:9999/mcp", credentials.toString());
    var error = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> bridge.call(1L, "discover_intake_modes", json.createObjectNode()));
    assertEquals("NOESIS_CREDENTIALS_INSECURE", error.code());
    assertEquals(HttpStatus.SERVICE_UNAVAILABLE, error.status());
    assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> new NoesisIntakeBridge(json, "http://example.org/mcp", credentials.toString()));
  }

  // tool-allowlist-reconcile/REQ-006
  @Test
  void requiresExact0600AndDerivesEnclaveFromTrustedJwtContext() throws Exception {
    String internalToken = "i".repeat(32);
    String vaultToken = "v".repeat(32);
    Path credentials = temp.resolve("nested-creds.json");
    Files.writeString(credentials,
        "{\"1\":{\"internal_eng\":{\"token\":\"" + internalToken + "\"},"
            + "\"personal_vault\":{\"token\":\"" + vaultToken + "\"}}}");

    // Non-0600 permissions must all fail closed (0400, 0700, 0640, 0604)
    for (Set<PosixFilePermission> bad : List.of(
        Set.of(PosixFilePermission.OWNER_READ),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OWNER_EXECUTE),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.GROUP_READ),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OTHERS_READ))) {
      Files.setPosixFilePermissions(credentials, bad);
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(json, "http://127.0.0.1:9999/mcp", credentials.toString());
      var err = assertThrows(NoesisIntakeBridge.BridgeException.class,
          () -> bridge.call(1L, "internal_eng", "discover_intake_modes", json.createObjectNode()));
      assertEquals("NOESIS_CREDENTIALS_INSECURE", err.code());
      assertEquals(HttpStatus.SERVICE_UNAVAILABLE, err.status());
    }

    Files.setPosixFilePermissions(credentials,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    Jwt vaultJwt = Jwt.withTokenValue("jwt-val").header("alg", "RS256")
        .subject("1").claim("enclave", "personal_vault")
        .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(600)).build();
    assertEquals("personal_vault", NoesisIntakeBridge.resolveServerEnclave(
        new JwtAuthenticationToken(vaultJwt), "internal_eng"));

    Jwt badJwt = Jwt.withTokenValue("jwt-val").header("alg", "RS256")
        .subject("1").claim("enclave", "untrusted_enclave")
        .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(600)).build();
    var invalid = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> NoesisIntakeBridge.resolveServerEnclave(
            new JwtAuthenticationToken(badJwt), "internal_eng"));
    assertEquals("NOESIS_ENCLAVE_INVALID", invalid.code());
    assertEquals(HttpStatus.FORBIDDEN, invalid.status());

    // Confirm trusted SecurityContext JWT selects personal_vault token on live loopback MCP server
    StringBuilder seenAuth = new StringBuilder();
    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      try {
        seenAuth.setLength(0);
        seenAuth.append(exchange.getRequestHeaders().getFirst("Authorization"));
        JsonNode body = json.readTree(exchange.getRequestBody());
        String method = body.path("method").asText();
        if (method.equals("notifications/initialized")) {
          exchange.sendResponseHeaders(202, -1);
          return;
        }
        String payload = method.equals("initialize")
            ? "{\"jsonrpc\":\"2.0\",\"id\":" + body.path("id").asInt()
                + ",\"result\":{\"protocolVersion\":\"2025-03-26\"}}"
            : "{\"jsonrpc\":\"2.0\",\"id\":" + body.path("id").asInt()
                + ",\"result\":{\"structuredContent\":{\"ok\":true}}}";
        byte[] bytes = payload.getBytes(StandardCharsets.UTF_8);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Mcp-Session-Id", "session-vault");
        exchange.sendResponseHeaders(200, bytes.length);
        exchange.getResponseBody().write(bytes);
      } finally {
        exchange.close();
      }
    });
    server.start();
    try {
      SecurityContextHolder.getContext().setAuthentication(new JwtAuthenticationToken(vaultJwt));
      NoesisIntakeBridge bridge = new NoesisIntakeBridge(json,
          "http://127.0.0.1:" + server.getAddress().getPort() + "/mcp", credentials.toString());
      JsonNode out = bridge.call(1L, "discover_intake_modes", json.createObjectNode());
      assertTrue(out.path("ok").asBoolean());
      assertEquals("Bearer " + vaultToken, seenAuth.toString());
    } finally {
      SecurityContextHolder.clearContext();
      server.stop(0);
    }
  }

  // tool-allowlist-reconcile/REQ-007
  @Test
  void rejectsLegacyFlatCredentialsAndMissingEnclaveWithoutFallback() throws Exception {
    Path legacy = temp.resolve("legacy-flat.json");
    Files.writeString(legacy, "{\"1\":{\"token\":\"" + "a".repeat(32) + "\"}}");
    Files.setPosixFilePermissions(legacy,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    NoesisIntakeBridge legacyBridge = new NoesisIntakeBridge(
        json, "http://127.0.0.1:9999/mcp", legacy.toString());
    var legacyErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> legacyBridge.call(1L, "internal_eng", "discover_intake_modes", json.createObjectNode()));
    assertEquals("NOESIS_LEGACY_CREDENTIALS_REJECTED", legacyErr.code());
    assertEquals(HttpStatus.FORBIDDEN, legacyErr.status());

    // Even when user 1 is nested, a legacy flat entry for user 2 fails closed
    Path mixed = temp.resolve("mixed-legacy.json");
    Files.writeString(mixed,
        "{\"1\":{\"internal_eng\":{\"token\":\"" + "a".repeat(32) + "\"}},"
            + "\"2\":{\"token\":\"" + "b".repeat(32) + "\"}}");
    Files.setPosixFilePermissions(mixed,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    NoesisIntakeBridge mixedBridge = new NoesisIntakeBridge(
        json, "http://127.0.0.1:9999/mcp", mixed.toString());
    var mixedErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> mixedBridge.call(1L, "internal_eng", "discover_intake_modes", json.createObjectNode()));
    assertEquals("NOESIS_LEGACY_CREDENTIALS_REJECTED", mixedErr.code());
    assertEquals(HttpStatus.FORBIDDEN, mixedErr.status());

    // Missing (userId, enclave) pair must NOT fall back to internal_eng token
    Path nested = temp.resolve("only-internal.json");
    Files.writeString(nested,
        "{\"1\":{\"internal_eng\":{\"token\":\"" + "a".repeat(32) + "\"}}}");
    Files.setPosixFilePermissions(nested,
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE));
    NoesisIntakeBridge nestedBridge = new NoesisIntakeBridge(
        json, "http://127.0.0.1:9999/mcp", nested.toString());
    var missingEnclave = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> nestedBridge.call(1L, "personal_vault", "discover_intake_modes", json.createObjectNode()));
    assertEquals("NOESIS_ENCLAVE_NOT_MAPPED", missingEnclave.code());
    assertEquals(HttpStatus.FORBIDDEN, missingEnclave.status());
  }
}
