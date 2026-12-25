package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCards.NewCard;
import java.util.ArrayList;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Domain I v3.0 ({@code MEV-112}) parser, schema validator, and fail-closed Keyless Custody Guard
 * for {@code aristoteles.mev.alpha_review/v1} promotion bundles routed to
 * {@code modulo://inbox/domain_i_alpha_review}.
 *
 * <p>Hard Custody Invariants (§1 Keyless Research &amp; Compilation Plane):
 * <ul>
 *   <li>Rejects fail-closed ({@code 403 KeylessCustodyViolation}) any promotion bundle containing
 *       private keys, BIP-39 mnemonics, encrypted keystores, funded EOA secrets, or block-builder
 *       relay credentials/endpoints.</li>
 *   <li>Rejects fail-closed ({@code 403 CustodyBlockedAuditScope}) any bundle flagged as matching
 *       an active/historical {@code engagement_airgap} client audit scope.</li>
 * </ul>
 */
@Component
public class DomainIAlphaReviewCards {
  public static final String KIND = "domain_i_alpha_review";
  public static final String SOURCE = "praxis";
  public static final String SCHEMA = "aristoteles.mev.alpha_review/v1";
  public static final String PROMOTION_SINK = "modulo://inbox/domain_i_alpha_review";
  public static final String PLUGIN_ID = "inbox.domain_i_alpha_review";
  public static final String AIRGAP_EXPORT_CHECKPOINT = "domain_i_alpha_airgap_export";
  public static final String AIRGAP_EXPORT_RECEIPT_SCHEMA = "aristoteles.mev.airgap_export_receipt/v1";

  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");
  private static final Pattern RAW_HEX_32BYTE = Pattern.compile("(?i)^0x[0-9a-f]{64}$");
  private static final Pattern PEM_PRIVATE_KEY =
      Pattern.compile("-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----");
  private static final Pattern EXTENDED_PRIV_KEY =
      Pattern.compile("\\b(?:xprv|yprv|zprv|tprv)[1-9A-HJ-NP-Za-km-z]{20,}\\b");
  private static final Pattern RELAY_OR_BUILDER_PATTERN =
      Pattern.compile(
          "(?i)(?:relay\\.flashbots\\.net|boost-relay\\.flashbots\\.net|mev-share\\.flashbots\\.net"
              + "|rpc\\.beaverbuild\\.org|rpc\\.titanbuilder\\.xyz|rsync-builder\\.xyz|builder0x69\\.io"
              + "|\\beth_sendBundle\\b|\\bmev_sendBundle\\b|X-Flashbots-Signature)");
  private static final Pattern AUTH_HEADER_OR_CRED_URL =
      Pattern.compile("(?i)(?:\\bAuthorization\\s*:\\s*(?:Bearer|Basic)\\s+\\S+|https?://[^/\\s:@]+:[^/\\s@]+@)");
  private static final Pattern INLINE_SECRET_ASSIGNMENT =
      Pattern.compile(
          "(?i)\\b(?:private[_-]?key|secret[_-]?key|signing[_-]?key|eoa[_-]?(?:key|secret)"
              + "|relay[_-]?(?:key|secret|token|auth|credential)|builder[_-]?(?:key|secret|token|credential)"
              + "|mnemonic|seed[_-]?phrase)\\s*[:=]\\s*\\S+");
  private static final Pattern LOWERCASE_WORD = Pattern.compile("^[a-z]{3,8}$");
  private static final Set<Integer> MNEMONIC_WORD_COUNTS = Set.of(12, 15, 18, 21, 24);
  private static final Set<String> NON_BIP39_STOPWORDS =
      Set.of(
          "the", "and", "for", "with", "from", "that", "this", "into", "when", "where", "which",
          "under", "over", "after", "before", "without", "because", "should", "would", "could",
          "are", "was", "were", "has", "have", "been");

  private static final Set<String> FORBIDDEN_EXACT_KEYS =
      Set.of(
          "privatekey", "privkey", "signingkey", "signerkey", "secretkey", "walletkey", "keystore",
          "keystorejson", "encryptedkey", "walletsecret", "eoaprivatekey", "eoasecret", "eoakey",
          "fundedeoa", "fundedeoakey", "fundedeoasecret", "searcherkey", "searcherprivatekey",
          "executorprivatekey", "ethprivatekey", "seckey", "xprv", "yprv", "zprv", "tprv", "wif",
          "rawprivatekey", "mnemonic", "mnemonicphrase", "seedphrase", "recoveryphrase", "bip39",
          "bip39mnemonic", "hdseed", "masterseed", "walletseed", "relaycredential", "relaycredentials",
          "relaykey", "relaysecret", "relaytoken", "relayauth", "relayauthheader", "relayauthtoken",
          "relayapikey", "buildercredential", "buildercredentials", "builderkey", "buildersecret",
          "buildertoken", "builderapikey", "builderauth", "flashbotskey", "flashbotssigner",
          "flashbotssignature", "xflashbotssignature", "beaverbuildkey", "titanbuilderkey",
          "rsyncbuilderkey", "mevboostsecret", "mevboostauth", "relayurl", "relayendpoint",
          "builderurl", "builderendpoint", "bundleendpoint", "jwtsecret");

  private static final List<String> FORBIDDEN_KEY_SUBSTRINGS =
      List.of(
          "privatekey", "privkey", "mnemonic", "seedphrase", "recoveryphrase", "relaycredential",
          "relaysecret", "relaytoken", "relaykey", "relayauth", "buildercredential", "buildersecret",
          "builderkey", "buildertoken", "flashbotssign", "fundedeoa", "eoasecret", "keystore");

  /** Fields that legitimately hold 32-byte 0x-prefixed EVM hashes/slots, never private keys. */
  private static final Set<String> SAFE_32BYTE_HEX_KEYS =
      Set.of(
          "slot", "topic", "watchedevents", "eventtopic", "txhash", "blockhash", "bytecodehash",
          "codehash", "root", "merkleroot", "sha256", "digest", "alphaspecsha256", "chorawitnessref",
          "logossafetyreceipt", "airgapregistrysha256", "artifactsha256", "evidencedigest");

  private final InboxService inbox;

  public DomainIAlphaReviewCards(InboxService inbox) {
    this.inbox = inbox;
  }

  /**
   * Validates a Domain I {@code aristoteles.mev.alpha_review/v1} promotion bundle against both
   * the Keyless Custody Guard and schema requirements, then persists/updates the corresponding
   * {@code domain_i_alpha_review} Inbox card.
   */
  @Transactional
  public InboxCard take(long owner, JsonNode bundle) {
    NewCard card = parseAndValidate(bundle);
    return inbox.put(owner, card);
  }

  /**
   * Parses and validates an {@code aristoteles.mev.alpha_review/v1} payload into a normalized
   * {@link NewCard}. Runs {@link #assertKeylessCustody(JsonNode)} first so custody violations
   * always fail closed with HTTP {@code 403}.
   */
  public static NewCard parseAndValidate(JsonNode bundle) {
    if (bundle == null || !bundle.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    assertKeylessCustody(bundle);

    if (!SCHEMA.equals(bundle.path("schema").asText(""))) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }

    String sink = firstText(bundle, "promotionSink", "promotion_sink");
    if (!sink.isEmpty() && !PROMOTION_SINK.equals(sink)) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }

    String specId = firstText(bundle, "specId", "spec_id");
    if (specId.isEmpty() || specId.length() > 180) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    String externalId = firstText(bundle, "id", "externalId", "external_id");
    if (externalId.isEmpty()) {
      externalId = specId;
    }

    // Validate required digests & receipts
    String alphaSpecSha256 = requireDigest(firstText(bundle, "alphaSpecSha256", "alpha_spec_sha256"));
    String choraWitnessRef = requireDigest(firstText(bundle, "choraWitnessRef", "chora_witness_ref"));
    String logosSafetyReceipt = requireDigest(firstText(bundle, "logosSafetyReceipt", "logos_safety_receipt"));

    // Artifact SHA-256 defaults to alphaSpecSha256 when not supplied separately
    String rawArtifactSha =
        firstNonEmpty(
            bundle.path("artifact").path("sha256").asText("").strip(),
            firstText(bundle, "artifactSha256", "artifact_sha256"));
    String artifactSha256 = rawArtifactSha.isEmpty() ? alphaSpecSha256 : requireDigest(rawArtifactSha);

    // Validate sim_scorecard.json metrics
    JsonNode scorecardNode = firstObject(bundle, "simScorecard", "sim_scorecard");
    if (scorecardNode == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    double netEv = requireFiniteNumber(scorecardNode, "netEv", "net_ev");
    double revertRate = requireFiniteNumber(scorecardNode, "revertRate", "revert_rate");
    if (revertRate < 0.0 || revertRate > 1.0) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    double bribeHaircutQuantile =
        requireFiniteNumber(scorecardNode, "bribeHaircutQuantile", "bribe_haircut_quantile");
    if (bribeHaircutQuantile <= 0.0 || bribeHaircutQuantile > 1.0) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }

    JsonNode slipModesNode = firstObject(scorecardNode, "slipModes", "slip_modes");
    if (slipModesNode == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    double exactEv = requireFiniteNumber(slipModesNode, "exact_backrun", "exact", "exactBackrun");
    double plus1TxEv = requireFiniteNumber(slipModesNode, "plus_1_tx", "plus1Tx");
    double plus1BlockEv = requireFiniteNumber(slipModesNode, "plus_1_block", "plus1Block");

    // Validate fork_delta summary
    JsonNode forkDeltaNode = firstObject(bundle, "forkDelta", "fork_delta");
    if (forkDeltaNode == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    String forkBase = firstText(forkDeltaNode, "forkBase", "fork_base");
    if (forkBase.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    double forkDeltaRatio = requireFiniteNumber(forkDeltaNode, "forkDeltaRatio", "fork_delta_ratio");
    if (forkDeltaRatio < 0.0 || forkDeltaRatio > 1.0) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    JsonNode modifiedFnsNode = firstArray(forkDeltaNode, "modifiedFunctions", "modified_functions");
    if (modifiedFnsNode == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    List<String> modifiedFunctions = new ArrayList<>();
    for (JsonNode fn : modifiedFnsNode) {
      if (!fn.isTextual() || fn.asText("").isBlank()) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
      }
      modifiedFunctions.add(fn.asText().strip());
    }

    String archetype = firstText(bundle, "archetype");
    String sourceTargetId = firstText(bundle, "sourceTargetId", "source_target_id");
    String numeraire = firstNonEmpty(firstText(scorecardNode, "numeraire", "numeraireSymbol", "numeraire_symbol"), "WETH");
    String verdict = firstText(scorecardNode, "bribeHaircutVerdict", "bribe_haircut_verdict", "verdict");
    if (verdict.isEmpty()) {
      verdict = (revertRate < 0.02 && plus1TxEv > 0.0 && netEv > 0.0) ? "VIABLE_ALPHA" : "MARGINAL";
    }

    String title = firstText(bundle, "title");
    if (title.isEmpty()) {
      String tag = archetype.isEmpty() ? specId : archetype + " · " + specId;
      title = "Domain I Alpha Promotion: " + tag;
    }

    String summary = firstText(bundle, "summary");
    if (summary.isEmpty()) {
      summary =
          String.format(
              Locale.ROOT,
              "Net EV %.4f %s (exact %.4f, +1tx %.4f, +1blk %.4f) · Revert %.2f%% · P%.0f bribe haircut (%s) · fork-delta %.1f%% vs %s (%d modified fn%s).",
              netEv,
              numeraire,
              exactEv,
              plus1TxEv,
              plus1BlockEv,
              revertRate * 100.0,
              bribeHaircutQuantile * 100.0,
              verdict,
              forkDeltaRatio * 100.0,
              forkBase,
              modifiedFunctions.size(),
              modifiedFunctions.size() == 1 ? "" : "s");
    }

    String artifactPath =
        firstNonEmpty(
            bundle.path("artifact").path("path").asText("").strip(),
            "mev/" + specId + "/mev.alpha_spec-v1.json");

    // Build canonical normalized payload preserving original metadata while guaranteeing uniform keys
    ObjectNode normalized = bundle.deepCopy();
    normalized.put("schema", SCHEMA);
    normalized.put("kind", KIND);
    normalized.put("promotionSink", PROMOTION_SINK);
    normalized.put("specId", specId);
    if (!sourceTargetId.isEmpty()) {
      normalized.put("sourceTargetId", sourceTargetId);
    }
    normalized.put("alphaSpecSha256", alphaSpecSha256);
    normalized.put("choraWitnessRef", "sha256:" + choraWitnessRef);
    normalized.put("logosSafetyReceipt", "sha256:" + logosSafetyReceipt);

    ObjectNode normScorecard = normalized.putObject("simScorecard");
    normScorecard.put("netEv", netEv);
    normScorecard.put("revertRate", revertRate);
    normScorecard.put("bribeHaircutQuantile", bribeHaircutQuantile);
    normScorecard.put("bribeHaircutVerdict", verdict);
    normScorecard.put("numeraire", numeraire);
    if (scorecardNode.hasNonNull("lookbackBlocks") || scorecardNode.hasNonNull("lookback_blocks")) {
      long lookback = scorecardNode.hasNonNull("lookbackBlocks")
          ? scorecardNode.path("lookbackBlocks").asLong()
          : scorecardNode.path("lookback_blocks").asLong();
      if (lookback > 0) normScorecard.put("lookbackBlocks", lookback);
    }
    if (scorecardNode.hasNonNull("opportunitiesSimulated") || scorecardNode.hasNonNull("opportunities_simulated")) {
      long opps = scorecardNode.hasNonNull("opportunitiesSimulated")
          ? scorecardNode.path("opportunitiesSimulated").asLong()
          : scorecardNode.path("opportunities_simulated").asLong();
      if (opps >= 0) normScorecard.put("opportunitiesSimulated", opps);
    }
    ObjectNode normSlip = normScorecard.putObject("slipModes");
    normSlip.put("exact_backrun", exactEv);
    normSlip.put("plus_1_tx", plus1TxEv);
    normSlip.put("plus_1_block", plus1BlockEv);

    ObjectNode normFork = normalized.putObject("forkDelta");
    normFork.put("forkBase", forkBase);
    normFork.put("forkDeltaRatio", forkDeltaRatio);
    ArrayNode fnArray = normFork.putArray("modifiedFunctions");
    modifiedFunctions.forEach(fnArray::add);

    ObjectNode normArtifact = normalized.putObject("artifact");
    normArtifact.put("path", artifactPath);
    normArtifact.put("sha256", "sha256:" + artifactSha256);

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
        InboxCards.fit(artifactPath, 512),
        artifactSha256,
        normalized);
  }

  /**
   * Fail-closed Keyless Custody Guard (§1 Keyless Research &amp; Compilation Plane):
   * walks the entire JSON payload and rejects ({@code 403 KeylessCustodyViolation}) any presence of
   * private keys, BIP-39 mnemonics, keystore JSON, funded EOA secrets, live-key flags, or
   * block-builder relay credentials/endpoints, as well as {@code engagement_airgap} blocks
   * ({@code 403 CustodyBlockedAuditScope}).
   */
  public static void assertKeylessCustody(JsonNode node) {
    if (node == null || node.isNull()) return;
    scanNode(node, "");
  }

  private static void scanNode(JsonNode node, String currentKey) {
    if (node == null || node.isNull()) return;
    if (node.isObject()) {
      // Detect Web3 Secret Storage v3 keystore objects
      JsonNode crypto = node.has("crypto") ? node.get("crypto") : node.get("Crypto");
      if (crypto != null && crypto.isObject() && crypto.has("cipher") && crypto.has("ciphertext")) {
        throw new InboxException(HttpStatus.FORBIDDEN, "KeylessCustodyViolation");
      }

      Iterator<Map.Entry<String, JsonNode>> fields = node.fields();
      while (fields.hasNext()) {
        Map.Entry<String, JsonNode> entry = fields.next();
        String key = entry.getKey();
        String normalizedKey = normalizeKey(key);
        JsonNode value = entry.getValue();

        // Explicit custody policy flags
        if (("allowlivekeys".equals(normalizedKey) || "allowrelaysubmission".equals(normalizedKey))
            && value != null
            && value.isBoolean()
            && value.asBoolean()) {
          throw new InboxException(HttpStatus.FORBIDDEN, "KeylessCustodyViolation");
        }
        if ("engagementairgapcleared".equals(normalizedKey)
            && value != null
            && value.isBoolean()
            && !value.asBoolean()) {
          throw new InboxException(HttpStatus.FORBIDDEN, "CustodyBlockedAuditScope");
        }
        if ("custodystatus".equals(normalizedKey)
            && value != null
            && value.isTextual()
            && "CUSTODY_BLOCKED_AUDIT_SCOPE".equalsIgnoreCase(value.asText("").strip())) {
          throw new InboxException(HttpStatus.FORBIDDEN, "CustodyBlockedAuditScope");
        }

        if (isForbiddenKey(normalizedKey)) {
          throw new InboxException(HttpStatus.FORBIDDEN, "KeylessCustodyViolation");
        }

        scanNode(value, normalizedKey);
      }
      return;
    }

    if (node.isArray()) {
      for (JsonNode element : node) {
        scanNode(element, currentKey);
      }
      return;
    }

    if (node.isTextual()) {
      String text = node.asText("").strip();
      if (text.isEmpty()) return;

      if (PEM_PRIVATE_KEY.matcher(text).find()
          || EXTENDED_PRIV_KEY.matcher(text).find()
          || RELAY_OR_BUILDER_PATTERN.matcher(text).find()
          || AUTH_HEADER_OR_CRED_URL.matcher(text).find()
          || INLINE_SECRET_ASSIGNMENT.matcher(text).find()) {
        throw new InboxException(HttpStatus.FORBIDDEN, "KeylessCustodyViolation");
      }

      if (RAW_HEX_32BYTE.matcher(text).matches() && !SAFE_32BYTE_HEX_KEYS.contains(currentKey)) {
        throw new InboxException(HttpStatus.FORBIDDEN, "KeylessCustodyViolation");
      }

      if (looksLikeMnemonicPhrase(text)) {
        throw new InboxException(HttpStatus.FORBIDDEN, "KeylessCustodyViolation");
      }
    }
  }

  private static boolean isForbiddenKey(String normalizedKey) {
    if (FORBIDDEN_EXACT_KEYS.contains(normalizedKey)) {
      return true;
    }
    for (String sub : FORBIDDEN_KEY_SUBSTRINGS) {
      if (normalizedKey.contains(sub)) {
        return true;
      }
    }
    return false;
  }

  private static boolean looksLikeMnemonicPhrase(String text) {
    String[] tokens = text.split("\\s+");
    if (!MNEMONIC_WORD_COUNTS.contains(tokens.length)) {
      return false;
    }
    for (String token : tokens) {
      if (!LOWERCASE_WORD.matcher(token).matches() || NON_BIP39_STOPWORDS.contains(token)) {
        return false;
      }
    }
    return true;
  }

  private static String normalizeKey(String key) {
    if (key == null) return "";
    return key.toLowerCase(Locale.ROOT).replace("_", "").replace("-", "").trim();
  }

  public static String extractAlphaSpecSha256(JsonNode payload) {
    return stripShaPrefix(firstText(payload, "alphaSpecSha256", "alpha_spec_sha256"));
  }

  public static String extractChoraWitnessRef(JsonNode payload) {
    return firstText(payload, "choraWitnessRef", "chora_witness_ref");
  }

  public static String extractLogosSafetyReceipt(JsonNode payload) {
    return firstText(payload, "logosSafetyReceipt", "logos_safety_receipt");
  }

  static String requireDigest(String raw) {
    String clean = stripShaPrefix(raw);
    if (!HEX64.matcher(clean).matches()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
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

  private static JsonNode firstArray(JsonNode node, String... keys) {
    if (node == null || !node.isObject()) return null;
    for (String key : keys) {
      JsonNode child = node.get(key);
      if (child != null && child.isArray()) return child;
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

  private static double requireFiniteNumber(JsonNode node, String... keys) {
    if (node == null || !node.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
    }
    for (String key : keys) {
      JsonNode child = node.get(key);
      if (child != null && child.isNumber()) {
        double value = child.asDouble();
        if (Double.isFinite(value)) return value;
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
      }
    }
    throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
  }

  private static String firstNonEmpty(String... values) {
    for (String value : values) {
      if (value != null && !value.isBlank()) return value.strip();
    }
    return "";
  }
}
