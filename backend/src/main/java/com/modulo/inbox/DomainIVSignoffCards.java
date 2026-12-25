package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import java.util.Locale;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Domain IV ({@code ADR-0018}, {@code MORPHE-117}) parser, validator, and {@code SAB-HW-06}
 * NDA PDK custody guard for {@code aristoteles.morphe.signoff_receipt-v1} hardware sign-off and
 * tapeout cards routed to {@code modulo://inbox/domain_iv_signoff}.
 *
 * <p>Hard Custody Invariant ({@code SAB-HW-06}):
 * <ul>
 *   <li>When {@code custody_mode == "pdk_nda_airgap"} (or {@code pdk_nda_airgap == true}), the
 *       card is locked strictly to {@code TLP:RED} local-only custody.</li>
 *   <li>Any attempt to export a {@code pdk_nda_airgap} card at {@code TLP:AMBER},
 *       {@code TLP:GREEN}, or {@code TLP:CLEAR}—or with outbound RPC/cloud egress enabled—fails
 *       closed with HTTP {@code 403 NdaPdkCustodyViolation}.</li>
 * </ul>
 */
@Component
public class DomainIVSignoffCards {

  public static final String KIND = "domain_iv_signoff";
  public static final String SOURCE = "morphe";
  public static final String SCHEMA = "aristoteles.morphe.signoff_receipt-v1";
  public static final String PROMOTION_SINK = "modulo://inbox/domain_iv_signoff";
  public static final String PLUGIN_ID = "inbox.domain_iv_signoff";
  public static final String CHECKPOINT = "domain_iv_hardware_signoff";

  public static final String CUSTODY_OPEN_PDK = "open_pdk_local";
  public static final String CUSTODY_PDK_NDA_AIRGAP = "pdk_nda_airgap";
  private static final Set<String> VALID_CUSTODY_MODES =
      Set.of(CUSTODY_OPEN_PDK, CUSTODY_PDK_NDA_AIRGAP);

  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");
  private static final Pattern GIT_SHA = Pattern.compile("^[0-9a-f]{7,64}$");

  private final InboxService inbox;

  public DomainIVSignoffCards(InboxService inbox) {
    this.inbox = inbox;
  }

  @Transactional
  public InboxCard take(long owner, JsonNode receipt) {
    NewCard card = parseAndValidate(receipt);
    return inbox.put(owner, card);
  }

  /**
   * Parses and validates an {@code aristoteles.morphe.signoff_receipt-v1} payload, enforcing
   * {@code SAB-HW-06} NDA PDK custody invariants fail-closed.
   */
  public static NewCard parseAndValidate(JsonNode receipt) {
    if (receipt == null || !receipt.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    assertNdaPdkCustody(receipt);

    if (!SCHEMA.equals(receipt.path("schema").asText(""))) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }

    String capsuleId = firstText(receipt, "capsuleId", "capsule_id");
    if (capsuleId.isEmpty() || capsuleId.length() > 180) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    int tier = receipt.hasNonNull("tier") ? receipt.path("tier").asInt(-1) : -1;
    if (tier < 1 || tier > 3) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    String pdk = firstText(receipt, "pdk");
    if (pdk.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    String custodyMode = resolveCustodyMode(receipt);
    if (!VALID_CUSTODY_MODES.contains(custodyMode)) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }

    // Artifacts
    JsonNode artifacts = firstObject(receipt, "artifacts");
    if (artifacts == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    String rtlCommitSha = firstText(artifacts, "rtlCommitSha", "rtl_commit_sha").toLowerCase(Locale.ROOT);
    if (!GIT_SHA.matcher(rtlCommitSha).matches()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    String systemRdlSha256 = requireDigest(firstText(artifacts, "systemrdlSha256", "systemrdl_sha256", "systemRdlSha256"));
    String gdsiiSha256 = requireDigest(firstText(artifacts, "gdsiiSha256", "gdsii_sha256"));

    // Verification gates
    JsonNode gates = firstObject(receipt, "verificationGates", "verification_gates");
    if (gates == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    String formalSvaStatus = firstText(gates, "formalSvaStatus", "formal_sva_status");
    if (formalSvaStatus.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    int coverVacuityFailures = requireNonNegInt(gates, "coverVacuityFailures", "cover_vacuity_failures");
    int cdcViolations = requireNonNegInt(gates, "cdcSouffleViolations", "cdc_souffle_violations");
    double mutationKillRate = requireFinite(gates, "hdlMutationKillRate", "hdl_mutation_kill_rate");
    if (mutationKillRate < 0.0 || mutationKillRate > 1.0) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    double staSetupSlackNs = requireFinite(gates, "staWorstSetupSlackNs", "sta_worst_setup_slack_ns");
    double staHoldSlackNs = requireFinite(gates, "staWorstHoldSlackNs", "sta_worst_hold_slack_ns");
    int drcViolations = requireNonNegInt(gates, "drcViolations", "drc_violations");
    int lvsMismatches = requireNonNegInt(gates, "lvsMismatches", "lvs_mismatches");
    double choraWorstDroopMv = requireFinite(gates, "choraWorstDroopMv", "chora_worst_droop_mv");
    double choraPeakJunctionC = requireFinite(gates, "choraPeakJunctionC", "chora_peak_junction_c");

    boolean ndaLocked = CUSTODY_PDK_NDA_AIRGAP.equals(custodyMode);
    String effectiveTlp = ndaLocked ? "TLP:RED" : "TLP:AMBER";

    String externalId = firstText(receipt, "id", "externalId", "external_id");
    if (externalId.isEmpty()) {
      externalId = capsuleId;
    }

    String title = firstText(receipt, "title");
    if (title.isEmpty()) {
      title =
          String.format(
              Locale.ROOT,
              "Domain IV Tier %d Hardware Sign-Off: %s (%s)",
              tier,
              capsuleId,
              pdk);
    }

    String summary = firstText(receipt, "summary");
    if (summary.isEmpty()) {
      summary =
          String.format(
              Locale.ROOT,
              "SVA %s · STA setup %.2fns / hold %.2fns · DRC %d / LVS %d · Chora droop %.1fmV, Tj %.1f°C · %s (%s).",
              formalSvaStatus,
              staSetupSlackNs,
              staHoldSlackNs,
              drcViolations,
              lvsMismatches,
              choraWorstDroopMv,
              choraPeakJunctionC,
              custodyMode,
              effectiveTlp);
    }

    String artifactRef =
        firstNonEmpty(
            firstText(receipt, "moduloInboxApprovalRef", "modulo_inbox_approval_ref"),
            "morphe://" + capsuleId + "/signoff_receipt-v1.json");

    ObjectNode normalized = receipt.deepCopy();
    normalized.put("schema", SCHEMA);
    normalized.put("kind", KIND);
    normalized.put("promotionSink", PROMOTION_SINK);
    normalized.put("capsuleId", capsuleId);
    normalized.put("tier", tier);
    normalized.put("pdk", pdk);
    normalized.put("custodyMode", custodyMode);
    normalized.put("custody_mode", custodyMode);
    normalized.put("tlpCeiling", effectiveTlp);
    normalized.put("localOnlyCustody", ndaLocked);
    normalized.put("allowOutboundExport", !ndaLocked);
    normalized.put("allowCloudLlm", false);

    ObjectNode normArtifacts = normalized.putObject("artifacts");
    normArtifacts.put("rtlCommitSha", rtlCommitSha);
    normArtifacts.put("systemrdlSha256", "sha256:" + systemRdlSha256);
    normArtifacts.put("gdsiiSha256", "sha256:" + gdsiiSha256);

    ObjectNode normGates = normalized.putObject("verificationGates");
    normGates.put("formalSvaStatus", formalSvaStatus);
    normGates.put("coverVacuityFailures", coverVacuityFailures);
    normGates.put("cdcSouffleViolations", cdcViolations);
    normGates.put("hdlMutationKillRate", mutationKillRate);
    normGates.put("staWorstSetupSlackNs", staSetupSlackNs);
    normGates.put("staWorstHoldSlackNs", staHoldSlackNs);
    normGates.put("drcViolations", drcViolations);
    normGates.put("lvsMismatches", lvsMismatches);
    normGates.put("choraWorstDroopMv", choraWorstDroopMv);
    normGates.put("choraPeakJunctionC", choraPeakJunctionC);

    if (gates.hasNonNull("maxAllowableDroopMv") || gates.hasNonNull("max_allowable_droop_mv")) {
      normGates.put(
          "maxAllowableDroopMv",
          requireFinite(gates, "maxAllowableDroopMv", "max_allowable_droop_mv"));
    }
    if (gates.hasNonNull("maxJunctionTempC") || gates.hasNonNull("max_junction_temp_c")) {
      normGates.put(
          "maxJunctionTempC",
          requireFinite(gates, "maxJunctionTempC", "max_junction_temp_c"));
    }

    ObjectNode normArtifact = normalized.putObject("artifact");
    normArtifact.put("path", artifactRef);
    normArtifact.put("sha256", "sha256:" + gdsiiSha256);

    if (!normalized.hasNonNull("actions") || !normalized.path("actions").isArray()) {
      ArrayNode actions = normalized.putArray("actions");
      actions.add("APPROVED");
      actions.add("REJECTED");
    }

    return new NewCard(
        SOURCE,
        InboxCards.fit(externalId, 256),
        KIND,
        InboxCards.fit(title, 300),
        InboxCards.fit(summary, 4000),
        InboxCards.fit(artifactRef, 512),
        gdsiiSha256,
        normalized);
  }

  /**
   * {@code SAB-HW-06} fail-closed NDA PDK custody guard:
   * when {@code custody_mode == "pdk_nda_airgap"} (or {@code pdk_nda_airgap == true}), rejects any
   * attempt to downgrade TLP below {@code TLP:RED}, enable outbound export, enable external RPC, or
   * enable cloud LLM egress with HTTP {@code 403 NdaPdkCustodyViolation}.
   */
  public static void assertNdaPdkCustody(JsonNode payload) {
    if (payload == null || !payload.isObject()) return;
    if (!isNdaPdkAirgap(payload)) return;

    if (payload.path("allowOutboundExport").asBoolean(false)
        || payload.path("allow_outbound_export").asBoolean(false)
        || payload.path("allowExternalRpc").asBoolean(false)
        || payload.path("allow_external_rpc").asBoolean(false)
        || payload.path("allowCloudLlm").asBoolean(false)
        || payload.path("allow_cloud_llm").asBoolean(false)) {
      throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
    }

    String declaredTlp =
        firstText(payload, "tlp", "tlpCeiling", "tlp_ceiling", "exportTlp", "export_tlp");
    if (!declaredTlp.isEmpty()) {
      try {
        if (!"red".equals(PluginCustodyPolicy.normalizeTlp(declaredTlp))) {
          throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
        }
      } catch (IllegalArgumentException invalid) {
        throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
      }
    }
  }

  /**
   * {@code SAB-HW-06} outbound export guard: blocks any export of a {@code pdk_nda_airgap} card to
   * {@code TLP:AMBER}, {@code TLP:GREEN}, {@code TLP:CLEAR}, or any outbound channel with HTTP
   * {@code 403 NdaPdkCustodyViolation}.
   */
  public static void assertExportAllowed(JsonNode cardPayload, String targetTlp, boolean externalChannel) {
    if (cardPayload == null || !cardPayload.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    assertNdaPdkCustody(cardPayload);
    if (isNdaPdkAirgap(cardPayload)) {
      // pdk_nda_airgap is strictly TLP:RED local-only custody: any TLP:AMBER/GREEN/CLEAR export or
      // external channel export is unconditionally denied.
      if (externalChannel) {
        throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
      }
      if (targetTlp == null || targetTlp.isBlank()) {
        throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
      }
      String normalized;
      try {
        normalized = PluginCustodyPolicy.normalizeTlp(targetTlp);
      } catch (IllegalArgumentException invalid) {
        throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
      }
      if (!"red".equals(normalized)) {
        throw new InboxException(HttpStatus.FORBIDDEN, "NdaPdkCustodyViolation");
      }
    }
  }

  public static boolean isNdaPdkAirgap(JsonNode payload) {
    if (payload == null || !payload.isObject()) return false;
    if (payload.path("pdk_nda_airgap").asBoolean(false)
        || payload.path("pdkNdaAirgap").asBoolean(false)) {
      return true;
    }
    String mode = firstText(payload, "custodyMode", "custody_mode");
    return CUSTODY_PDK_NDA_AIRGAP.equalsIgnoreCase(mode);
  }

  public static String resolveCustodyMode(JsonNode payload) {
    if (payload.path("pdk_nda_airgap").asBoolean(false)
        || payload.path("pdkNdaAirgap").asBoolean(false)) {
      return CUSTODY_PDK_NDA_AIRGAP;
    }
    String mode = firstText(payload, "custodyMode", "custody_mode");
    return mode.isEmpty() ? CUSTODY_OPEN_PDK : mode.toLowerCase(Locale.ROOT);
  }

  static String requireDigest(String raw) {
    String clean = stripShaPrefix(raw);
    if (!HEX64.matcher(clean).matches()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    return clean;
  }

  static String stripShaPrefix(String raw) {
    if (raw == null) return "";
    String trimmed = raw.strip().toLowerCase(Locale.ROOT);
    return trimmed.startsWith("sha256:") ? trimmed.substring("sha256:".length()) : trimmed;
  }

  private static JsonNode firstObject(JsonNode node, String... keys) {
    if (node == null || !node.isObject()) return null;
    for (String key : keys) {
      JsonNode child = node.get(key);
      if (child != null && child.isObject()) return child;
    }
    return null;
  }

  private static String firstText(JsonNode node, String... keys) {
    if (node == null || !node.isObject()) return "";
    for (String key : keys) {
      JsonNode child = node.get(key);
      if (child != null && child.isTextual() && !child.asText("").isBlank()) {
        return child.asText().strip();
      }
    }
    return "";
  }

  private static int requireNonNegInt(JsonNode node, String... keys) {
    for (String key : keys) {
      JsonNode child = node.get(key);
      if (child != null && child.isIntegralNumber()) {
        int val = child.asInt();
        if (val >= 0) return val;
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
      }
    }
    throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
  }

  private static double requireFinite(JsonNode node, String... keys) {
    for (String key : keys) {
      JsonNode child = node.get(key);
      if (child != null && child.isNumber()) {
        double val = child.asDouble();
        if (Double.isFinite(val)) return val;
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
      }
    }
    throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
  }

  private static String firstNonEmpty(String... values) {
    for (String value : values) {
      if (value != null && !value.isBlank()) return value.strip();
    }
    return "";
  }
}
