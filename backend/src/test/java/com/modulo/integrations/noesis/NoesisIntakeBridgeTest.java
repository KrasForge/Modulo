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
import java.util.ArrayList;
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

  // enclave-bridge-preflight/REQ-030
  @Test
  void enforcesCredentialScopeAndCustodyTierBindingsWithoutFallback() throws Exception {
    String tok = "s".repeat(32);

    // Group/world read and write bits must all fail closed with 503
    Path permFile = temp.resolve("perms-check.json");
    Files.writeString(permFile, "{\"1\":{\"personal_vault\":{\"token\":\"" + tok + "\"}}}");
    for (Set<PosixFilePermission> bad : List.of(
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.GROUP_WRITE),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OTHERS_WRITE),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.GROUP_READ),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE, PosixFilePermission.OTHERS_READ),
        Set.of(PosixFilePermission.OWNER_READ, PosixFilePermission.OWNER_WRITE,
            PosixFilePermission.GROUP_READ, PosixFilePermission.GROUP_WRITE,
            PosixFilePermission.OTHERS_READ, PosixFilePermission.OTHERS_WRITE))) {
      Files.setPosixFilePermissions(permFile, bad);
      NoesisIntakeBridge permBridge = new NoesisIntakeBridge(json, "http://127.0.0.1:9999/mcp", permFile.toString());
      var err = assertThrows(NoesisIntakeBridge.BridgeException.class,
          () -> permBridge.call(1L, "personal_vault", "preflight_intake_mode", json.createObjectNode()));
      assertEquals(HttpStatus.SERVICE_UNAVAILABLE, err.status());
      assertEquals("NOESIS_CREDENTIALS_INSECURE", err.code());
    }

    // Symlinked credentials file must fail closed with 503
    Files.setPosixFilePermissions(permFile, NoesisIntakeBridge.OWNER_ONLY_PERMISSIONS);
    Path symlink = temp.resolve("creds-symlink.json");
    Files.createSymbolicLink(symlink, permFile);
    NoesisIntakeBridge symlinkBridge = new NoesisIntakeBridge(json, "http://127.0.0.1:9999/mcp", symlink.toString());
    var symErr = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> symlinkBridge.call(1L, "personal_vault", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.SERVICE_UNAVAILABLE, symErr.status());
    assertEquals("NOESIS_CREDENTIALS_UNAVAILABLE", symErr.code());

    // Scoped bindings: mismatched custody_tier, enclave, allowed_enclaves, namespace scope, and missing tool scope
    Path scoped = temp.resolve("scoped-creds.json");
    Files.writeString(scoped,
        "{\"1\":{"
            + "\"internal_eng\":{\"token\":\"" + tok + "\",\"scopes\":[\"knowledge:read\",\"namespace:internal_eng\"]},"
            + "\"personal_vault\":{\"token\":\"" + tok + "\",\"custody_tier\":\"internal_eng\"},"
            + "\"engagement_airgap\":{\"token\":\"" + tok + "\",\"scopes\":[\"knowledge:read\",\"namespace:*\"]},"
            + "\"pdk_nda_airgap\":{\"token\":\"" + tok + "\",\"allowed_enclaves\":[\"internal_eng\"]}"
            + "},"
            + "\"2\":{"
            + "\"internal_eng\":{\"token\":\"" + tok + "\",\"enclave\":\"personal_vault\"},"
            + "\"personal_vault\":{\"token\":\"" + tok + "\",\"scopes\":[]},"
            + "\"engagement_airgap\":{\"token\":\"" + tok + "\",\"scopes\":\"knowledge:read\"},"
            + "\"pdk_nda_airgap\":{\"token\":\"abcd " + "x".repeat(32) + "\"}"
            + "}}");
    Files.setPosixFilePermissions(scoped, NoesisIntakeBridge.OWNER_ONLY_PERMISSIONS);
    NoesisIntakeBridge scopedBridge = new NoesisIntakeBridge(json, "http://127.0.0.1:9999/mcp", scoped.toString());

    // Missing required write scope on internal_eng
    var writeDenied = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(1L, "internal_eng", "start_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, writeDenied.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", writeDenied.code());

    // Mismatched custody_tier declaration
    var tierDenied = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(1L, "personal_vault", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, tierDenied.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", tierDenied.code());

    // Wildcard namespace:* does not grant restricted custody tier access
    var nsWildcardDenied = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(1L, "engagement_airgap", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, nsWildcardDenied.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", nsWildcardDenied.code());

    // allowed_enclaves mismatch
    var allowedDenied = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(1L, "pdk_nda_airgap", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, allowedDenied.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", allowedDenied.code());

    // Mismatched enclave field
    var enclaveDenied = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(2L, "internal_eng", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, enclaveDenied.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", enclaveDenied.code());

    // Empty scopes array
    var emptyScopesDenied = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(2L, "personal_vault", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, emptyScopesDenied.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", emptyScopesDenied.code());

    // Non-array scopes field
    var badScopesType = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(2L, "engagement_airgap", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, badScopesType.status());
    assertEquals("NOESIS_CREDENTIAL_SCOPE_DENIED", badScopesType.code());

    // Token with whitespace
    var wsToken = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(2L, "pdk_nda_airgap", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, wsToken.status());
    assertEquals("NOESIS_USER_NOT_MAPPED", wsToken.code());

    // Unmapped user fails closed
    var unmappedUser = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> scopedBridge.call(999L, "internal_eng", "preflight_intake_mode", json.createObjectNode()));
    assertEquals(HttpStatus.FORBIDDEN, unmappedUser.status());
    assertEquals("NOESIS_USER_NOT_MAPPED", unmappedUser.code());

    // Unmapped (userId, custodyTier) never falls back to another enclave token
    Path partial = temp.resolve("partial-creds.json");
    Files.writeString(partial, "{\"1\":{\"internal_eng\":{\"token\":\"" + tok + "\"}}}");
    Files.setPosixFilePermissions(partial, NoesisIntakeBridge.OWNER_ONLY_PERMISSIONS);
    NoesisIntakeBridge partialBridge = new NoesisIntakeBridge(json, "http://127.0.0.1:9999/mcp", partial.toString());
    var noFallback = assertThrows(NoesisIntakeBridge.BridgeException.class,
        () -> partialBridge.preflight(1L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS));
    assertEquals(HttpStatus.FORBIDDEN, noFallback.status());
    assertEquals("NOESIS_ENCLAVE_NOT_MAPPED", noFallback.code());
  }

  // enclave-bridge-preflight/REQ-031
  @Test
  void unifiedPreflightReturnsAllTenModesAndActivePausedSessionsInOneSession() throws Exception {
    String vaultToken = "v".repeat(32);
    Path creds = temp.resolve("preflight-creds.json");
    Files.writeString(creds,
        "{\"7\":{\"personal_vault\":{\"token\":\"" + vaultToken
            + "\",\"scopes\":[\"knowledge:read\",\"namespace:personal_vault\"]}}}");
    Files.setPosixFilePermissions(creds, NoesisIntakeBridge.OWNER_ONLY_PERMISSIONS);

    AtomicInteger initCount = new AtomicInteger();
    AtomicInteger toolCallCount = new AtomicInteger();
    List<String> calledTools = new ArrayList<>();
    List<JsonNode> listArgs = new ArrayList<>();
    java.util.concurrent.atomic.AtomicReference<String> serverMode =
        new java.util.concurrent.atomic.AtomicReference<>("unified_embedded");

    HttpServer server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
    server.createContext("/mcp", exchange -> {
      try {
        assertEquals("Bearer " + vaultToken, exchange.getRequestHeaders().getFirst("Authorization"));
        JsonNode req = json.readTree(exchange.getRequestBody());
        String method = req.path("method").asText();
        if ("notifications/initialized".equals(method)) {
          exchange.sendResponseHeaders(202, -1);
          return;
        }
        int id = req.path("id").asInt();
        ObjectNode rpc = json.createObjectNode();
        rpc.put("jsonrpc", "2.0");
        rpc.put("id", id);
        if ("initialize".equals(method)) {
          initCount.incrementAndGet();
          rpc.putObject("result").put("protocolVersion", "2025-03-26");
        } else {
          toolCallCount.incrementAndGet();
          String tool = req.path("params").path("name").asText();
          JsonNode args = req.path("params").path("arguments");
          calledTools.add(tool);
          ObjectNode structured = json.createObjectNode();
          String mode = serverMode.get();
          if ("list_intake_modes".equals(tool)) {
            listArgs.add(args);
            ArrayNode sessions = structured.putArray("sessions");
            sessions.addObject().put("session_id", "s-active").put("status", "active").put("namespace", "personal_vault");
            sessions.addObject().put("session_id", "s-paused").put("status", "paused");
            sessions.addObject().put("session_id", "s-done").put("status", "completed");
            sessions.addObject().put("session_id", "s-foreign").put("status", "active").put("namespace", "internal_eng");
          } else if ("discover_intake_modes".equals(tool)) {
            structured.put("contract", "noesis-intake-modes-v1");
          } else if ("unified_embedded".equals(mode) || "unified_split".equals(mode)) {
            structured.put("contract", "noesis-intake-preflight-v2");
            ArrayNode modes = structured.putArray("modes");
            for (String slug : NoesisIntakeBridge.V2_MODE_SLUGS) {
              boolean blocked = "maintenance".equals(slug);
              ObjectNode entry = modes.addObject();
              entry.put("contract", "noesis-intake-preflight-v2");
              entry.put("mode", slug);
              entry.put("slug", slug);
              entry.put("ready", !blocked);
              ArrayNode blockers = entry.putArray("blockers");
              if (blocked) blockers.addObject().put("code", "missing_scope").put("detail", "needs reviews:write");
              entry.putObject("mode_spec").put("mode", slug).put("label", blocked ? "Maintenance" : slug);
            }
            if ("unified_embedded".equals(mode)) {
              ArrayNode sessions = structured.putArray("sessions");
              sessions.addObject().put("session_id", "s-active").put("status", "active").put("namespace", "personal_vault");
              sessions.addObject().put("session_id", "s-paused").put("status", "paused");
              sessions.addObject().put("session_id", "s-done").put("status", "completed");
              sessions.addObject().put("session_id", "s-foreign").put("status", "active").put("namespace", "internal_eng");
            }
          } else if ("per_mode_fallback".equals(mode)) {
            if (args.has("namespace")) {
              rpc.putObject("result").put("isError", true)
                  .putArray("content").addObject().put("type", "text").put("text", "namespace unsupported");
              byte[] bytes = json.writeValueAsBytes(rpc);
              exchange.getResponseHeaders().set("Content-Type", "application/json");
              exchange.sendResponseHeaders(200, bytes.length);
              exchange.getResponseBody().write(bytes);
              return;
            }
            String slug = args.path("mode").asText();
            boolean blocked = "maintenance".equals(slug);
            structured.put("contract", "noesis-intake-preflight-v2");
            structured.put("mode", slug);
            structured.put("ready", !blocked);
            ArrayNode blockers = structured.putArray("blockers");
            if (blocked) blockers.addObject().put("code", "missing_scope").put("detail", "needs reviews:write");
            structured.putObject("mode_spec").put("mode", slug).put("label", blocked ? "Maintenance" : slug);
          } else if ("v1_readiness".equals(mode)) {
            structured.put("contract", "noesis-intake-readiness-v1");
            structured.put("source_mode", "live");
            structured.put("enabled_feed_subscription_count", 2);
            structured.putArray("modes").addObject().put("mode", "Maintenance").put("native_start_possible", true);
          } else if ("denied".equals(mode)) {
            structured.put("ok", false);
            structured.putObject("error").put("code", "unauthorized");
          } else if ("missing_mode".equals(mode)) {
            structured.put("contract", "noesis-intake-preflight-v2");
            structured.putArray("modes").addObject().put("mode", "awareness").put("ready", true);
          }
          rpc.putObject("result").set("structuredContent", structured);
        }
        byte[] bytes = json.writeValueAsBytes(rpc);
        exchange.getResponseHeaders().set("Content-Type", "application/json");
        exchange.getResponseHeaders().set("Mcp-Session-Id", "sess-preflight");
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

      // Path A: unified v2 response with embedded sessions -> 1 initialize, 1 tools/call
      JsonNode resA = bridge.preflight(7L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS);
      assertTrue(resA.path("available").asBoolean());
      assertEquals("noesis-intake-preflight-v2", resA.path("contract").asText());
      assertEquals("personal_vault", resA.path("enclave").asText());
      assertEquals(1, initCount.get());
      assertEquals(1, toolCallCount.get());
      assertEquals(10, resA.path("modes").size());
      assertEquals(10, resA.path("readiness").path("modes").size());
      assertEquals(10, resA.path("discovery").path("modes").size());
      assertEquals("needs reviews:write", resA.path("readiness").path("modes").get(9).path("blockers").get(0).asText());
      assertEquals(2, resA.path("sessions").size());
      assertEquals("s-active", resA.path("sessions").get(0).path("session_id").asText());
      assertEquals("s-paused", resA.path("sessions").get(1).path("session_id").asText());

      // Path B: unified v2 response + separate list_intake_modes(namespace=activeEnclave) in same 1 session
      initCount.set(0); toolCallCount.set(0); calledTools.clear(); listArgs.clear();
      serverMode.set("unified_split");
      JsonNode resB = bridge.preflight(7L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS);
      assertTrue(resB.path("available").asBoolean());
      assertEquals(1, initCount.get());
      assertEquals(List.of("preflight_intake_mode", "list_intake_modes"), calledTools);
      assertEquals("personal_vault", listArgs.get(0).path("namespace").asText());
      assertEquals(2, resB.path("sessions").size());

      // Path C: per-mode v2 fallback + list_intake_modes in ONE MCP session (1 initialize, NOT 11)
      initCount.set(0); toolCallCount.set(0); calledTools.clear(); listArgs.clear();
      serverMode.set("per_mode_fallback");
      JsonNode resC = bridge.preflight(7L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS);
      assertTrue(resC.path("available").asBoolean());
      assertEquals(1, initCount.get());
      assertEquals(12, toolCallCount.get());
      assertEquals(10, resC.path("modes").size());
      assertEquals("list_intake_modes", calledTools.get(calledTools.size() - 1));
      assertEquals("personal_vault", listArgs.get(0).path("namespace").asText());
      assertEquals(2, resC.path("sessions").size());

      // Path D: legacy v1 readiness + discover + list_intake_modes in ONE MCP session
      initCount.set(0); toolCallCount.set(0); calledTools.clear(); listArgs.clear();
      serverMode.set("v1_readiness");
      JsonNode resD = bridge.preflight(7L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS);
      assertTrue(resD.path("available").asBoolean());
      assertEquals(1, initCount.get());
      assertEquals(List.of("preflight_intake_mode", "discover_intake_modes", "list_intake_modes"), calledTools);
      assertEquals(2, resD.path("sessions").size());

      // Path E: denied namespace stops immediately without calling discovery or list_intake_modes
      initCount.set(0); toolCallCount.set(0); calledTools.clear();
      serverMode.set("denied");
      JsonNode resE = bridge.preflight(7L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS);
      assertFalse(resE.path("available").asBoolean());
      assertEquals("unauthorized", resE.path("reason").asText());
      assertEquals(List.of("preflight_intake_mode"), calledTools);

      // Path F: incomplete v2 modes list fails closed
      serverMode.set("missing_mode");
      JsonNode resF = bridge.preflight(7L, "personal_vault", NoesisIntakeBridge.V2_MODE_SLUGS);
      assertFalse(resF.path("available").asBoolean());
      assertEquals("NOESIS_READINESS_INVALID", resF.path("reason").asText());
    } finally {
      server.stop(0);
    }
  }
}
