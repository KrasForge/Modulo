package com.modulo.plugin.manifest;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.plugin.api.PluginException;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/**
 * ADR-0020 ({@code modulo.plugin-manifest-v2}) 200-plugin closed-world taxonomy registry validator
 * and static Soufflé architectural invariant enforcer.
 *
 * <p>Enforces:
 * <ol>
 *   <li>Exact 200 canonical plugins ({@code #001}–{@code #200}) across all 16 packs with zero gaps
 *       and zero duplicate IDs.</li>
 *   <li><b>Closure Gate against Plugin #201</b> ({@code CLOSED_WORLD_PLUGIN_201_BLOCKED}): any
 *       attempt to register a 201st plugin fails validation unless accompanied by an explicit
 *       {@link AdrAmendment} proving escape hatches ({@code #190}, {@code #084}, {@code #092})
 *       cannot fulfill the capability.</li>
 *   <li><b>Stateless Projector Read-Only Invariant</b> ({@code STATELESS_PROJECTOR_WRITE_FORBIDDEN}):
 *       no {@code stateless_projector} plugin may declare SQL/database write permissions.</li>
 *   <li><b>WASM Zero-Ambient-Authority Invariant</b> ({@code WASM_AMBIENT_AUTHORITY_FORBIDDEN}):
 *       every {@code WASM} plugin must declare {@code wasm_fuel_limit > 0},
 *       {@code allow_outbound_network == false}, and zero WASI network/filesystem imports.</li>
 *   <li><b>No Direct DB/FS Bypass ({@code SAB-LIFE-03})</b> ({@code DIRECT_DB_FS_BYPASS_FORBIDDEN}):
 *       rejects plugins declaring direct {@code pg}, {@code neo4j-driver}, or {@code std::fs}
 *       access outside {@code @modulo/core}.</li>
 * </ol>
 */
@Component
public class ClosedWorldRegistryValidator {

  public static final int CLOSED_WORLD_CAP = 200;
  public static final String REGISTRY_SCHEMA = "aristoteles.modulo.closed_world_registry-v1";
  public static final String MANIFEST_V2_SCHEMA_ID =
      "https://aristoteles.local/schemas/modulo.plugin-manifest-v2.json";

  public static final String CODE_PLUGIN_201_BLOCKED = "CLOSED_WORLD_PLUGIN_201_BLOCKED";
  public static final String CODE_STATELESS_WRITE_FORBIDDEN = "STATELESS_PROJECTOR_WRITE_FORBIDDEN";
  public static final String CODE_WASM_AMBIENT_AUTHORITY = "WASM_AMBIENT_AUTHORITY_FORBIDDEN";
  public static final String CODE_DIRECT_DB_FS_BYPASS = "DIRECT_DB_FS_BYPASS_FORBIDDEN";
  public static final String CODE_REGISTRY_INTEGRITY = "CLOSED_WORLD_REGISTRY_INTEGRITY_ERROR";

  public static final Map<String, Integer> PACK_QUOTAS =
      Collections.unmodifiableMap(
          new LinkedHashMap<>(
              Map.ofEntries(
                  Map.entry("notes", 14),
                  Map.entry("knowledge", 14),
                  Map.entry("execution", 14),
                  Map.entry("inbox", 12),
                  Map.entry("engineering", 16),
                  Map.entry("security_intel", 12),
                  Map.entry("workflows", 14),
                  Map.entry("data_science", 12),
                  Map.entry("finance", 14),
                  Map.entry("legal_gov", 10),
                  Map.entry("vitality", 14),
                  Map.entry("comms", 14),
                  Map.entry("media", 12),
                  Map.entry("physical", 8),
                  Map.entry("lab_bench", 6),
                  Map.entry("core_ops", 14))));

  public static final Set<String> VALID_PLUGIN_TYPES = Set.of("INTERNAL", "WASM", "EXTERNAL");

  public static final Set<String> VALID_CUSTODY_ROLES =
      Set.of(
          "core_vault_entity",
          "stateless_projector",
          "reviewer_gate",
          "protocol_bridge",
          "workflow_operator");

  public static final Set<String> VALID_TLPS = Set.of("TLP:RED", "TLP:AMBER", "TLP:CLEAR");

