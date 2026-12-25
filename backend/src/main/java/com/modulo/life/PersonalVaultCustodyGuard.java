package com.modulo.life;

import com.modulo.plugin.manifest.ClosedWorldRegistryValidator;
import java.util.Collection;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0019 ({@code MODULO-201}, {@code MODULO-202}) &amp; ADR-0013 {@code @modulo/core} custody
 * guard enforcing:
 * <ul>
 *   <li><b>{@code SAB-LIFE-02} ({@code 403 CUSTODY_EGRESS_DENIED}):</b> zero cloud LLM egress for
 *       {@code personal_vault} ({@code TLP:RED}) records across {@code /distill-session},
 *       {@code /vault-review}, and all Modulo plugins (local quantized inference or deterministic
 *       solvers only), plus total LLM egress block on {@code engagement_airgap} and
 *       {@code pdk_nda_airgap}.</li>
 *   <li><b>{@code SAB-LIFE-03} ({@code 403 CROSS_TIER_RLS_VIOLATION} /
 *       {@code DIRECT_DB_FS_BYPASS_FORBIDDEN}):</b> strict PostgreSQL RLS owner &amp; cross-tier
 *       enclave isolation between {@code personal_vault}, {@code internal_eng},
 *       {@code engagement_airgap}, and {@code pdk_nda_airgap}, plus zero direct DB/FS imports
 *       outside {@code @modulo/core}.</li>
 * </ul>
 */
@Component
public class PersonalVaultCustodyGuard {

  public static final String TIER_PERSONAL_VAULT = "personal_vault";
  public static final String TIER_ENGAGEMENT_AIRGAP = "engagement_airgap";
  public static final String TIER_PDK_NDA_AIRGAP = "pdk_nda_airgap";
  public static final String TIER_INTERNAL_ENG = "internal_eng";
  public static final String TIER_PUBLIC_PUBLISH = "public_publish";

  public static final String CODE_CUSTODY_EGRESS_DENIED = "CUSTODY_EGRESS_DENIED";
  public static final String CODE_CROSS_TIER_RLS_VIOLATION = "CROSS_TIER_RLS_VIOLATION";
  public static final String CODE_DIRECT_DB_BYPASS =
      ClosedWorldRegistryValidator.CODE_DIRECT_DB_FS_BYPASS;

  public static final Set<String> VALID_TIERS =
      Set.of(
          TIER_PERSONAL_VAULT,
          TIER_ENGAGEMENT_AIRGAP,
          TIER_PDK_NDA_AIRGAP,
          TIER_INTERNAL_ENG,
          TIER_PUBLIC_PUBLISH);

  private static final Set<String> AIRGAPPED_TIERS =
      Set.of(TIER_ENGAGEMENT_AIRGAP, TIER_PDK_NDA_AIRGAP);

  private static final Set<String> LOCAL_MODEL_PROVIDERS =
      Set.of(
          "local",
          "local_weights",
          "local_weights_only",
          "oikos_local",
          "llama.cpp",
          "ollama_local",
          "vllm_local",
          "deterministic_solver",
          "none");

  private final ClosedWorldRegistryValidator closedWorldValidator;

  public PersonalVaultCustodyGuard(ClosedWorldRegistryValidator closedWorldValidator) {
    this.closedWorldValidator = closedWorldValidator;
  }

  public PersonalVaultCustodyGuard() {
    this(new ClosedWorldRegistryValidator());
  }

  public static class PersonalVaultCustodyException extends ResponseStatusException {
    private final String code;
    private final String detail;

    public PersonalVaultCustodyException(HttpStatus status, String code, String detail) {
      super(status, code);
      this.code = code;
      this.detail = detail;
    }

    public String code() {
      return code;
    }

    public String detail() {
      return detail;
    }
  }

  public record EgressPolicyDecision(
      String custodyTier,
      String tlpCeiling,
      String workflow,
      String modelProvider,
      boolean localModel,
      boolean allowed,
      String reason) {}

  /** Normalizes and validates a custody tier name, failing closed on unknown values. */
  public static String normalizeTier(String rawTier) {
    if (rawTier == null || rawTier.isBlank()) {
      throw new PersonalVaultCustodyException(
          HttpStatus.FORBIDDEN, CODE_CUSTODY_EGRESS_DENIED, "Missing custody_tier (fail-closed).");
    }
    String normalized = rawTier.trim().toLowerCase(Locale.ROOT);
    if (!VALID_TIERS.contains(normalized)) {
      throw new PersonalVaultCustodyException(
          HttpStatus.FORBIDDEN,
          CODE_CUSTODY_EGRESS_DENIED,
          "Unknown custody_tier \"" + rawTier + "\" (fail-closed).");
    }
    return normalized;
  }

  public static String tlpCeilingForTier(String rawTier) {
    String tier = normalizeTier(rawTier);
    return switch (tier) {
      case TIER_PERSONAL_VAULT, TIER_ENGAGEMENT_AIRGAP, TIER_PDK_NDA_AIRGAP -> "TLP:RED";
      case TIER_INTERNAL_ENG -> "TLP:AMBER";
      case TIER_PUBLIC_PUBLISH -> "TLP:CLEAR";
      default -> "TLP:RED";
    };
  }

