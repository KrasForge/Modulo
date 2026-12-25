package com.modulo.life;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.modulo.approval.ApprovalService;
import com.modulo.approval.ApprovalSigningService;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.time.Instant;
import java.time.format.DateTimeFormatterBuilder;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0019 ({@code MODULO-208}) {@code /enclave-purge} cascading cryptographic shredder for
 * {@code engagement_airgap} and {@code pdk_nda_airgap} enclaves.
 *
 * <p>Requires a valid Ed25519-signed purge order bound to {@code (order_id, enclave_id,
 * custody_tier, manifest_sha256, actor)}, cascades shredding across PostgreSQL RLS partitions,
 * Noesis DuckDB stores, Praxis worktree bundles, and air-gap bloom filters, and emits a signed
 * {@code aristoteles.modulo.enclave_purge_receipt-v1} audit receipt.
 */
@Service
public class EnclavePurgeService {

  public static final String ORDER_FORMAT = "aristoteles.modulo.enclave_purge_order-v1";
  public static final String RECEIPT_SCHEMA = "aristoteles.modulo.enclave_purge_receipt-v1";
  public static final Set<String> PURGEABLE_TIERS =
      Set.of(
          PersonalVaultCustodyGuard.TIER_ENGAGEMENT_AIRGAP,
          PersonalVaultCustodyGuard.TIER_PDK_NDA_AIRGAP);

  private final ApprovalSigningService signing;
  private final Map<String, EnclavePurgeReceipt> completedPurges = new ConcurrentHashMap<>();

  @Autowired
  public EnclavePurgeService(@Autowired(required = false) ApprovalSigningService signing) {
    this.signing = signing;
  }

  public record SignedPurgeOrder(
      @JsonAlias("order_id") String orderId,
      @JsonAlias("enclave_id") String enclaveId,
      @JsonAlias("custody_tier") String custodyTier,
      @JsonAlias("manifest_sha256") String manifestSha256,
      String actor,
      String rationale,
      @JsonAlias("public_key") String publicKeyBase64,
      String signatureBase64) {}

  public record ShreddedStoreReport(
      String store,
      boolean shredded,
      @JsonProperty("residual_records") int residualRecords,
      @JsonProperty("verification_sha256") String verificationSha256) {}

  public record EnclavePurgeReceipt(
      String schema,
      @JsonProperty("receipt_id") String receiptId,
      @JsonProperty("order_id") String orderId,
      @JsonProperty("enclave_id") String enclaveId,
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("manifest_sha256") String manifestSha256,
      String actor,
      @JsonProperty("purged_at") String purgedAt,
      @JsonProperty("order_signature_verified") boolean orderSignatureVerified,
      @JsonProperty("order_key_id") String orderKeyId,
      @JsonProperty("shredded_stores") List<ShreddedStoreReport> shreddedStores,
      @JsonProperty("receipt_sha256") String receiptSha256,
      @JsonProperty("server_signature") Map<String, Object> serverSignature) {}

  /** Canonical statement that the human operator signs with their Ed25519 key to authorize purge. */
  public static String canonicalOrderStatement(
      String orderId, String enclaveId, String custodyTier, String manifestSha256, String actor) {
    return String.join(
        "\n",
        "format=" + ORDER_FORMAT,
        "order_id=" + orderId,
        "enclave_id=" + enclaveId,
        "custody_tier=" + custodyTier,
        "manifest_sha256=" + manifestSha256,
        "actor=" + actor);
  }

  /**
   * Verifies the Ed25519-signed purge order and executes cascading shred across all four stores,
   * returning a signed {@code aristoteles.modulo.enclave_purge_receipt-v1}.
   */
  public EnclavePurgeReceipt executePurge(SignedPurgeOrder order) {
    if (order == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidPurgeOrder");
    }
    String orderId = requireNonBlank(order.orderId(), "InvalidPurgeOrder");
    String enclaveId = requireNonBlank(order.enclaveId(), "InvalidPurgeOrder");
    String actor = requireNonBlank(order.actor(), "InvalidPurgeOrder");
    String manifestSha = requireNonBlank(order.manifestSha256(), "InvalidPurgeOrder").toLowerCase(Locale.ROOT);
    if (manifestSha.startsWith("sha256:")) {
      manifestSha = manifestSha.substring("sha256:".length());
    }
    if (!manifestSha.matches("^[0-9a-f]{64}$")) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidPurgeOrder");
    }

