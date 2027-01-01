package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.security.AuthenticatedUserService;
import java.io.IOException;
import java.util.List;
import java.util.Map;
import java.util.Set;
import jakarta.servlet.http.HttpServletRequest;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.access.prepost.PreAuthorize;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

/** Signed-in Modulo facade for the supported Noesis intake MCP tools. */
@RestController
@RequestMapping("/api/integrations/noesis/intake")
@PreAuthorize("isAuthenticated()")
public class NoesisIntakeController {
  private static final List<String> V2_MODE_SLUGS = List.of(
      "awareness", "exploration", "deep_research", "problem_solving", "decision_support",
      "creation", "externalization", "internalization", "iteration", "maintenance");
  private static final Set<String> V2_FALLBACK_CODES = Set.of(
      "NOESIS_TOOL_ERROR", "NOESIS_MCP_ERROR", "NOESIS_RESULT_INVALID");

  private final AuthenticatedUserService users;
  private final NoesisIntakeBridge bridge;
  private final ObjectMapper json;

  public NoesisIntakeController(AuthenticatedUserService users, NoesisIntakeBridge bridge,
      ObjectMapper json) {
    this.users = users;
    this.bridge = bridge;
    this.json = json;
  }

  public record Call(String tool, JsonNode arguments) {}
  public record BridgeError(String code) {}

  @GetMapping("/preflight")
  public ResponseEntity<?> preflight(@RequestParam(defaultValue = "research") String namespace) {
    if (!bridge.configured()) {
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", false, "reason", "NOESIS_NOT_CONFIGURED"));
    }
    long userId = users.requireUserId();
    try {
      JsonNode readiness = bridge.call(userId, "preflight_intake_mode",
          json.createObjectNode().put("namespace", namespace));
      if ("noesis-intake-readiness-v1".equals(readiness.path("contract").asText())
          && readiness.path("modes").isArray()
          && readiness.path("source_mode").isTextual()
          && readiness.path("enabled_feed_subscription_count").isNumber()) {
        JsonNode modes = bridge.call(userId, "discover_intake_modes",
            json.createObjectNode());
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("available", true, "discovery", modes, "readiness", readiness));
      }
      if (!readiness.path("error").path("code").asText("").isBlank()) {
        return ResponseEntity.ok().cacheControl(CacheControl.noStore())
            .body(Map.of("available", false, "reason", readiness.path("error").path("code").asText()));
      }
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", false, "reason", "NOESIS_READINESS_INVALID"));
    } catch (NoesisIntakeBridge.BridgeException error) {
      if (V2_FALLBACK_CODES.contains(error.code())) {
        return preflightV2(userId, namespace);
      }
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", false, "reason", error.code()));
    }
  }

  private ResponseEntity<?> preflightV2(long userId, String namespace) {
    try {
      ObjectNode readiness = json.createObjectNode();
      readiness.put("contract", "noesis-intake-readiness-v1");
      readiness.put("source_mode", "noesis_v2_engine");
      readiness.put("enabled_feed_subscription_count", 0);
      readiness.put("namespace", namespace);
      ArrayNode readinessModes = readiness.putArray("modes");

      ObjectNode discovery = json.createObjectNode();
      discovery.put("contract", "noesis-intake-modes-v2");
      ArrayNode discoveryModes = discovery.putArray("modes");

      for (String slug : V2_MODE_SLUGS) {
        JsonNode entry = bridge.call(userId, "preflight_intake_mode",
            json.createObjectNode().put("mode", slug));
        if (!"noesis-intake-preflight-v2".equals(entry.path("contract").asText())) {
          String reason = entry.path("error").path("code").asText("NOESIS_READINESS_INVALID");
          return ResponseEntity.ok().cacheControl(CacheControl.noStore())
              .body(Map.of("available", false, "reason", reason));
        }
        JsonNode spec = entry.path("mode_spec");
        String label = spec.path("label").asText("").isBlank() ? slug : spec.path("label").asText();
        boolean ready = entry.path("ready").asBoolean(false);
        ObjectNode modeNode = readinessModes.addObject();
        modeNode.put("mode", label);
        modeNode.put("slug", slug);
        modeNode.put("native_start_possible", ready);
        modeNode.put("complete_journey_ready", ready);
        ArrayNode blockers = modeNode.putArray("blockers");
        for (JsonNode blocker : entry.path("blockers")) {
          String detail = blocker.path("detail").asText(blocker.path("code").asText(blocker.asText("")));
          if (!detail.isBlank()) blockers.add(detail);
        }
        if (spec.isObject()) discoveryModes.add(spec);
      }
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", true, "discovery", discovery, "readiness", readiness));
    } catch (NoesisIntakeBridge.BridgeException error) {
      return ResponseEntity.ok().cacheControl(CacheControl.noStore())
          .body(Map.of("available", false, "reason", error.code()));
    }
  }

  @PostMapping("/call")
  public ResponseEntity<JsonNode> call(HttpServletRequest input) throws IOException {
    byte[] bytes = input.getInputStream().readNBytes(262_145);
    if (bytes.length > 262_144) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.PAYLOAD_TOO_LARGE, "NOESIS_CALL_TOO_LARGE");
    }
    Call request;
    try { request = json.readValue(bytes, Call.class); }
    catch (IOException error) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CALL_INVALID");
    }
    if (request == null || request.tool() == null) {
      throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_REQUEST, "NOESIS_CALL_INVALID");
    }
    JsonNode result = bridge.call(users.requireUserId(), request.tool(), request.arguments());
    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(result);
  }

  @ExceptionHandler(NoesisIntakeBridge.BridgeException.class)
  public ResponseEntity<BridgeError> error(NoesisIntakeBridge.BridgeException error) {
    return ResponseEntity.status(error.status()).cacheControl(CacheControl.noStore())
        .body(new BridgeError(error.code()));
  }
}
