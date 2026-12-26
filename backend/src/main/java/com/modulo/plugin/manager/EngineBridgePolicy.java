package com.modulo.plugin.manager;

import com.modulo.plugin.api.PluginException;
import com.modulo.plugin.manifest.PluginTaxonomyManifest;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import java.util.Locale;
import java.util.Set;
import org.springframework.stereotype.Component;

/**
 * ADR-0013 (MODULO-222) bridge-only sibling engine RPC enforcement policy.
 *
 * <p>Only registered {@code archetype = "bridge"} first-party plugins ({@code platform.bridge_*})
 * holding {@code mtls.engine_rpc} may invoke direct mTLS RPC endpoints on sibling Aristoteles
 * engines ({@code noesis}, {@code chora}, {@code praxis}, {@code metron}, {@code basanos},
 * {@code morphe}). Non-bridge plugins must call sibling engines exclusively via a registered bridge
 * matching their declared {@code engine_bridges} scopes.
 */
@Component
public class EngineBridgePolicy {

  public static final Set<String> SIBLING_ENGINES =
      Set.of("noesis", "chora", "praxis", "metron", "basanos", "morphe", "logos", "laplace");

  private final PluginTaxonomyValidator taxonomyValidator;

  public EngineBridgePolicy(PluginTaxonomyValidator taxonomyValidator) {
    this.taxonomyValidator = taxonomyValidator;
  }

  /**
   * Fails closed unless {@code pluginId} is the registered first-party {@code bridge} plugin for
   * {@code targetEngine} holding {@code mtls.engine_rpc}.
   */
  public void assertDirectEngineRpcAllowed(String pluginId, String targetEngine) throws PluginException {
    String engine = normalizeEngine(targetEngine);
    if (pluginId == null || pluginId.isBlank()) {
      throw new PluginException("Direct mTLS engine RPC denied: missing caller pluginId.");
    }

    PluginTaxonomyManifest manifest =
        taxonomyValidator
            .find(pluginId)
            .orElseThrow(
                () ->
                    new PluginException(
                        "Direct mTLS engine RPC denied: plugin \""
                            + pluginId
                            + "\" is not registered in ADR-0013 taxonomy."));

    if (!"bridge".equals(manifest.archetype())) {
      throw new PluginException(
          "Direct mTLS engine RPC denied: plugin \""
              + pluginId
              + "\" has archetype \""
              + manifest.archetype()
              + "\" (only archetype=\"bridge\" may invoke sibling engine \""
              + engine
              + "\").");
    }

    if (!"first_party".equals(manifest.runtime())) {
      throw new PluginException(
          "Direct mTLS engine RPC denied: bridge \""
              + pluginId
              + "\" must use runtime=\"first_party\" (found \""
              + manifest.runtime()
              + "\").");
    }

    if (!manifest.hasCapability("mtls.engine_rpc")) {
      throw new PluginException(
          "Direct mTLS engine RPC denied: bridge \""
              + pluginId
              + "\" does not declare capability \"mtls.engine_rpc\".");
    }

    String expectedBridgeId = "platform.bridge_" + engine;
    if (!expectedBridgeId.equals(manifest.id())) {
      throw new PluginException(
          "Direct mTLS engine RPC denied: bridge \""
              + pluginId
              + "\" is not authorized for sibling engine \""
              + engine
              + "\" (expected \""
              + expectedBridgeId
              + "\").");
    }

    boolean hasEngineScope =
        manifest.engineBridges().stream().anyMatch(scope -> scope.startsWith(engine + ":"));
    if (!hasEngineScope) {
      throw new PluginException(
          "Direct mTLS engine RPC denied: bridge \""
              + pluginId
              + "\" declares no engine_bridges scope for \""
              + engine
              + "\".");
    }
  }

  /**
   * Resolves the registered {@code platform.bridge_<engine>} for a non-bridge plugin call, verifying
   * that the caller declared the requested bridge scope and that the target bridge itself is valid.
   */
  public PluginTaxonomyManifest resolveDelegatedBridge(
      String callerPluginId, String targetEngine, String requiredScope) throws PluginException {
    String engine = normalizeEngine(targetEngine);
    if (callerPluginId == null || callerPluginId.isBlank()) {
      throw new PluginException("Delegated bridge call denied: missing caller pluginId.");
    }
    if (requiredScope == null || !requiredScope.startsWith(engine + ":")) {
      throw new PluginException(
          "Delegated bridge call denied: scope \""
              + requiredScope
              + "\" does not match engine \""
              + engine
              + "\".");
    }

    PluginTaxonomyManifest caller =
        taxonomyValidator
            .find(callerPluginId)
            .orElseThrow(
                () ->
                    new PluginException(
                        "Delegated bridge call denied: caller plugin \""
                            + callerPluginId
                            + "\" is not registered."));

    if (!scopeDeclared(caller, requiredScope)) {
      throw new PluginException(
          "Delegated bridge call denied: plugin \""
              + callerPluginId
              + "\" did not declare engine_bridges scope \""
              + requiredScope
              + "\".");
    }

    String bridgeId = "platform.bridge_" + engine;
    assertDirectEngineRpcAllowed(bridgeId, engine);
    PluginTaxonomyManifest bridge = taxonomyValidator.find(bridgeId).orElseThrow();
    if (!scopeDeclared(bridge, requiredScope)) {
      throw new PluginException(
          "Delegated bridge call denied: bridge \""
              + bridgeId
              + "\" does not expose scope \""
              + requiredScope
              + "\".");
    }
    return bridge;
  }

  private static boolean scopeDeclared(PluginTaxonomyManifest manifest, String requiredScope) {
    for (String declared : manifest.engineBridges()) {
      if (declared.equals(requiredScope)) {
        return true;
      }
      if (declared.contains(":*:")) {
        String[] parts = declared.split(":\\*:", 2);
        if (requiredScope.startsWith(parts[0] + ":") && requiredScope.endsWith(":" + parts[1])) {
          return true;
        }
      }
    }
    return false;
  }

  private static String normalizeEngine(String targetEngine) throws PluginException {
    if (targetEngine == null || targetEngine.isBlank()) {
      throw new PluginException("Target sibling engine must not be blank.");
    }
    String engine = targetEngine.trim().toLowerCase(Locale.ROOT);
    if (!SIBLING_ENGINES.contains(engine)) {
      throw new PluginException(
          "Unknown sibling engine \"" + targetEngine + "\" (allowed: " + SIBLING_ENGINES + ").");
    }
    return engine;
  }
}
