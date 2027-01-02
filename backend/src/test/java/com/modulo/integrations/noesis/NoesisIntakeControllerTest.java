package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;

class NoesisIntakeControllerTest {
  private final ObjectMapper json = new ObjectMapper();
  private final AuthenticatedUserService users = mock(AuthenticatedUserService.class);
  private final NoesisIntakeBridge bridge = mock(NoesisIntakeBridge.class);
  private final NoesisIntakeController controller = new NoesisIntakeController(users, bridge, json);

  @Test
  void preflightRequiresScopedReadinessAndKeepsPartialModesVisible() throws Exception {
    when(bridge.configured()).thenReturn(true);
    when(users.requireUserId()).thenReturn(7L);
    JsonNode readiness = json.readTree("{\"contract\":\"noesis-intake-readiness-v1\","
        + "\"source_mode\":\"unknown_live_or_fixture\","
        + "\"enabled_feed_subscription_count\":0,"
        + "\"modes\":[{\"mode\":\"Maintenance\",\"native_start_possible\":true,"
        + "\"complete_journey_ready\":false,\"blockers\":[\"Impact pending\"]}]}");
    JsonNode discovery = json.readTree("{\"contract\":\"noesis-intake-modes-v1\"}");
    when(bridge.call(eq(7L), eq("preflight_intake_mode"), any(JsonNode.class)))
        .thenReturn(readiness);
    when(bridge.call(eq(7L), eq("discover_intake_modes"), any(JsonNode.class)))
        .thenReturn(discovery);

    var result = controller.preflight("research");
    @SuppressWarnings("unchecked")
    var body = (Map<String, Object>) result.getBody();
    assertTrue((Boolean) body.get("available"));
    assertEquals(readiness, body.get("readiness"));
    verify(bridge).call(eq(7L), eq("preflight_intake_mode"),
        eq(json.createObjectNode().put("namespace", "research")));
  }

  @Test
  void preflightDoesNotCallPublicDiscoveryAfterDeniedNamespace() throws Exception {
    when(bridge.configured()).thenReturn(true);
    when(users.requireUserId()).thenReturn(7L);
    when(bridge.call(eq(7L), eq("preflight_intake_mode"), any(JsonNode.class)))
        .thenReturn(json.readTree("{\"ok\":false,\"error\":{\"code\":\"unauthorized\"}}"));

    var result = controller.preflight("private");
    @SuppressWarnings("unchecked")
    var body = (Map<String, Object>) result.getBody();
    assertEquals(false, body.get("available"));
    assertEquals("unauthorized", body.get("reason"));
  }

  @Test
  void preflightAdaptsNoesisV2PerModeReadiness() throws Exception {
    when(bridge.configured()).thenReturn(true);
    when(users.requireUserId()).thenReturn(1L);
    when(bridge.call(eq(1L), eq("preflight_intake_mode"), any(JsonNode.class)))
        .thenAnswer(invocation -> {
          JsonNode args = invocation.getArgument(2);
          if (args.has("namespace")) {
            throw new NoesisIntakeBridge.BridgeException(HttpStatus.BAD_GATEWAY, "NOESIS_TOOL_ERROR");
          }
          String slug = args.path("mode").asText();
          boolean blocked = "maintenance".equals(slug);
          return json.readTree("{\"contract\":\"noesis-intake-preflight-v2\","
              + "\"mode\":\"" + slug + "\","
              + "\"ready\":" + (!blocked) + ","
              + "\"blockers\":" + (blocked ? "[{\"code\":\"missing_scope\",\"detail\":\"needs reviews:write\"}]" : "[]") + ","
              + "\"mode_spec\":{\"mode\":\"" + slug + "\",\"label\":\"" + (blocked ? "Maintenance" : slug) + "\"}}");
        });

    var result = controller.preflight("research");
    @SuppressWarnings("unchecked")
    var body = (Map<String, Object>) result.getBody();
    assertTrue((Boolean) body.get("available"));
    JsonNode readiness = (JsonNode) body.get("readiness");
    assertEquals("noesis_v2_engine", readiness.path("source_mode").asText());
    assertEquals(10, readiness.path("modes").size());
    // canonical-mode-order/REQ-036: 4. Problem-Solving precedes 5. Decision Support, dispatched by snake_case slug
    assertEquals("problem_solving", readiness.path("modes").get(3).path("mode").asText());
    assertEquals("decision_support", readiness.path("modes").get(4).path("mode").asText());
    JsonNode maintenance = readiness.path("modes").get(9);
    assertEquals("Maintenance", maintenance.path("mode").asText());
    assertEquals(false, maintenance.path("native_start_possible").asBoolean());
    assertEquals("needs reviews:write", maintenance.path("blockers").get(0).asText());
    JsonNode discovery = (JsonNode) body.get("discovery");
    assertEquals("noesis-intake-modes-v2", discovery.path("contract").asText());
    assertEquals(10, discovery.path("modes").size());
  }
}