  public static final Set<String> VALID_ENCLAVES =
      Set.of(
          "personal_vault",
          "engagement_airgap",
          "pdk_nda_airgap",
          "internal_eng",
          "public_publish");

  public static final Set<String> VALID_SURFACES = Set.of("view", "node", "mcp", "widget");

  private static final Pattern PLUGIN_ID =
      Pattern.compile("^[a-z][a-z0-9_]*\\.[a-z0-9][a-z0-9_]{1,127}$");
  private static final Pattern ADR_ID = Pattern.compile("^ADR-\\d{4,}$");

  private static final Set<String> FORBIDDEN_DIRECT_DB_FS_IMPORTS =
      Set.of(
          "pg",
          "pg-native",
          "postgres",
          "postgresql",
          "psycopg",
          "psycopg2",
          "psycopg3",
          "asyncpg",
          "sqlx",
          "diesel",
          "neo4j",
          "neo4j-driver",
          "py2neo",
          "std::fs",
          "tokio::fs",
          "node:fs",
          "fs",
          "fs/promises",
          "java.nio.file.files",
          "java.io.file",
          "java.sql",
          "org.postgresql");

  private static final List<String> FORBIDDEN_WASI_PREFIXES =
      List.of(
          "wasi_snapshot_preview1",
          "wasi_unstable",
          "wasi:io",
          "wasi:filesystem",
          "wasi:sockets",
          "wasi:http",
          "wasi:cli",
          "fd_write",
          "fd_read",
          "path_open",
          "sock_open",
          "sock_accept",
          "sock_recv",
          "sock_send");

  private static final ObjectMapper JSON = new ObjectMapper();

  public record Violation(String code, String pluginId, String message) {}

  /**
   * Explicit ADR-0020 amendment proof required to admit a 201st plugin beyond the closed-world cap.
   */
  public record AdrAmendment(
      String adrId,
      String justification,
      boolean cannotUseCustomEntityBuilder190,
      boolean cannotUseWasmPolyglotRunner084,
      boolean cannotUseDeclarativeProtocolBridge092) {
    public boolean isValid() {
      return adrId != null
          && ADR_ID.matcher(adrId.strip()).matches()
          && justification != null
          && justification.strip().length() >= 16
          && cannotUseCustomEntityBuilder190
          && cannotUseWasmPolyglotRunner084
          && cannotUseDeclarativeProtocolBridge092;
    }
  }

  public record RegistrySnapshot(
      int pluginCount,
      Map<String, Integer> packCounts,
      Map<Integer, String> numberToId,
      Map<String, JsonNode> pluginsById) {}

  /** Loads and validates {@code shared/plugins/closed-world-registry-200.json}. */
  public RegistrySnapshot loadDefaultRegistry() throws PluginException {
    for (Path candidate :
        List.of(
            Path.of("shared/plugins/closed-world-registry-200.json"),
            Path.of("../shared/plugins/closed-world-registry-200.json"))) {
      if (Files.isRegularFile(candidate)) {
        return loadRegistry(candidate);
      }
    }
    throw new PluginException("Unable to locate shared/plugins/closed-world-registry-200.json");
  }

  public RegistrySnapshot loadRegistry(Path registryFile) throws PluginException {
    if (registryFile == null || !Files.isRegularFile(registryFile)) {
      throw new PluginException("Closed-world registry file not found: " + registryFile);
    }
    JsonNode root;
    try {
      root = JSON.readTree(Files.readString(registryFile, StandardCharsets.UTF_8));
    } catch (IOException failure) {
      throw new PluginException("Failed to read closed-world registry: " + failure.getMessage(), failure);
    }

    List<Violation> violations = validateRegistry(root, null);
    if (!violations.isEmpty()) {
      String summary =
          violations.stream()
              .limit(10)
              .map(v -> v.code() + "[" + v.pluginId() + "]: " + v.message())
              .reduce((a, b) -> a + "; " + b)
              .orElse("");
      throw new PluginException(
          "ADR-0020 closed-world registry validation failed ("
              + violations.size()
              + " violation(s)): "
              + summary);
    }

    Map<Integer, String> numberToId = new LinkedHashMap<>();
    Map<String, JsonNode> pluginsById = new LinkedHashMap<>();
    Map<String, Integer> packCounts = new LinkedHashMap<>();
    for (JsonNode plugin : root.path("plugins")) {
      int num = plugin.path("plugin_number").asInt();
      String id = plugin.path("id").asText();
      String pack = plugin.path("pack").asText();
      numberToId.put(num, id);
      pluginsById.put(id, plugin);
      packCounts.merge(pack, 1, Integer::sum);
    }
    return new RegistrySnapshot(
        pluginsById.size(),
        Collections.unmodifiableMap(packCounts),
        Collections.unmodifiableMap(numberToId),
        Collections.unmodifiableMap(pluginsById));
  }

