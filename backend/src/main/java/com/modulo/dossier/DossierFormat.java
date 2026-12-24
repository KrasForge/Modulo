package com.modulo.dossier;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.core.StreamReadFeature;
import com.fasterxml.jackson.databind.DeserializationFeature;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.json.JsonMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.evidence.EvidenceBundle;
import com.modulo.integrations.praxis.PraxisEvidence;

/**
 * The documents that can be kept, and how to tell that one is still what was issued. A digest says that nobody
 * changed the document by accident; it is no signature. The seal of a Metron receipt can be checked only by
 * whoever has Metron's key, so such a receipt is kept as not checked.
 */
final class DossierFormat {
  static final String REPORT = "noesis-report-export-v1", BUNDLE = "noesis.evidence-bundle-v1", RUN = "metron.wap-receipt-v1",
      TABLE = "modulo.metron-table-v1", PROOF = "logos.receipt-v1";

  /** {@code series}: what all versions of a document have in common. */
  record Read(JsonNode body, String kind, String series, Long revision, String title, String madeAt, String integrity) {}

  private static final JsonMapper JSON = JsonMapper.builder().enable(StreamReadFeature.STRICT_DUPLICATE_DETECTION)
      .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS).build();

  private DossierFormat() {}

  /** Throws {@link IllegalArgumentException} for anything that is not one of these documents, or was changed. */
  static Read read(String text) {
    JsonNode body;
    try {
      body = JSON.readTree(text);
    } catch (JsonProcessingException wrong) {
      throw new IllegalArgumentException("it is not JSON");
    }
    return read(body);
  }

  static Read read(JsonNode body) {
    require(body != null && body.isObject(), "it is not a JSON object");
    return switch (body.path("contract").asText(body.path("schema").asText())) {
      case REPORT -> report(body);
      case BUNDLE -> bundle(body);
      case RUN -> run(body);
      case TABLE -> table(body);
      case PROOF -> proof(body);
      default -> throw new IllegalArgumentException("its format is not known");
    };
  }

  private static Read report(JsonNode body) {
    JsonNode report = body.path("report"), content = report.path("content");
    require(PraxisEvidence.digest(report).equals(body.path("sha256").asText()), "its digest is another one");
    require(content.path("sections").isArray(), "it has no sections");
    long updated = report.path("updated_at_ms").asLong();
    return new Read(body, REPORT, text(report, "report_id"), report.path("revision").asLong(), text(content, "title"),
        updated == 0 ? null : java.time.Instant.ofEpochMilli(updated).toString(), "digest");
  }

  private static Read bundle(JsonNode body) {
    EvidenceBundle.verify(body);
    JsonNode answer = body.path("answer");
    String claim = answer.path("claim").asText(body.path("claim").asText());
    require(!claim.isBlank(), "it has no claim");
    return new Read(body, BUNDLE, claim, null, claim, answer.path("as_of").path("recorded_at").asText(null), "digest");
  }

  private static Read run(JsonNode body) {
    String asset = text(body, "asset");
    return new Read(body, RUN, asset, null, "Run of " + asset, body.path("recorded_at").asText(null), "unchecked");
  }

  private static Read table(JsonNode body) {
    String asset = text(body, "asset");
    return new Read(body, TABLE, asset, null, body.path("definition").path("title").asText(asset), text(body, "taken_at"), "digest");
  }

  private static Read proof(JsonNode body) {
    ObjectNode content = body.deepCopy();
    content.remove("receipt_id");
    require(("sha256:" + PraxisEvidence.digest(content)).equals(body.path("receipt_id").asText()), "its digest is another one");
    String subject = text(body.path("subject"), "id");
    return new Read(body, PROOF, subject, null, subject, text(body, "issued_at"), "digest");
  }

  private static String text(JsonNode node, String field) {
    String value = node.path(field).asText("");
    require(!value.isBlank(), "it has no " + field);
    return value;
  }

  private static void require(boolean right, String otherwise) {
    if (!right) throw new IllegalArgumentException(otherwise);
  }
}
