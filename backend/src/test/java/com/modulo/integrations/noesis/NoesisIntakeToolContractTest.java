package com.modulo.integrations.noesis;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import java.util.Set;
import org.junit.jupiter.api.Test;

class NoesisIntakeToolContractTest {
  private final ObjectMapper json = new ObjectMapper();

  // tool-allowlist-reconcile/REQ-001
  // tool-allowlist-reconcile/REQ-002
  @Test
  void contractManifestMatchesAll68BridgeToolsAndClasspathCopy() throws Exception {
    JsonNode classpathContract = NoesisToolContractValidator.loadFromClasspath(json);
    List<String> errors = NoesisToolContractValidator.validate(classpathContract, NoesisIntakeBridge.TOOLS);
    assertTrue(errors.isEmpty(), "Expected valid contract manifest, got: " + errors);
    assertEquals(68, NoesisIntakeBridge.TOOLS.size());
    assertEquals(68, classpathContract.path("allowlist_count").asInt());
    assertFalse(NoesisIntakeBridge.TOOLS.contains(NoesisIntakeBridge.DISTILL_TOOL));

    Path sharedPath = resolveSharedContractPath();
    if (sharedPath != null) {
      byte[] sharedBytes = Files.readAllBytes(sharedPath);
      byte[] resourceBytes = NoesisToolContractValidator.class
          .getResourceAsStream(NoesisToolContractValidator.RESOURCE_PATH).readAllBytes();
      assertArrayEquals(sharedBytes, resourceBytes,
          "shared/contracts/noesis-intake-tool-contract.json must match classpath copy byte-for-byte");
    }

    // Validator MUST fail if allowlist differs from NoesisIntakeBridge.TOOLS
    Set<String> mutated = Set.of("discover_intake_modes");
    List<String> mismatchErrors = NoesisToolContractValidator.validate(classpathContract, mutated);
    assertFalse(mismatchErrors.isEmpty());
    assertTrue(mismatchErrors.stream().anyMatch(e -> e.contains("REQ-002")));
  }

  // tool-allowlist-reconcile/REQ-003
  @Test
  void rejectsSilentAliasingForNonAllowlistReferences() throws Exception {
    ObjectNode contract = ((ObjectNode) NoesisToolContractValidator.loadFromClasspath(json)).deepCopy();
    assertFalse(contract.path("silent_aliasing_allowed").asBoolean(true));

    ArrayNode refs = contract.putArray("non_allowlist_references");
    refs.addObject().put("name", "legacy_alias_tool").put("resolution_type", "silent_alias");
    List<String> errors = NoesisToolContractValidator.validate(contract, NoesisIntakeBridge.TOOLS);
    assertTrue(errors.stream().anyMatch(e -> e.contains("REQ-003")));

    // Explicit canonical replacement is accepted
    refs.removeAll();
    refs.addObject()
        .put("name", "old_route_tool")
        .put("resolution_type", "canonical_replacement")
        .put("canonical_tool", "route_intake_mode");
    assertTrue(NoesisToolContractValidator.validate(contract, NoesisIntakeBridge.TOOLS).isEmpty());

    // Signed ADR-0020 amendment with reference is accepted
    refs.removeAll();
    refs.addObject()
        .put("name", "future_stage_tool")
        .put("resolution_type", "adr_0020_amendment")
        .put("adr_reference", "ADR-0020#amendment-1");
    assertTrue(NoesisToolContractValidator.validate(contract, NoesisIntakeBridge.TOOLS).isEmpty());
  }

  // tool-allowlist-reconcile/REQ-008
  @Test
  void enforcesRegistryOrderVsSignalPriorityOrder() throws Exception {
    ObjectNode contract = ((ObjectNode) NoesisToolContractValidator.loadFromClasspath(json)).deepCopy();
    JsonNode routing = contract.path("routing_priority_contract");
    assertTrue(indexOf(routing.path("registry_order"), "decision_support")
        < indexOf(routing.path("registry_order"), "problem_solving"));
    assertTrue(indexOf(routing.path("signal_priority"), "problem_solving")
        < indexOf(routing.path("signal_priority"), "decision_support"));

    // Inverting signal_priority MUST fail validation
    ((ArrayNode) routing.path("signal_priority")).removeAll()
        .add("decision_support").add("problem_solving");
    List<String> errors = NoesisToolContractValidator.validate(contract, NoesisIntakeBridge.TOOLS);
    assertTrue(errors.stream().anyMatch(e -> e.contains("REQ-008")));
  }

  // tool-allowlist-reconcile/REQ-010
  @Test
  void documentsCanonicalFourEnclavesAndRbacScopes() throws Exception {
    JsonNode contract = NoesisToolContractValidator.loadFromClasspath(json);
    JsonNode scopes = contract.path("rbac_scopes");
    assertEquals("knowledge:read", scopes.path("READ").asText());
    assertEquals("knowledge:reviews:write", scopes.path("REVIEW").asText());
    assertEquals("knowledge:subscriptions:write", scopes.path("MONITOR").asText());
    assertEquals("knowledge:intake:write", scopes.path("INTAKE_WRITE").asText());
    assertEquals("embeddings:create", scopes.path("EMBEDDINGS").asText());
    assertEquals("noesis:kb:admin", scopes.path("KB_ADMIN").asText());

    JsonNode enclaves = contract.path("enclave_policies");
    for (String restricted : NoesisIntakeBridge.RESTRICTED_CUSTODY_TIERS) {
      JsonNode policy = enclaves.path(restricted);
      assertEquals("TLP:RED", policy.path("default_tlp").asText());
      assertFalse(policy.path("allow_cloud_llm").asBoolean(true));
      assertFalse(policy.path("remote_otlp_export").asBoolean(true));
      assertFalse(policy.path("publishable").asBoolean(true));
    }
    JsonNode internal = enclaves.path("internal_eng");
    assertEquals("TLP:AMBER", internal.path("default_tlp").asText());
    assertTrue(internal.path("allow_cloud_llm").asBoolean(false));
    assertTrue(internal.path("remote_otlp_export").asBoolean(false));
    assertTrue(internal.path("publishable").asBoolean(false));
  }

  private static int indexOf(JsonNode array, String target) {
    for (int i = 0; i < array.size(); i++) {
      if (target.equals(array.get(i).asText())) return i;
    }
    return -1;
  }

  private static Path resolveSharedContractPath() {
    for (Path candidate : List.of(
        Path.of("shared/contracts/noesis-intake-tool-contract.json"),
        Path.of("../shared/contracts/noesis-intake-tool-contract.json"))) {
      if (Files.isRegularFile(candidate)) return candidate;
    }
    return null;
  }
}