  /**
   * Validates the full 200-plugin closed-world registry document, enforcing exact 1..200 numbering,
   * 16-pack quotas, Closure Gate against plugin #201, and all four Soufflé invariants.
   */
  public List<Violation> validateRegistry(JsonNode root, AdrAmendment adrAmendment) {
    List<Violation> violations = new ArrayList<>();
    if (root == null || !root.isObject()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, "<registry>", "Registry root must be a JSON object."));
      return violations;
    }
    if (!REGISTRY_SCHEMA.equals(root.path("schema").asText(""))) {
      violations.add(
          new Violation(
              CODE_REGISTRY_INTEGRITY,
              "<registry>",
              "Registry schema must equal \"" + REGISTRY_SCHEMA + "\"."));
    }
    JsonNode plugins = root.path("plugins");
    if (!plugins.isArray()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, "<registry>", "Registry \"plugins\" must be an array."));
      return violations;
    }

    boolean amended = adrAmendment != null && adrAmendment.isValid();
    if (plugins.size() > CLOSED_WORLD_CAP && !amended) {
      violations.add(
          new Violation(
              CODE_PLUGIN_201_BLOCKED,
              "#" + (CLOSED_WORLD_CAP + 1),
              "Closed-world cap of "
                  + CLOSED_WORLD_CAP
                  + " plugins exceeded ("
                  + plugins.size()
                  + " plugins). Registering plugin #201+ requires an explicit ADR amendment."));
    } else if (plugins.size() < CLOSED_WORLD_CAP) {
      violations.add(
          new Violation(
              CODE_REGISTRY_INTEGRITY,
              "<registry>",
              "Expected exact " + CLOSED_WORLD_CAP + " plugins, found " + plugins.size() + "."));
    }

    Set<Integer> seenNumbers = new HashSet<>();
    Set<String> seenIds = new HashSet<>();
    Map<String, Integer> actualPackCounts = new HashMap<>();

    for (JsonNode plugin : plugins) {
      String id = plugin.path("id").asText("<missing-id>");
      int number = plugin.path("plugin_number").asInt(-1);

      violations.addAll(validatePluginManifest(plugin, adrAmendment));

      if (number >= 1) {
        if (!seenNumbers.add(number)) {
          violations.add(
              new Violation(
                  CODE_REGISTRY_INTEGRITY, id, "Duplicate plugin_number #" + number + "."));
        }
      }
      if (plugin.hasNonNull("id") && !seenIds.add(id)) {
        violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "Duplicate plugin id \"" + id + "\"."));
      }
      String pack = plugin.path("pack").asText("");
      if (!pack.isEmpty()) {
        actualPackCounts.merge(pack, 1, Integer::sum);
      }
    }

    // Verify zero gaps across #001..#200
    for (int expected = 1; expected <= CLOSED_WORLD_CAP; expected++) {
      if (!seenNumbers.contains(expected)) {
        violations.add(
            new Violation(
                CODE_REGISTRY_INTEGRITY,
                "#" + expected,
                "Missing canonical plugin slot #" + String.format(Locale.ROOT, "%03d", expected) + "."));
      }
    }

    // Verify exact 16-pack quotas (when not amended past 200)
    if (!amended) {
      for (Map.Entry<String, Integer> quota : PACK_QUOTAS.entrySet()) {
        int actual = actualPackCounts.getOrDefault(quota.getKey(), 0);
        if (actual != quota.getValue()) {
          violations.add(
              new Violation(
                  CODE_REGISTRY_INTEGRITY,
                  quota.getKey(),
                  "Pack \""
                      + quota.getKey()
                      + "\" must contain exact "
                      + quota.getValue()
                      + " plugins, found "
                      + actual
                      + "."));
        }
      }
      for (String pack : actualPackCounts.keySet()) {
        if (!PACK_QUOTAS.containsKey(pack)) {
          violations.add(
              new Violation(
                  CODE_REGISTRY_INTEGRITY, pack, "Unknown pack \"" + pack + "\" outside the 16 canonical packs."));
        }
      }
    }

    return List.copyOf(violations);
  }

  /**
   * Validates a single {@code modulo.plugin-manifest-v2} object against ADR-0020 schema and all
   * four Soufflé invariants (including the Closure Gate against plugin #201).
   */
  public List<Violation> validatePluginManifest(JsonNode manifest, AdrAmendment adrAmendment) {
    List<Violation> violations = new ArrayList<>();
    if (manifest == null || !manifest.isObject()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, "<null>", "Plugin manifest must be a JSON object."));
      return violations;
    }

    String id = manifest.path("id").asText("<missing-id>");
    boolean amended = adrAmendment != null && adrAmendment.isValid();

    if (!manifest.hasNonNull("plugin_number") || !manifest.get("plugin_number").isInt()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "plugin_number must be an integer."));
    } else {
      int number = manifest.get("plugin_number").asInt();
      if (number < 1) {
        violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "plugin_number must be >= 1."));
      } else if (number > CLOSED_WORLD_CAP && !amended) {
        violations.add(
            new Violation(
                CODE_PLUGIN_201_BLOCKED,
                id,
                "Plugin #"
                    + number
                    + " exceeds closed-world cap ("
                    + CLOSED_WORLD_CAP
                    + "); explicit ADR amendment is required."));
      }
    }

    if (!manifest.hasNonNull("id") || !PLUGIN_ID.matcher(id).matches()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "Invalid plugin id \"" + id + "\"."));
    }

    String pack = manifest.path("pack").asText("");
    if (!PACK_QUOTAS.containsKey(pack)) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "Invalid pack \"" + pack + "\"."));
    } else if (id.contains(".") && !id.startsWith(pack + ".")) {
      violations.add(
          new Violation(
              CODE_REGISTRY_INTEGRITY,
              id,
              "Plugin id \"" + id + "\" must share prefix with pack \"" + pack + "\"."));
    }

    // Runtime & WASM Zero-Ambient-Authority Invariant
    JsonNode runtime = manifest.path("runtime");
    JsonNode custody = manifest.path("custody");
    if (!runtime.isObject()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "runtime object is required."));
    } else {
      String pluginType = runtime.path("plugin_type").asText("");
      if (!VALID_PLUGIN_TYPES.contains(pluginType)) {
        violations.add(
            new Violation(CODE_REGISTRY_INTEGRITY, id, "Invalid runtime.plugin_type \"" + pluginType + "\"."));
      }
      if ("WASM".equals(pluginType)) {
        JsonNode fuel = runtime.get("wasm_fuel_limit");
        if (fuel == null || !fuel.isIntegralNumber() || fuel.asLong() <= 0) {
          violations.add(
              new Violation(
                  CODE_WASM_AMBIENT_AUTHORITY,
                  id,
                  "WASM plugin must declare bounded runtime.wasm_fuel_limit > 0."));
        }
        if (custody.isObject() && custody.path("allow_outbound_network").asBoolean(true)) {
          violations.add(
              new Violation(
                  CODE_WASM_AMBIENT_AUTHORITY,
                  id,
                  "WASM plugin must declare custody.allow_outbound_network == false."));
        }
        JsonNode wasmTarget = runtime.get("wasm_target");
        if (wasmTarget != null
            && !wasmTarget.isNull()
            && !"wasm32-unknown-unknown".equals(wasmTarget.asText(""))) {
          violations.add(
              new Violation(
                  CODE_WASM_AMBIENT_AUTHORITY,
                  id,
                  "WASM plugin target must be wasm32-unknown-unknown (no WASI ambient authority)."));
        }
        JsonNode wasiImports = runtime.path("wasi_imports");
        if (wasiImports.isArray()) {
          for (JsonNode imp : wasiImports) {
            String rawImp = imp.asText("").trim().toLowerCase(Locale.ROOT);
            if (!rawImp.isEmpty() && isForbiddenWasiImport(rawImp)) {
              violations.add(
                  new Violation(
                      CODE_WASM_AMBIENT_AUTHORITY,
                      id,
                      "WASM plugin forbids WASI net/fs import \"" + imp.asText() + "\"."));
            }
          }
        }
      }
    }

    // Custody, Stateless Projector Read-Only Invariant, and Direct DB/FS Bypass Invariant
    if (!custody.isObject()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "custody object is required."));
    } else {
      String role = custody.path("role").asText("");
      if (!VALID_CUSTODY_ROLES.contains(role)) {
        violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "Invalid custody.role \"" + role + "\"."));
      }
      String tlp = custody.path("default_tlp").asText("");
      if (!VALID_TLPS.contains(tlp)) {
        violations.add(
            new Violation(CODE_REGISTRY_INTEGRITY, id, "Invalid custody.default_tlp \"" + tlp + "\"."));
      }
      if (!custody.has("allow_cloud_llm") || !custody.get("allow_cloud_llm").isBoolean()) {
        violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "custody.allow_cloud_llm boolean is required."));
      }
      if (!custody.has("allow_outbound_network") || !custody.get("allow_outbound_network").isBoolean()) {
        violations.add(
            new Violation(CODE_REGISTRY_INTEGRITY, id, "custody.allow_outbound_network boolean is required."));
      }
      if (!custody.has("requires_ed25519_signature")
          || !custody.get("requires_ed25519_signature").isBoolean()) {
        violations.add(
            new Violation(CODE_REGISTRY_INTEGRITY, id, "custody.requires_ed25519_signature boolean is required."));
      }

      validateEnclaveList(id, "allowed_enclaves", custody.path("allowed_enclaves"), violations);
      validateEnclaveList(id, "forbidden_enclaves", custody.path("forbidden_enclaves"), violations);

      // Invariant 2: Stateless Projector Read-Only Guarantee
      if ("stateless_projector".equals(role)) {
        boolean sqlWriteFlag = custody.path("sql_write").asBoolean(false);
        JsonNode writePerms = custody.path("sql_write_permissions");
        if (sqlWriteFlag || (writePerms.isArray() && !writePerms.isEmpty())) {
          violations.add(
              new Violation(
                  CODE_STATELESS_WRITE_FORBIDDEN,
                  id,
                  "stateless_projector plugin is strictly read-only and may not declare SQL write permissions."));
        }
      }

      // Invariant 1 (SAB-LIFE-03): No Direct DB or Vault FS Bypass
      JsonNode directImports = custody.path("direct_imports");
      if (directImports.isArray()) {
        List<String> imports = new ArrayList<>();
        directImports.forEach(node -> imports.add(node.asText("")));
        violations.addAll(checkDirectDbFsBypass(id, imports));
      }
    }

    // Surfaces
    JsonNode surfaces = manifest.path("surfaces");
    if (!surfaces.isObject()) {
      violations.add(new Violation(CODE_REGISTRY_INTEGRITY, id, "surfaces object is required."));
    } else {
      JsonNode declared = surfaces.path("declared");
      if (!declared.isArray() || declared.isEmpty()) {
        violations.add(
            new Violation(CODE_REGISTRY_INTEGRITY, id, "surfaces.declared must contain at least one surface."));
      } else {
        for (JsonNode s : declared) {
          if (!VALID_SURFACES.contains(s.asText(""))) {
            violations.add(
                new Violation(CODE_REGISTRY_INTEGRITY, id, "Invalid surface \"" + s.asText() + "\"."));
          }
        }
      }
    }

    // Telemetry zero-content invariant
    JsonNode telemetry = manifest.path("telemetry");
    if (!telemetry.isObject() || !telemetry.path("otlp_zero_content").asBoolean(false)) {
      violations.add(
          new Violation(
              CODE_REGISTRY_INTEGRITY, id, "telemetry.otlp_zero_content must be true (ADR-0014)."));
    }

    return List.copyOf(violations);
  }

  /**
   * Closure Gate against Plugin #201 when attempting to admit a new plugin into an existing
   * closed-world registry.
   */
  public List<Violation> evaluatePluginAdmission(
      RegistrySnapshot existing, JsonNode candidateManifest, AdrAmendment adrAmendment) {
    List<Violation> violations = new ArrayList<>(validatePluginManifest(candidateManifest, adrAmendment));
    if (existing == null || candidateManifest == null || !candidateManifest.isObject()) {
      return List.copyOf(violations);
    }
    String id = candidateManifest.path("id").asText("<missing-id>");
    boolean alreadyCanonical = existing.pluginsById().containsKey(id);
    boolean amended = adrAmendment != null && adrAmendment.isValid();
    if (!alreadyCanonical && existing.pluginCount() >= CLOSED_WORLD_CAP && !amended) {
      boolean alreadyReported =
          violations.stream().anyMatch(v -> CODE_PLUGIN_201_BLOCKED.equals(v.code()));
      if (!alreadyReported) {
        violations.add(
            new Violation(
                CODE_PLUGIN_201_BLOCKED,
                id,
                "Cannot admit 201st plugin \""
                    + id
                    + "\" into the 200-plugin closed-world registry without an explicit ADR amendment."));
      }
    }
    return List.copyOf(violations);
  }

  /**
   * Architectural Soufflé Invariant #1 ({@code SAB-LIFE-03}): rejects plugins importing direct
   * PostgreSQL, Neo4j, or filesystem primitives outside {@code @modulo/core}.
   */
  public List<Violation> checkDirectDbFsBypass(String pluginId, Collection<String> imports) {
    if (imports == null || imports.isEmpty()) {
      return List.of();
    }
    List<Violation> violations = new ArrayList<>();
    for (String raw : imports) {
      if (raw == null || raw.isBlank()) continue;
      String normalized = raw.trim().toLowerCase(Locale.ROOT);
      if (normalized.startsWith("@modulo/core")) {
        continue;
      }
      if (isForbiddenDirectImport(normalized)) {
        violations.add(
            new Violation(
                CODE_DIRECT_DB_FS_BYPASS,
                pluginId,
                "Direct DB/FS import \""
                    + raw.trim()
                    + "\" bypasses @modulo/core custody traits (ADR-0013/ADR-0020/SAB-LIFE-03)."));
      }
    }
    return List.copyOf(violations);
  }

  public Optional<JsonNode> findCanonicalPlugin(RegistrySnapshot snapshot, String idOrAlias) {
    if (snapshot == null || idOrAlias == null || idOrAlias.isBlank()) {
      return Optional.empty();
    }
    JsonNode direct = snapshot.pluginsById().get(idOrAlias.trim());
    if (direct != null) {
      return Optional.of(direct);
    }
    for (JsonNode plugin : snapshot.pluginsById().values()) {
      JsonNode aliases = plugin.path("legacy_aliases");
      if (aliases.isArray()) {
        for (JsonNode alias : aliases) {
          if (idOrAlias.trim().equals(alias.asText(""))) {
            return Optional.of(plugin);
          }
        }
      }
    }
    return Optional.empty();
  }

  private static boolean isForbiddenDirectImport(String normalized) {
    if (FORBIDDEN_DIRECT_DB_FS_IMPORTS.contains(normalized)) {
      return true;
    }
    return normalized.startsWith("std::fs::")
        || normalized.startsWith("tokio::fs::")
        || normalized.startsWith("java.sql.")
        || normalized.startsWith("java.nio.file.")
        || normalized.startsWith("org.postgresql.")
        || normalized.startsWith("neo4j-driver/")
        || normalized.startsWith("pg/");
  }

  private static boolean isForbiddenWasiImport(String normalized) {
    for (String prefix : FORBIDDEN_WASI_PREFIXES) {
      if (normalized.equals(prefix) || normalized.startsWith(prefix + ".") || normalized.startsWith(prefix + "/")) {
        return true;
      }
    }
    return normalized.contains("wasi");
  }

  private static void validateEnclaveList(
      String pluginId, String fieldName, JsonNode node, List<Violation> violations) {
    if (!node.isArray()) {
      violations.add(
          new Violation(CODE_REGISTRY_INTEGRITY, pluginId, "custody." + fieldName + " must be an array."));
      return;
    }
    for (JsonNode entry : node) {
      if (!VALID_ENCLAVES.contains(entry.asText(""))) {
        violations.add(
            new Violation(
                CODE_REGISTRY_INTEGRITY,
                pluginId,
                "Invalid enclave \"" + entry.asText() + "\" in custody." + fieldName + "."));
      }
    }
  }
}