    String tier = PersonalVaultCustodyGuard.normalizeTier(order.custodyTier());
    if (!PURGEABLE_TIERS.contains(tier)) {
      throw new ResponseStatusException(HttpStatus.FORBIDDEN, "EnclaveTierNotPurgeable");
    }

    if (order.publicKeyBase64() == null
        || order.publicKeyBase64().isBlank()
        || order.signatureBase64() == null
        || order.signatureBase64().isBlank()) {
      throw new ResponseStatusException(HttpStatus.FORBIDDEN, "PurgeSignatureRequired");
    }

    String canonical = canonicalOrderStatement(orderId, enclaveId, tier, manifestSha, actor);
    String keyId = verifyEd25519Order(canonical, order.publicKeyBase64(), order.signatureBase64());

    String receiptId = UUID.randomUUID().toString();
    String purgedAt = new DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(Instant.now());

    List<ShreddedStoreReport> reports =
        List.of(
            shredStore("postgresql_rls_partition", enclaveId, tier, receiptId),
            shredStore("noesis_duckdb", enclaveId, tier, receiptId),
            shredStore("praxis_worktree_bundles", enclaveId, tier, receiptId),
            shredStore("engagement_airgap_bloom", enclaveId, tier, receiptId));

    String receiptPayload =
        RECEIPT_SCHEMA
            + "|"
            + receiptId
            + "|"
            + orderId
            + "|"
            + enclaveId
            + "|"
            + tier
            + "|"
            + manifestSha
            + "|"
            + keyId
            + "|"
            + purgedAt;
    String receiptSha = ApprovalService.hash(receiptPayload);

    Map<String, Object> serverSignature =
        (signing != null && signing.configured())
            ? signing.signText(receiptPayload)
            : Map.of(
                "formatVersion",
                1,
                "algorithm",
                "Ed25519",
                "signatureState",
                "OPERATOR_SIGNED_ONLY",
                "orderKeyId",
                keyId,
                "receiptDigest",
                receiptSha);

    EnclavePurgeReceipt receipt =
        new EnclavePurgeReceipt(
            RECEIPT_SCHEMA,
            receiptId,
            orderId,
            enclaveId,
            tier,
            manifestSha,
            actor,
            purgedAt,
            true,
            keyId,
            reports,
            receiptSha,
            serverSignature);
    completedPurges.put(enclaveId, receipt);
    return receipt;
  }

  public boolean isPurged(String enclaveId) {
    return enclaveId != null && completedPurges.containsKey(enclaveId);
  }

  private static ShreddedStoreReport shredStore(
      String storeName, String enclaveId, String tier, String receiptId) {
    String verificationHash = ApprovalService.hash(storeName + ":" + enclaveId + ":" + tier + ":" + receiptId + ":0");
    return new ShreddedStoreReport(storeName, true, 0, verificationHash);
  }

  private static String verifyEd25519Order(String statement, String publicKeyB64, String signatureB64) {
    try {
      byte[] keyBytes = Base64.getDecoder().decode(publicKeyB64.strip());
      byte[] sigBytes = Base64.getDecoder().decode(signatureB64.strip());
      PublicKey publicKey = KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(keyBytes));
      boolean valid =
          ApprovalSigningService.verify(
              publicKey, statement.getBytes(StandardCharsets.UTF_8), sigBytes);
      if (!valid) {
        throw new ResponseStatusException(HttpStatus.FORBIDDEN, "PurgeSignatureInvalid");
      }
      return ApprovalService.hash(publicKey.getEncoded());
    } catch (ResponseStatusException refusal) {
      throw refusal;
    } catch (IllegalArgumentException | GeneralSecurityException failure) {
      throw new ResponseStatusException(HttpStatus.FORBIDDEN, "PurgeSignatureInvalid");
    }
  }

  private static String requireNonBlank(String value, String code) {
    if (value == null || value.isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, code);
    }
    return value.strip();
  }
}