  /**
   * {@code SAB-LIFE-02}: enforces zero cloud LLM egress for {@code personal_vault} ({@code TLP:RED})
   * and total LLM egress block for air-gapped enclaves ({@code engagement_airgap},
   * {@code pdk_nda_airgap}). Throws HTTP {@code 403 CUSTODY_EGRESS_DENIED} before prompt
   * serialization whenever a cloud/external LLM is targeted.
   */
  public EgressPolicyDecision assertLlmEgressAllowed(
      String custodyTier, String workflow, String modelProvider, boolean isLocalModel) {
    String tier = normalizeTier(custodyTier);
    String safeWorkflow = workflow == null ? "unknown" : workflow.trim();
    String provider = modelProvider == null ? "" : modelProvider.trim().toLowerCase(Locale.ROOT);
    boolean providerIsLocal = isLocalModel && !provider.isEmpty() && LOCAL_MODEL_PROVIDERS.contains(provider);

    if (AIRGAPPED_TIERS.contains(tier)) {
      // ADR-0019 §5 Host Manifest: engagement_airgap & pdk_nda_airgap have llm_egress = "blocked"
      if (!"deterministic_solver".equals(provider) && !"none".equals(provider)) {
        throw new PersonalVaultCustodyException(
            HttpStatus.FORBIDDEN,
            CODE_CUSTODY_EGRESS_DENIED,
            "Air-gapped tier \""
                + tier
                + "\" blocks all LLM egress on workflow \""
                + safeWorkflow
                + "\" (provider="
                + provider
                + ").");
      }
      return new EgressPolicyDecision(
          tier, tlpCeilingForTier(tier), safeWorkflow, provider, true, true, "deterministic_only");
    }

    if (TIER_PERSONAL_VAULT.equals(tier)) {
      if (!providerIsLocal) {
        throw new PersonalVaultCustodyException(
            HttpStatus.FORBIDDEN,
            CODE_CUSTODY_EGRESS_DENIED,
            "personal_vault (TLP:RED) forbids cloud LLM egress on workflow \""
                + safeWorkflow
                + "\" (requested provider=\""
                + modelProvider
                + "\", local="
                + isLocalModel
                + "). Use local Oikos weights or deterministic solvers only.");
      }
      return new EgressPolicyDecision(
          tier, "TLP:RED", safeWorkflow, provider, true, true, "local_weights_only");
    }

    return new EgressPolicyDecision(
        tier,
        tlpCeilingForTier(tier),
        safeWorkflow,
        provider.isEmpty() ? "local" : provider,
        providerIsLocal,
        true,
        "permitted_for_" + tier);
  }

  /**
   * {@code SAB-LIFE-03} runtime RLS isolation guard: enforces both owner isolation and strict
   * cross-tier enclave isolation so a {@code personal_vault} or {@code internal_eng} session can
   * never read {@code engagement_airgap} or {@code pdk_nda_airgap} records, and vice versa.
   */
  public void assertCrossTierReadAllowed(
      String sessionTier, String recordTier, long sessionOwnerId, long recordOwnerId) {
    if (sessionOwnerId <= 0 || sessionOwnerId != recordOwnerId) {
      throw new PersonalVaultCustodyException(
          HttpStatus.FORBIDDEN,
          CODE_CROSS_TIER_RLS_VIOLATION,
          "PostgreSQL RLS owner isolation denied cross-owner read.");
    }
    String sTier = normalizeTier(sessionTier);
    String rTier = normalizeTier(recordTier);

    if (sTier.equals(rTier)) {
      return;
    }
    // Public records are readable from non-airgapped sessions
    if (TIER_PUBLIC_PUBLISH.equals(rTier) && !AIRGAPPED_TIERS.contains(sTier)) {
      return;
    }
    // Any other cross-tier read (especially touching engagement_airgap, pdk_nda_airgap, or personal_vault)
    // is rejected fail-closed.
    throw new PersonalVaultCustodyException(
        HttpStatus.FORBIDDEN,
        CODE_CROSS_TIER_RLS_VIOLATION,
        "Cross-tier RLS isolation denied: session tier \""
            + sTier
            + "\" cannot read record in tier \""
            + rTier
            + "\".");
  }

  /**
   * {@code SAB-LIFE-03} build/admission guard: rejects plugins declaring direct DB/FS imports
   * outside {@code @modulo/core}.
   */
  public void assertNoDirectDbBypass(String pluginId, Collection<String> declaredImports) {
    List<ClosedWorldRegistryValidator.Violation> violations =
        closedWorldValidator.checkDirectDbFsBypass(pluginId, declaredImports);
    if (!violations.isEmpty()) {
      throw new PersonalVaultCustodyException(
          HttpStatus.FORBIDDEN,
          CODE_DIRECT_DB_BYPASS,
          violations.getFirst().message());
    }
  }
}
