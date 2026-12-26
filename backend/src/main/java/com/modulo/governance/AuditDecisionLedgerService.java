package com.modulo.governance;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.modulo.plugin.manifest.ClosedWorldRegistryValidator;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.PrivateKey;
import java.security.PublicKey;
import java.security.Signature;
import java.security.spec.X509EncodedKeySpec;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Base64;
import java.util.Collections;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.TreeMap;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0019 / ADR-0020 ({@code MODULO-201}) cryptographic decision signer ({@code #044}
 * {@code inbox.ed25519_signer_gate}) and append-only Merkle-chained audit decision ledger
 * ({@code #054} {@code inbox.audit_decision_ledger}).
 *
 * <p>Guarantees:
 * <ul>
 *   <li>Deterministic canonical JSON serialization signed with {@code Ed25519} and bound to
 *       {@code keyId = sha256(publicKey)}.</li>
 *   <li>Fail-closed {@code 409 ArtifactDrift} guard whenever workspace artifact digests diverge
 *       from the reviewed artifact SHA-256 at sign-off or continuation time.</li>
 *   <li>Append-only hash chain + binary SHA-256 Merkle root with full tamper detection across
 *       every historical entry.</li>
 *   <li>NATS {@code v2.15.4} per-pack subject event descriptor
 *       ({@code aristoteles.inbox.decision.<pack>}).</li>
 * </ul>
 */
@Service
public class AuditDecisionLedgerService {

  public static final String PLUGIN_SIGNER_ID = "inbox.ed25519_signer_gate";
  public static final int PLUGIN_SIGNER_NUMBER = 44;
  public static final String PLUGIN_LEDGER_ID = "inbox.audit_decision_ledger";
  public static final int PLUGIN_LEDGER_NUMBER = 54;

  public static final String RECEIPT_SCHEMA = "modulo.governance.decision_receipt-v1";
  public static final String NATS_VERSION = "2.15.4";
  public static final String NATS_SUBJECT_PREFIX = "aristoteles.inbox.decision.";
  public static final String GENESIS_HASH = "sha256:" + "0".repeat(64);

  public static final String CODE_ARTIFACT_DRIFT = "ArtifactDrift";
  public static final String CODE_SIGNATURE_INVALID = "SignatureTampered";
  public static final String CODE_DECISION_NOT_FOUND = "DecisionNotFound";
  public static final String CODE_INVALID_REQUEST = "InvalidDecisionRequest";

  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");
  private static final Pattern PACK_NAME = Pattern.compile("^[a-z][a-z0-9_]{1,48}$");
  private static final Set<String> VALID_OUTCOMES =
      Set.of("APPROVED", "REJECTED", "WAIVED", "HOLD");
  private static final Set<String> VALID_TLPS = Set.of("TLP:RED", "TLP:AMBER", "TLP:CLEAR");

  private final PrivateKey privateKey;
  private final PublicKey publicKey;
  private final String keyId;
  private final List<LedgerEntry> ledger = new ArrayList<>();

  public AuditDecisionLedgerService() {
    this(generateEd25519KeyPair());
  }

  public AuditDecisionLedgerService(KeyPair keyPair) {
    Objects.requireNonNull(keyPair, "keyPair is required");
    this.privateKey = keyPair.getPrivate();
    this.publicKey = keyPair.getPublic();
    this.keyId = rawSha256Hex(this.publicKey.getEncoded());
  }

  public static KeyPair generateEd25519KeyPair() {
    try {
      KeyPairGenerator generator = KeyPairGenerator.getInstance("Ed25519");
      return generator.generateKeyPair();
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("Ed25519 KeyPairGenerator unavailable", e);
    }
  }

  // ---------------------------------------------------------------------------
  // Contracts
  // ---------------------------------------------------------------------------

  public record SignDecisionRequest(
      @JsonProperty("decision_id") @JsonAlias("decisionId") String decisionId,
      String pack,
      @JsonProperty("gate_plugin_id") @JsonAlias("gatePluginId") String gatePluginId,
      @JsonProperty("artifact_ref") @JsonAlias("artifactRef") String artifactRef,
      @JsonProperty("artifact_sha256") @JsonAlias("artifactSha256") String artifactSha256,
      @JsonProperty("current_artifact_sha256") @JsonAlias("currentArtifactSha256")
          String currentArtifactSha256,
      String outcome,
      String actor,
      String rationale,
      String tlp,
      String enclave,
      @JsonProperty("decided_at") @JsonAlias("decidedAt") String decidedAt) {}

  public record NatsEventDescriptor(
      @JsonProperty("nats_version") String natsVersion,
      String subject,
      @JsonProperty("auth_mode") String authMode,
      @JsonProperty("pack_nkey_scope") String packNkeyScope,
      @JsonProperty("payload_digest") String payloadDigest,
      @JsonProperty("merkle_root") String merkleRoot) {}

  public record DecisionReceipt(
      String schema,
      @JsonProperty("signer_plugin_id") String signerPluginId,
      @JsonProperty("decision_id") String decisionId,
      String pack,
      @JsonProperty("gate_plugin_id") String gatePluginId,
      @JsonProperty("artifact_ref") String artifactRef,
      @JsonProperty("artifact_sha256") String artifactSha256,
      String outcome,
      String actor,
      String rationale,
      String tlp,
      String enclave,
      @JsonProperty("decided_at") String decidedAt,
      String algorithm,
      @JsonProperty("key_id") String keyId,
      @JsonProperty("public_key") String publicKey,
      @JsonProperty("canonical_statement") String canonicalStatement,
      @JsonProperty("statement_digest") String statementDigest,
      String signature) {}

  public record LedgerEntry(
      long sequence,
      @JsonProperty("prev_hash") String prevHash,
      @JsonProperty("leaf_hash") String leafHash,
      @JsonProperty("entry_hash") String entryHash,
      @JsonProperty("merkle_root") String merkleRoot,
      DecisionReceipt receipt,
      @JsonProperty("nats_event") NatsEventDescriptor natsEvent) {}

  public record LedgerVerificationResult(
      boolean valid,
      @JsonProperty("total_entries") int totalEntries,
      @JsonProperty("head_hash") String headHash,
      @JsonProperty("merkle_root") String merkleRoot,
      @JsonProperty("first_tampered_sequence") long firstTamperedSequence,
      List<String> violations) {}

  public record LedgerSnapshot(
      @JsonProperty("plugin_id") String pluginId,
      @JsonProperty("plugin_number") int pluginNumber,
      @JsonProperty("signer_plugin_id") String signerPluginId,
      @JsonProperty("signer_plugin_number") int signerPluginNumber,
      @JsonProperty("signer_key_id") String signerKeyId,
      @JsonProperty("nats_version") String natsVersion,
      @JsonProperty("total_entries") int totalEntries,
      @JsonProperty("head_hash") String headHash,
      @JsonProperty("merkle_root") String merkleRoot,
      @JsonProperty("chain_valid") boolean chainValid,
      List<LedgerEntry> entries) {}

  public record ContinuationCheckRequest(
      @JsonProperty("decision_id") @JsonAlias("decisionId") String decisionId,
      @JsonProperty("current_artifact_sha256") @JsonAlias("currentArtifactSha256")
          String currentArtifactSha256) {}

  public record ContinuationCheckResult(
      boolean allowed,
      @JsonProperty("decision_id") String decisionId,
      @JsonProperty("artifact_sha256") String artifactSha256,
      @JsonProperty("merkle_root") String merkleRoot,
      @JsonProperty("nats_subject") String natsSubject,
      @JsonProperty("signature_verified") boolean signatureVerified) {}

  // ---------------------------------------------------------------------------
  // Operations
  // ---------------------------------------------------------------------------

  public String signerKeyId() {
    return keyId;
  }

  public String signerPublicKeyBase64() {
    return Base64.getEncoder().encodeToString(publicKey.getEncoded());
  }

  /**
   * Signs a governance decision with Ed25519 ({@code #044}) and appends it to the Merkle-chained
   * {@code inbox.audit_decision_ledger} ({@code #054}). Rejects with {@code 409 ArtifactDrift} if
   * {@code currentArtifactSha256} is supplied and differs from {@code artifactSha256}.
   */
  public synchronized LedgerEntry signAndAppend(SignDecisionRequest request) {
    if (request == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }

    String decisionId =
        isBlank(request.decisionId()) ? "dec-" + UUID.randomUUID() : request.decisionId().trim();
    String pack = normalizePack(request.pack());
    String gatePluginId =
        isBlank(request.gatePluginId()) ? PLUGIN_SIGNER_ID : request.gatePluginId().trim();
    String artifactRef = requireNonBlank(request.artifactRef(), "artifact_ref");
    String reviewedDigest = normalizeDigest(request.artifactSha256());

    // Fail-closed 409 ArtifactDrift guard before signing if workspace artifact mutated.
    if (!isBlank(request.currentArtifactSha256())) {
      String currentDigest = normalizeDigest(request.currentArtifactSha256());
      if (!reviewedDigest.equals(currentDigest)) {
        throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_ARTIFACT_DRIFT);
      }
    }

    String outcome = requireNonBlank(request.outcome(), "outcome").toUpperCase(Locale.ROOT);
    if (!VALID_OUTCOMES.contains(outcome)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    String actor = requireNonBlank(request.actor(), "actor");
    String rationale = request.rationale() == null ? "" : request.rationale().trim();
    String tlp = isBlank(request.tlp()) ? "TLP:RED" : request.tlp().trim().toUpperCase(Locale.ROOT);
    if (!VALID_TLPS.contains(tlp)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    String enclave =
        isBlank(request.enclave()) ? "internal_eng" : request.enclave().trim().toLowerCase(Locale.ROOT);
    if (!ClosedWorldRegistryValidator.VALID_ENCLAVES.contains(enclave)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    String decidedAt = isBlank(request.decidedAt()) ? Instant.now().toString() : request.decidedAt().trim();

    Map<String, String> canonicalFields =
        buildCanonicalFields(
            decisionId,
            pack,
            gatePluginId,
            artifactRef,
            reviewedDigest,
            outcome,
            actor,
            rationale,
            tlp,
            enclave,
            decidedAt,
            keyId);
    String canonicalStatement = canonicalJsonObject(canonicalFields);
    String statementDigest = sha256Prefixed(canonicalStatement);
    String signatureB64 = signEd25519(canonicalStatement.getBytes(StandardCharsets.UTF_8));

    DecisionReceipt receipt =
        new DecisionReceipt(
            RECEIPT_SCHEMA,
            PLUGIN_SIGNER_ID,
            decisionId,
            pack,
            gatePluginId,
            artifactRef,
            reviewedDigest,
            outcome,
            actor,
            rationale,
            tlp,
            enclave,
            decidedAt,
            "Ed25519",
            keyId,
            signerPublicKeyBase64(),
            canonicalStatement,
            statementDigest,
            signatureB64);

    long nextSeq = ledger.size() + 1L;
    String prevHash = ledger.isEmpty() ? GENESIS_HASH : ledger.getLast().entryHash();
    String leafHash = computeLeafHash(canonicalStatement, signatureB64);
    String entryHash = computeEntryHash(nextSeq, prevHash, leafHash);

    List<String> leafHashes = new ArrayList<>(ledger.size() + 1);
    for (LedgerEntry existing : ledger) {
      leafHashes.add(existing.leafHash());
    }
    leafHashes.add(leafHash);
    String merkleRoot = computeMerkleRoot(leafHashes);

    NatsEventDescriptor natsEvent =
        new NatsEventDescriptor(
            NATS_VERSION,
            NATS_SUBJECT_PREFIX + pack,
            "nkey_jwt_per_pack",
            "pack." + pack,
            statementDigest,
            merkleRoot);

    LedgerEntry entry =
        new LedgerEntry(nextSeq, prevHash, leafHash, entryHash, merkleRoot, receipt, natsEvent);
    ledger.add(entry);
    return entry;
  }

  /** Verifies a single Ed25519 {@link DecisionReceipt} cryptographically. */
  public boolean verifyReceiptSignature(DecisionReceipt receipt) {
    if (receipt == null
        || !"Ed25519".equals(receipt.algorithm())
        || !RECEIPT_SCHEMA.equals(receipt.schema())
        || isBlank(receipt.canonicalStatement())
        || isBlank(receipt.publicKey())
        || isBlank(receipt.signature())
        || isBlank(receipt.keyId())) {
      return false;
    }

    String expectedCanonical =
        canonicalJsonObject(
            buildCanonicalFields(
                receipt.decisionId(),
                receipt.pack(),
                receipt.gatePluginId(),
                receipt.artifactRef(),
                receipt.artifactSha256(),
                receipt.outcome(),
                receipt.actor(),
                receipt.rationale(),
                receipt.tlp(),
                receipt.enclave(),
                receipt.decidedAt(),
                receipt.keyId()));

    if (!expectedCanonical.equals(receipt.canonicalStatement())) {
      return false;
    }
    if (!sha256Prefixed(expectedCanonical).equals(receipt.statementDigest())) {
      return false;
    }

    try {
      byte[] pubBytes = Base64.getDecoder().decode(receipt.publicKey());
      byte[] sigBytes = Base64.getDecoder().decode(receipt.signature());
      if (!rawSha256Hex(pubBytes).equals(receipt.keyId())) {
        return false;
      }
      PublicKey pub = KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(pubBytes));
      Signature verifier = Signature.getInstance("Ed25519");
      verifier.initVerify(pub);
      verifier.update(receipt.canonicalStatement().getBytes(StandardCharsets.UTF_8));
      return verifier.verify(sigBytes);
    } catch (IllegalArgumentException | GeneralSecurityException e) {
      return false;
    }
  }

  /**
   * Verifies the complete append-only hash chain, binary SHA-256 Merkle roots, NATS subject
   * descriptors, and Ed25519 signatures over an arbitrary sequence of {@link LedgerEntry} records.
   */
  public LedgerVerificationResult verifyChain(List<LedgerEntry> entries) {
    if (entries == null || entries.isEmpty()) {
      return new LedgerVerificationResult(true, 0, GENESIS_HASH, GENESIS_HASH, 0L, List.of());
    }

    List<String> violations = new ArrayList<>();
    long firstTampered = 0L;
    String expectedPrev = GENESIS_HASH;
    List<String> leafHashes = new ArrayList<>(entries.size());

    for (int i = 0; i < entries.size(); i++) {
      LedgerEntry entry = entries.get(i);
      long expectedSeq = i + 1L;
      if (entry == null || entry.receipt() == null) {
        violations.add("Entry #" + expectedSeq + " is null or missing receipt.");
        if (firstTampered == 0L) firstTampered = expectedSeq;
        continue;
      }

      if (entry.sequence() != expectedSeq) {
        violations.add(
            "Sequence mismatch at index " + i + ": expected " + expectedSeq + ", got " + entry.sequence());
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      if (!expectedPrev.equals(entry.prevHash())) {
        violations.add(
            "Broken hash chain at #" + expectedSeq + ": expected prev_hash " + expectedPrev);
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      if (!verifyReceiptSignature(entry.receipt())) {
        violations.add("Ed25519 signature or canonical JSON verification failed at #" + expectedSeq);
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      String recomputedLeaf =
          computeLeafHash(entry.receipt().canonicalStatement(), entry.receipt().signature());
      if (!recomputedLeaf.equals(entry.leafHash())) {
        violations.add("Leaf hash mismatch at #" + expectedSeq);
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      String recomputedEntry = computeEntryHash(expectedSeq, expectedPrev, recomputedLeaf);
      if (!recomputedEntry.equals(entry.entryHash())) {
        violations.add("Entry hash mismatch at #" + expectedSeq);
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      leafHashes.add(recomputedLeaf);
      String recomputedRoot = computeMerkleRoot(leafHashes);
      if (!recomputedRoot.equals(entry.merkleRoot())) {
        violations.add("Merkle root mismatch at #" + expectedSeq);
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      String expectedSubject = NATS_SUBJECT_PREFIX + entry.receipt().pack();
      if (entry.natsEvent() == null
          || !NATS_VERSION.equals(entry.natsEvent().natsVersion())
          || !expectedSubject.equals(entry.natsEvent().subject())) {
        violations.add("Invalid NATS v2.15.4 event descriptor at #" + expectedSeq);
        if (firstTampered == 0L) firstTampered = expectedSeq;
      }

      expectedPrev = entry.entryHash();
    }

    String headHash = entries.getLast() == null ? GENESIS_HASH : entries.getLast().entryHash();
    String root = entries.getLast() == null ? GENESIS_HASH : entries.getLast().merkleRoot();
    return new LedgerVerificationResult(
        violations.isEmpty(),
        entries.size(),
        headHash,
        root,
        firstTampered,
        Collections.unmodifiableList(violations));
  }

  public synchronized LedgerVerificationResult verifyLedger() {
    return verifyChain(List.copyOf(ledger));
  }

  /**
   * Outbox continuation guard: verifies the recorded Ed25519 receipt and rejects with HTTP
   * {@code 409 ArtifactDrift} if the workspace artifact SHA-256 mutated after human sign-off.
   */
  public synchronized ContinuationCheckResult verifyContinuation(
      String decisionId, String currentArtifactSha256) {
    if (isBlank(decisionId)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    String normalizedCurrent = normalizeDigest(currentArtifactSha256);

    LedgerEntry found =
        ledger.stream()
            .filter(e -> decisionId.trim().equals(e.receipt().decisionId()))
            .findFirst()
            .orElseThrow(
                () -> new ResponseStatusException(HttpStatus.NOT_FOUND, CODE_DECISION_NOT_FOUND));

    if (!verifyReceiptSignature(found.receipt())) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_SIGNATURE_INVALID);
    }
    if (!found.receipt().artifactSha256().equals(normalizedCurrent)) {
      throw new ResponseStatusException(HttpStatus.CONFLICT, CODE_ARTIFACT_DRIFT);
    }

    return new ContinuationCheckResult(
        true,
        found.receipt().decisionId(),
        found.receipt().artifactSha256(),
        found.merkleRoot(),
        found.natsEvent().subject(),
        true);
  }

  public synchronized LedgerSnapshot snapshot() {
    List<LedgerEntry> copy = List.copyOf(ledger);
    LedgerVerificationResult verification = verifyChain(copy);
    return new LedgerSnapshot(
        PLUGIN_LEDGER_ID,
        PLUGIN_LEDGER_NUMBER,
        PLUGIN_SIGNER_ID,
        PLUGIN_SIGNER_NUMBER,
        keyId,
        NATS_VERSION,
        copy.size(),
        verification.headHash(),
        verification.merkleRoot(),
        verification.valid(),
        copy);
  }

  // ---------------------------------------------------------------------------
  // Canonicalization, Hashing & Merkle Helpers
  // ---------------------------------------------------------------------------

  static Map<String, String> buildCanonicalFields(
      String decisionId,
      String pack,
      String gatePluginId,
      String artifactRef,
      String artifactSha256,
      String outcome,
      String actor,
      String rationale,
      String tlp,
      String enclave,
      String decidedAt,
      String keyId) {
    Map<String, String> sorted = new TreeMap<>();
    sorted.put("actor", nullToEmpty(actor));
    sorted.put("artifact_ref", nullToEmpty(artifactRef));
    sorted.put("artifact_sha256", nullToEmpty(artifactSha256));
    sorted.put("decided_at", nullToEmpty(decidedAt));
    sorted.put("decision_id", nullToEmpty(decisionId));
    sorted.put("enclave", nullToEmpty(enclave));
    sorted.put("gate_plugin_id", nullToEmpty(gatePluginId));
    sorted.put("key_id", nullToEmpty(keyId));
    sorted.put("outcome", nullToEmpty(outcome));
    sorted.put("pack", nullToEmpty(pack));
    sorted.put("rationale", nullToEmpty(rationale));
    sorted.put("schema", RECEIPT_SCHEMA);
    sorted.put("tlp", nullToEmpty(tlp));
    return sorted;
  }

  public static String canonicalJsonObject(Map<String, String> fields) {
    TreeMap<String, String> ordered = new TreeMap<>(fields);
    StringBuilder sb = new StringBuilder("{");
    boolean first = true;
    for (Map.Entry<String, String> e : ordered.entrySet()) {
      if (!first) sb.append(',');
      first = false;
      sb.append(quoteJson(normalizeNfc(e.getKey())));
      sb.append(':');
      sb.append(quoteJson(normalizeNfc(nullToEmpty(e.getValue()))));
    }
    return sb.append('}').toString();
  }

  static String computeLeafHash(String canonicalStatement, String signatureB64) {
    return sha256Prefixed("leaf|" + nullToEmpty(canonicalStatement) + "|" + nullToEmpty(signatureB64));
  }

  static String computeEntryHash(long sequence, String prevHash, String leafHash) {
    return sha256Prefixed("entry|" + sequence + "|" + nullToEmpty(prevHash) + "|" + nullToEmpty(leafHash));
  }

  public static String computeMerkleRoot(List<String> leafHashes) {
    if (leafHashes == null || leafHashes.isEmpty()) {
      return GENESIS_HASH;
    }
    List<String> level = new ArrayList<>(leafHashes);
    while (level.size() > 1) {
      List<String> next = new ArrayList<>((level.size() + 1) / 2);
      for (int i = 0; i < level.size(); i += 2) {
        String left = level.get(i);
        String right = (i + 1 < level.size()) ? level.get(i + 1) : left;
        next.add(sha256Prefixed("node|" + left + "|" + right));
      }
      level = next;
    }
    return level.getFirst();
  }

  private String signEd25519(byte[] payload) {
    try {
      Signature signer = Signature.getInstance("Ed25519");
      signer.initSign(privateKey);
      signer.update(payload);
      return Base64.getEncoder().encodeToString(signer.sign());
    } catch (GeneralSecurityException e) {
      throw new ResponseStatusException(HttpStatus.SERVICE_UNAVAILABLE, "Ed25519SigningFailed");
    }
  }

  public static String normalizeDigest(String raw) {
    if (isBlank(raw)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    String clean = raw.trim().toLowerCase(Locale.ROOT);
    if (clean.startsWith("sha256:")) {
      clean = clean.substring("sha256:".length());
    }
    if (!HEX64.matcher(clean).matches()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    return "sha256:" + clean;
  }

  private static String normalizePack(String rawPack) {
    String clean = requireNonBlank(rawPack, "pack").toLowerCase(Locale.ROOT);
    if (!PACK_NAME.matcher(clean).matches()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    return clean;
  }

  public static String sha256Prefixed(String text) {
    return "sha256:" + rawSha256Hex(nullToEmpty(text).getBytes(StandardCharsets.UTF_8));
  }

  public static String rawSha256Hex(byte[] bytes) {
    try {
      MessageDigest md = MessageDigest.getInstance("SHA-256");
      return HexFormat.of().formatHex(md.digest(bytes));
    } catch (NoSuchAlgorithmException e) {
      throw new IllegalStateException("SHA-256 unavailable", e);
    }
  }

  private static String normalizeNfc(String value) {
    return Normalizer.normalize(value, Normalizer.Form.NFC);
  }

  private static String quoteJson(String value) {
    StringBuilder out = new StringBuilder("\"");
    for (int i = 0; i < value.length(); i++) {
      char c = value.charAt(i);
      switch (c) {
        case '"' -> out.append("\\\"");
        case '\\' -> out.append("\\\\");
        case '\b' -> out.append("\\b");
        case '\f' -> out.append("\\f");
        case '\n' -> out.append("\\n");
        case '\r' -> out.append("\\r");
        case '\t' -> out.append("\\t");
        default -> {
          if (c < 32) {
            out.append(String.format(Locale.ROOT, "\\u%04x", (int) c));
          } else {
            out.append(c);
          }
        }
      }
    }
    return out.append('"').toString();
  }

  private static String requireNonBlank(String value, String field) {
    if (isBlank(value)) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, CODE_INVALID_REQUEST);
    }
    return value.trim();
  }

  private static boolean isBlank(String value) {
    return value == null || value.isBlank();
  }

  private static String nullToEmpty(String value) {
    return value == null ? "" : value;
  }
}
