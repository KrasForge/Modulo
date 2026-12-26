package com.modulo.plugin;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.core.io.ClassPathResource;
import org.springframework.stereotype.Service;

/**
 * Authoritative backend catalog for all 200 canonical ADR-0020 closed-world Modulo plugins (#001-#200).
 * Loaded from {@code classpath:plugin/closed-world-registry-200.json} so every runtime (local, Docker,
 * NixOS fat JAR) serves the exact 200-plugin taxonomy with custody and runtime metadata.
 */
@Service
public class ClosedWorldPluginCatalogService {

  public static final int EXPECTED_PLUGIN_COUNT = 200;
  private static final String REGISTRY_RESOURCE = "plugin/closed-world-registry-200.json";

  public record ClosedWorldPluginRecord(
      int pluginNumber,
      String id,
      String pack,
      String version,
      String scope,
      String pluginType,
      Long wasmFuelLimit,
      String externalNatsSubjectPrefix,
      String custodyRole,
      String defaultTlp,
      List<String> allowedEnclaves,
      List<String> forbiddenEnclaves,
      boolean allowCloudLlm,
      boolean allowOutboundNetwork,
      boolean requiresEd25519Signature,
      List<String> declaredSurfaces,
      List<String> views,
      List<String> workflowNodes,
      List<String> mcpTools,
      List<String> widgets,
      List<String> legacyAliases,
      boolean otlpZeroContent,
      String otlpSpanPrefix) {}

  private final List<ClosedWorldPluginRecord> allPlugins;
  private final Map<String, ClosedWorldPluginRecord> byId;
  private final Map<String, Integer> packCounts;

  public ClosedWorldPluginCatalogService(ObjectMapper objectMapper) {
    List<ClosedWorldPluginRecord> loaded = new ArrayList<>();
    Map<String, ClosedWorldPluginRecord> index = new LinkedHashMap<>();
    Map<String, Integer> counts = new LinkedHashMap<>();
    try (InputStream is = new ClassPathResource(REGISTRY_RESOURCE).getInputStream()) {
      JsonNode root = objectMapper.readTree(is);
      JsonNode pluginsNode = root.path("plugins");
      if (!pluginsNode.isArray()) {
        throw new IllegalStateException("closed-world-registry-200.json missing plugins array");
      }
      for (JsonNode node : pluginsNode) {
        JsonNode runtime = node.path("runtime");
        JsonNode custody = node.path("custody");
        JsonNode surfaces = node.path("surfaces");
        JsonNode telemetry = node.path("telemetry");
        ClosedWorldPluginRecord rec =
            new ClosedWorldPluginRecord(
                node.path("plugin_number").asInt(),
                node.path("id").asText(),
                node.path("pack").asText(),
                node.path("version").asText("2.0.0"),
                node.path("scope").asText(""),
                runtime.path("plugin_type").asText("INTERNAL"),
                runtime.hasNonNull("wasm_fuel_limit") ? runtime.path("wasm_fuel_limit").asLong() : null,
                runtime.hasNonNull("external_nats_subject_prefix")
                    ? runtime.path("external_nats_subject_prefix").asText()
                    : null,
                custody.path("role").asText("core_vault_entity"),
                custody.path("default_tlp").asText("TLP:RED"),
                stringList(custody.path("allowed_enclaves")),
                stringList(custody.path("forbidden_enclaves")),
                custody.path("allow_cloud_llm").asBoolean(false),
                custody.path("allow_outbound_network").asBoolean(false),
                custody.path("requires_ed25519_signature").asBoolean(false),
                stringList(surfaces.path("declared")),
                stringList(surfaces.path("views")),
                stringList(surfaces.path("workflow_nodes")),
                stringList(surfaces.path("mcp_tools")),
                stringList(surfaces.path("widgets")),
                stringList(node.path("legacy_aliases")),
                telemetry.path("otlp_zero_content").asBoolean(true),
                telemetry.path("span_prefix").asText(""));
        loaded.add(rec);
        index.put(rec.id(), rec);
        counts.merge(rec.pack(), 1, Integer::sum);
      }
    } catch (IOException e) {
      throw new IllegalStateException("Failed to load " + REGISTRY_RESOURCE, e);
    }
    if (loaded.size() != EXPECTED_PLUGIN_COUNT) {
      throw new IllegalStateException(
          "Expected exactly " + EXPECTED_PLUGIN_COUNT + " closed-world plugins, found " + loaded.size());
    }
    this.allPlugins = Collections.unmodifiableList(loaded);
    this.byId = Collections.unmodifiableMap(index);
    this.packCounts = Collections.unmodifiableMap(counts);
  }

  private static List<String> stringList(JsonNode node) {
    if (!node.isArray()) {
      return List.of();
    }
    List<String> out = new ArrayList<>(node.size());
    for (JsonNode item : node) {
      out.add(item.asText());
    }
    return Collections.unmodifiableList(out);
  }

  public List<ClosedWorldPluginRecord> listPlugins(String pack, String runtimeType, String enclave) {
    return allPlugins.stream()
        .filter(p -> pack == null || pack.isBlank() || p.pack().equals(pack))
        .filter(p -> runtimeType == null || runtimeType.isBlank() || p.pluginType().equalsIgnoreCase(runtimeType))
        .filter(p -> enclave == null || enclave.isBlank() || p.allowedEnclaves().contains(enclave))
        .toList();
  }

  public Optional<ClosedWorldPluginRecord> findById(String pluginId) {
    return Optional.ofNullable(byId.get(pluginId));
  }

  public Map<String, Integer> packCounts() {
    return packCounts;
  }

  public int totalCount() {
    return allPlugins.size();
  }
}
