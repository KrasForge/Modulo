package com.modulo.inbox;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalService;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.approval.DecisionStatement;
import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.KeyFactory;
import java.security.PublicKey;
import java.security.spec.X509EncodedKeySpec;
import java.util.Base64;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;

/**
 * ADR-0015 (`BASANOS-249`) fail-closed Ed25519 receipt verifier for {@code basanos_finding_triage}
 * approval decisions ({@code modulo.approval.decision.v1} and {@code modulo.signoff-v1}).
 *
 * <p>Verifies that:
 * <ul>
 *   <li>The signed {@code artifact_sha256} / {@code evidenceDigest} matches the target finding
 *       artifact digest, rejecting tampered or drifted digests with HTTP {@code 409 ArtifactDrift}.</li>
 *   <li>The canonical statement matches {@link DecisionStatement#canonical(Map)}, its SHA-256
 *       digest and {@code commentDigest} match, {@code keyId} matches {@code SHA-256(publicKey)},
 *       and the Ed25519 signature verifies cryptographically.</li>
 * </ul>
 */
@Component
public class BasanosDecisionVerifier {
  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");
  private final ObjectMapper json;

  public BasanosDecisionVerifier(ObjectMapper json) {
    this.json = json;
  }

  public record VerifiedDecision(
      String format,
      String decisionId,
      String keyId,
      String actor,
      String outcome,
      String artifactSha256,
      String checkpoint,
      String rationale,
      String decidedAt) {}

  /**
   * Verifies a Basanos receipt envelope against {@code expectedArtifactSha256}. Accepts either a
   * standalone {@code modulo.approval.decision.v1} envelope or a Modulo Inbox receipt envelope
   * ({@code modulo.signoff-v1}) optionally carrying an embedded {@code approvalDecision}
   * ({@code modulo.approval.decision.v1}) — when embedded, both envelopes are verified and cross-checked.
   */
  public VerifiedDecision verifyBasanosReceipt(
      JsonNode envelope, String expectedArtifactSha256, String trustedKeyId) {
    if (envelope == null || !envelope.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }
    String expected = normalizeExpectedDigest(expectedArtifactSha256);
    String format = statementFormat(envelope);
    if (DecisionStatement.FORMAT.equals(format)) {
      return verifyApprovalDecisionV1(envelope, expected, trustedKeyId);
    }
    if (DecisionStatement.SIGNOFF.equals(format)) {
      VerifiedDecision signoff = verifySingleEnvelope(envelope, DecisionStatement.SIGNOFF, expected, trustedKeyId);
      JsonNode embedded = envelope.get("approvalDecision");
      if (embedded != null && !embedded.isNull()) {
        VerifiedDecision decision = verifyApprovalDecisionV1(embedded, expected, trustedKeyId);
        if (!decision.artifactSha256().equals(signoff.artifactSha256())) {
          throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
        }
        if (!decision.outcome().equals(signoff.outcome()) || !decision.keyId().equals(signoff.keyId())) {
          throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
        }
        return decision;
      }
      return signoff;
    }
    throw new InboxException(HttpStatus.BAD_REQUEST, "UnsupportedDecisionFormat");
  }

  /**
   * Strictly verifies an Ed25519 {@code modulo.approval.decision.v1} envelope against
   * {@code expectedArtifactSha256}. Fails closed with HTTP {@code 409 ArtifactDrift} on any
   * artifact digest tampering or drift, and {@code 409 SignatureTampered} on any signature or
   * canonical statement integrity failure.
   */
  public VerifiedDecision verifyApprovalDecisionV1(
      JsonNode envelope, String expectedArtifactSha256, String trustedKeyId) {
    String expected = normalizeExpectedDigest(expectedArtifactSha256);
    return verifySingleEnvelope(envelope, DecisionStatement.FORMAT, expected, trustedKeyId);
  }

  private VerifiedDecision verifySingleEnvelope(
      JsonNode envelope, String requiredFormat, String expectedDigest, String trustedKeyId) {
    if (envelope == null || !envelope.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }
    if (!"SERVER_SIGNED".equals(envelope.path("signatureState").asText(""))
        || envelope.path("formatVersion").asInt(-1) != 1
        || !"Ed25519".equals(envelope.path("algorithm").asText(""))) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }

    String statement = envelope.path("statement").asText("");
    String digest = envelope.path("digest").asText("");
    String keyId = envelope.path("keyId").asText("");
    String publicKeyB64 = envelope.path("publicKey").asText("");
    String signatureB64 = envelope.path("signature").asText("");
    String decisionId = envelope.path("decisionId").asText("");
    if (statement.isBlank() || digest.isBlank() || keyId.isBlank()
        || publicKeyB64.isBlank() || signatureB64.isBlank() || decisionId.isBlank()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }

    Map<String, String> fields = parseStatementFields(statement, requiredFormat);
    boolean isApprovalV1 = DecisionStatement.FORMAT.equals(requiredFormat);
    String signedArtifactDigest =
        isApprovalV1 ? fields.get("evidenceDigest") : fields.get("artifact_sha256");

    // Check artifact digest binding FIRST so tampered/drifted artifact_sha256 fails with 409 ArtifactDrift.
    if (!expectedDigest.equals(signedArtifactDigest)) {
      throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
    }
    // Also reject any top-level claimed artifact_sha256/artifactSha256 if present and drifted.
    for (String claimedField : List.of("artifact_sha256", "artifactSha256")) {
      if (envelope.hasNonNull(claimedField)) {
        String claimed = stripShaPrefix(envelope.get(claimedField).asText(""));
        if (!expectedDigest.equals(claimed)) {
          throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
        }
      }
    }

    String canonical;
    try {
      canonical = DecisionStatement.canonical(fields);
    } catch (IllegalArgumentException invalid) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }
    if (!canonical.equals(statement) || !ApprovalService.hash(statement).equals(digest)) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }

    String statementDecisionId = isApprovalV1 ? fields.get("decisionId") : fields.get("receipt_id");
    String statementKeyId = isApprovalV1 ? fields.get("keyId") : fields.get("key_id");
    if (!decisionId.equals(statementDecisionId) || !keyId.equals(statementKeyId)) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }
    if (isApprovalV1 && !ApprovalService.hash(fields.get("comment")).equals(fields.get("commentDigest"))) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }

    byte[] publicBytes;
    byte[] signatureBytes;
    try {
      publicBytes = Base64.getDecoder().decode(publicKeyB64);
      signatureBytes = Base64.getDecoder().decode(signatureB64);
    } catch (IllegalArgumentException badBase64) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }

    String derivedKeyId = ApprovalService.hash(publicBytes);
    if (!derivedKeyId.equals(keyId)) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }
    if (trustedKeyId != null && !trustedKeyId.isBlank() && !trustedKeyId.strip().equals(derivedKeyId)) {
      throw new InboxException(HttpStatus.CONFLICT, "UntrustedSigningKey");
    }

    try {
      PublicKey publicKey =
          KeyFactory.getInstance("Ed25519").generatePublic(new X509EncodedKeySpec(publicBytes));
      if (!ApprovalSigningService.verify(
          publicKey, statement.getBytes(StandardCharsets.UTF_8), signatureBytes)) {
        throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
      }
    } catch (GeneralSecurityException invalidKeyOrSig) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }

    return new VerifiedDecision(
        requiredFormat,
        decisionId,
        derivedKeyId,
        isApprovalV1 ? fields.get("actor") : fields.get("principal"),
        fields.get("outcome"),
        signedArtifactDigest,
        isApprovalV1 ? fields.get("checkpoint") : fields.get("kind"),
        isApprovalV1 ? fields.get("comment") : fields.get("rationale"),
        isApprovalV1 ? fields.get("decidedAt") : fields.get("decided_at"));
  }

  private String statementFormat(JsonNode envelope) {
    String statement = envelope.path("statement").asText("");
    if (statement.isBlank()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }
    try {
      JsonNode parsed = json.readTree(statement);
      if (!parsed.isArray() || parsed.isEmpty() || !parsed.get(0).isTextual()) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
      }
      return parsed.get(0).asText();
    } catch (JsonProcessingException badJson) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }
  }

  private Map<String, String> parseStatementFields(String statement, String requiredFormat) {
    JsonNode parsed;
    try {
      parsed = json.readTree(statement);
    } catch (JsonProcessingException badJson) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    }
    List<String> names =
        DecisionStatement.SIGNOFF.equals(requiredFormat)
            ? DecisionStatement.SIGNOFF_FIELDS
            : DecisionStatement.FIELDS;
    if (!parsed.isArray() || parsed.size() != names.size()) {
      throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
    }
    var fields = new LinkedHashMap<String, String>();
    for (int i = 0; i < names.size(); i++) {
      if (!parsed.get(i).isTextual()) {
        throw new InboxException(HttpStatus.CONFLICT, "SignatureTampered");
      }
      fields.put(names.get(i), parsed.get(i).asText());
    }
    if (!requiredFormat.equals(fields.get("format"))) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "UnsupportedDecisionFormat");
    }
    return fields;
  }

  static String normalizeExpectedDigest(String sha256) {
    if (sha256 == null || sha256.isBlank()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "ArtifactDigestRequired");
    }
    String clean = stripShaPrefix(sha256);
    if (!HEX64.matcher(clean).matches()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidArtifactDigest");
    }
    return clean;
  }

  static String stripShaPrefix(String value) {
    if (value == null) return "";
    String trimmed = value.strip();
    return trimmed.startsWith("sha256:") ? trimmed.substring("sha256:".length()) : trimmed;
  }
}
