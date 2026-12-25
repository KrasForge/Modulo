package com.modulo.plugin.manifest;

import java.util.List;
import java.util.Locale;
import java.util.Optional;
import java.util.Set;

/**
 * ADR-0013 (MODULO-222) custody ceiling ({@code max_exposure}) and monotonic TLP enforcement.
 *
 * <p>TLP lattice: {@code CLEAR < GREEN < AMBER < AMBER+STRICT < RED}. Any downgrade is rejected
 * fail-closed. Notes and {@code plugin_state} records owned by {@code personal_private} or
 * {@code tlp_restricted} plugins are structurally barred from {@code Public garden} exports.
 */
public final class PluginCustodyPolicy {

  public static final List<String> TLP_LATTICE =
      List.of("clear", "green", "amber", "amber+strict", "red");

  public static final Set<String> RESTRICTED_EXPOSURES =
      Set.of("personal_private", "tlp_restricted");

  public static final Set<String> BLOCKED_CUSTODY_CLASSES =
      Set.of("engagement_airgap", "owner_private");

  private PluginCustodyPolicy() {}

  /** Normalizes a TLP marking (accepting {@code TLP:*} prefixes and legacy {@code WHITE}). */
  public static String normalizeTlp(String raw) {
    if (raw == null || raw.isBlank()) {
      throw new IllegalArgumentException("TLP level must not be blank.");
    }
    String normalized = raw.trim().toLowerCase(Locale.ROOT);
    if (normalized.startsWith("tlp:")) {
      normalized = normalized.substring(4).trim();
    }
    if ("white".equals(normalized)) {
      normalized = "clear";
    }
    if (!TLP_LATTICE.contains(normalized)) {
      throw new IllegalArgumentException("Unknown TLP level: \"" + raw + "\".");
    }
    return normalized;
  }

  /** Monotonic rank in {@code CLEAR(0) < GREEN(1) < AMBER(2) < AMBER+STRICT(3) < RED(4)}. */
  public static int tlpRank(String raw) {
    return TLP_LATTICE.indexOf(normalizeTlp(raw));
  }

  /**
   * Enforces monotonic TLP progression: rejects any transition where {@code targetTlp} is lower
   * than {@code currentTlp}.
   */
  public static String assertMonotonicTlp(String currentTlp, String targetTlp) {
    String target = normalizeTlp(targetTlp);
    if (currentTlp == null || currentTlp.isBlank()) {
      return target;
    }
    String current = normalizeTlp(currentTlp);
    if (tlpRank(target) < tlpRank(current)) {
      throw new IllegalArgumentException(
          "Monotonic TLP violation: cannot downgrade from TLP:"
              + current.toUpperCase(Locale.ROOT)
              + " to TLP:"
              + target.toUpperCase(Locale.ROOT)
              + ".");
    }
    return target;
  }

  /**
   * Fail-closed Public Garden eligibility check for a note or {@code plugin_state} entry.
   *
   * <p>Returns {@code true} only if:
   * <ul>
   *   <li>Declared {@code max_exposure} (if present) is strictly {@code public_eligible}.</li>
   *   <li>Owning {@code pluginId} (if present) resolves to a registered manifest with
   *       {@code max_exposure = "public_eligible"} (unregistered plugin IDs fail closed).</li>
   *   <li>Declared {@code tlpLevel} (if present) normalizes strictly to {@code clear}.</li>
   * </ul>
   */
  public static boolean isPublicGardenEligible(
      String pluginId,
      String declaredMaxExposure,
      String tlpLevel,
      PluginTaxonomyValidator registry) {
    if (declaredMaxExposure != null && !declaredMaxExposure.isBlank()) {
      String exposure = declaredMaxExposure.trim().toLowerCase(Locale.ROOT);
      if (!"public_eligible".equals(exposure)) {
        return false;
      }
    }

    if (pluginId != null && !pluginId.isBlank()) {
      if (registry == null) {
        return false;
      }
      Optional<PluginTaxonomyManifest> manifest = registry.find(pluginId.trim());
      if (manifest.isEmpty()) {
        return false;
      }
      if (!"public_eligible".equals(manifest.get().maxExposure())) {
        return false;
      }
    }

    if (tlpLevel != null && !tlpLevel.isBlank()) {
      try {
        if (!"clear".equals(normalizeTlp(tlpLevel))) {
          return false;
        }
      } catch (IllegalArgumentException invalidTlp) {
        return false;
      }
    }

    return true;
  }

  /**
   * Fail-closed outbound CTI/disclosure export check. Unconditionally blocks {@code TLP:RED},
   * {@code engagement_airgap}, {@code owner_private}, and {@code personal_private} records, and
   * rejects any record exceeding {@code exportCeilingTlp}.
   */
  public static boolean isOutboundCtiExportAllowed(
      String maxExposure, String custodyClass, String recordTlp, String exportCeilingTlp) {
    if (maxExposure != null && "personal_private".equalsIgnoreCase(maxExposure.trim())) {
      return false;
    }
    if (custodyClass != null
        && BLOCKED_CUSTODY_CLASSES.contains(custodyClass.trim().toLowerCase(Locale.ROOT))) {
      return false;
    }
    String normalizedRecord = normalizeTlp(recordTlp);
    if ("red".equals(normalizedRecord)) {
      return false;
    }
    String normalizedCeiling = normalizeTlp(exportCeilingTlp);
    return tlpRank(normalizedRecord) <= tlpRank(normalizedCeiling);
  }
}
