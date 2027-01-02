package com.modulo.integrations.noesis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/** Machine-checks the canonical Noesis intake tool-allowlist reconciliation contract manifest. */
public final class NoesisToolContractValidator {
  public static final String CONTRACT_SCHEMA = "modulo.noesis.tool-allowlist-contract-v1";
  public static final String RESOURCE_PATH = "/noesis/noesis-intake-tool-contract.json";
  public static final int EXPECTED_ALLOWLIST_COUNT = 68;
  private static final Set<String> ALLOWED_STATUSES = Set.of("exposed", "unexposed_store_backed");
  private static final Set<String> ALLOWED_RESOLUTIONS =
      Set.of("canonical_replacement", "adr_0020_amendment", "blocked_pending_spec");

  private NoesisToolContractValidator() {}

  public static JsonNode loadFromClasspath(ObjectMapper json) throws IOException {
    try (InputStream in = NoesisToolContractValidator.class.getResourceAsStream(RESOURCE_PATH)) {
      if (in == null) {
        throw new IOException("Missing contract resource: " + RESOURCE_PATH);
      }
      return json.readTree(in);
    }
  }

  public static JsonNode loadFromPath(ObjectMapper json, Path path) throws IOException {
    return json.readTree(Files.readAllBytes(path));
  }

  /** Returns a list of contract validation errors; empty means valid. */
  public static List<String> validate(JsonNode contract, Set<String> bridgeTools) {
    List<String> errors = new ArrayList<>();
    if (contract == null || !contract.isObject()) {
      errors.add("REQ-001: contract root must be a JSON object");
      return errors;
    }
    if (!CONTRACT_SCHEMA.equals(contract.path("schema").asText(""))) {
      errors.add("REQ-001: unexpected schema " + contract.path("schema").asText(""));
    }

    JsonNode allowlist = contract.path("allowlist");
    if (!allowlist.isArray()) {
      errors.add("REQ-001: allowlist must be an array");
      return errors;
    }
    if (allowlist.size() != EXPECTED_ALLOWLIST_COUNT
        || contract.path("allowlist_count").asInt(-1) != EXPECTED_ALLOWLIST_COUNT) {
      errors.add("REQ-001: expected allowlist_count=" + EXPECTED_ALLOWLIST_COUNT
          + " got " + allowlist.size() + " / " + contract.path("allowlist_count").asInt(-1));
    }

    Set<String> manifestTools = new HashSet<>();
    for (JsonNode entry : allowlist) {
      String name = entry.path("name").asText("");
      String module = entry.path("handler_module").asText("");
      String symbol = entry.path("handler_symbol").asText("");
      String status = entry.path("status").asText("");
      if (name.isBlank() || module.isBlank() || symbol.isBlank()) {
        errors.add("REQ-001: incomplete handler mapping for " + name);
      }
      if (!ALLOWED_STATUSES.contains(status)) {
        errors.add("REQ-001: invalid status '" + status + "' for " + name);
      }
      if (!manifestTools.add(name)) {
        errors.add("REQ-001: duplicate allowlist entry " + name);
      }
    }

    if (!manifestTools.equals(bridgeTools)) {
      Set<String> onlyManifest = new HashSet<>(manifestTools);
      onlyManifest.removeAll(bridgeTools);
      Set<String> onlyBridge = new HashSet<>(bridgeTools);
      onlyBridge.removeAll(manifestTools);
      errors.add("REQ-002: allowlist mismatch onlyManifest=" + onlyManifest + " onlyBridge=" + onlyBridge);
    }

    JsonNode separate = contract.path("separate_endpoint");
    int distillCount = 0;
    if (separate.isArray()) {
      for (JsonNode entry : separate) {
        if (NoesisIntakeBridge.DISTILL_TOOL.equals(entry.path("name").asText(""))) {
          distillCount++;
          if (manifestTools.contains(NoesisIntakeBridge.DISTILL_TOOL)) {
            errors.add("REQ-004: distill_session_artifacts must not be in allowlist");
          }
          if (!"POST /api/integrations/noesis/distill".equals(entry.path("modulo_endpoint").asText(""))) {
            errors.add("REQ-004: distill_session_artifacts must route via POST /api/integrations/noesis/distill");
          }
          if (!"CUSTODY_EGRESS_DENIED".equals(entry.path("egress_denied_code").asText(""))
              || !"OBS-INV-02".equals(entry.path("otlp_invariant").asText(""))) {
            errors.add("REQ-005: distill_session_artifacts must specify CUSTODY_EGRESS_DENIED and OBS-INV-02");
          }
        }
      }
    }
    if (distillCount != 1) {
      errors.add("REQ-001: separate_endpoint must contain exactly one distill_session_artifacts entry");
    }

    if (!contract.has("silent_aliasing_allowed") || contract.path("silent_aliasing_allowed").asBoolean(true)) {
      errors.add("REQ-003: silent_aliasing_allowed must be false");
    }
    JsonNode nonAllowlist = contract.path("non_allowlist_references");
    if (nonAllowlist.isArray()) {
      for (JsonNode ref : nonAllowlist) {
        String name = ref.path("name").asText("");
        String resolution = ref.path("resolution_type").asText("");
        if (!ALLOWED_RESOLUTIONS.contains(resolution)) {
          errors.add("REQ-003: silent alias or invalid resolution_type '" + resolution + "' for " + name);
        }
        if ("canonical_replacement".equals(resolution)
            && !manifestTools.contains(ref.path("canonical_tool").asText(""))) {
          errors.add("REQ-003: canonical_replacement missing from allowlist for " + name);
        }
        if ("adr_0020_amendment".equals(resolution) && ref.path("adr_reference").asText("").isBlank()) {
          errors.add("REQ-003: adr_0020_amendment missing adr_reference for " + name);
        }
      }
    }

    List<String> regOrder = toStringList(contract.path("routing_priority_contract").path("registry_order"));
    List<String> sigOrder = toStringList(contract.path("routing_priority_contract").path("signal_priority"));
    int regDs = regOrder.indexOf("decision_support");
    int regPs = regOrder.indexOf("problem_solving");
    if (regDs < 0 || regPs < 0 || regDs >= regPs) {
      errors.add("REQ-008: registry_order must keep decision_support before problem_solving");
    }
    int sigDs = sigOrder.indexOf("decision_support");
    int sigPs = sigOrder.indexOf("problem_solving");
    if (sigDs < 0 || sigPs < 0 || sigPs >= sigDs) {
      errors.add("REQ-008: signal_priority must keep problem_solving strictly ahead of decision_support");
    }

    JsonNode enclaves = contract.path("enclave_policies");
    Set<String> enclaveKeys = new HashSet<>();
    enclaves.fieldNames().forEachRemaining(enclaveKeys::add);
    if (!NoesisIntakeBridge.CANONICAL_ENCLAVES.equals(enclaveKeys)) {
      errors.add("REQ-010: enclave_policies keys must match canonical four enclaves");
    }
    for (String tier : NoesisIntakeBridge.RESTRICTED_CUSTODY_TIERS) {
      JsonNode policy = enclaves.path(tier);
      if (policy.path("allow_cloud_llm").asBoolean(true)
          || policy.path("remote_otlp_export").asBoolean(true)
          || policy.path("publishable").asBoolean(true)) {
        errors.add("REQ-010: restricted enclave " + tier + " must block cloud LLM, remote OTLP, and publishing");
      }
    }
    return errors;
  }

  private static List<String> toStringList(JsonNode arrayNode) {
    List<String> out = new ArrayList<>();
    if (arrayNode != null && arrayNode.isArray()) {
      for (JsonNode item : arrayNode) {
        out.add(item.asText(""));
      }
    }
    return out;
  }
}
