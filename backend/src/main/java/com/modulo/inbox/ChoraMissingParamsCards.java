package com.modulo.inbox;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCards.NewCard;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.HexFormat;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * ADR-0017 ({@code MODULO-230}, {@code CHORA-INV-03}) parser, provenance gate, and Hub 2 Inbox
 * card factory for {@code inbox.chora_missing_params}.
 *
 * <p>Surfaces Chora {@code needs_parameters} templates in Hub 2 Inbox so the operator can bind
 * every unbound constant with explicit {@code source_kind} provenance:
 * <ul>
 *   <li>{@code ast_extracted}, {@code metron_attested}, {@code noesis_cited},
 *       {@code morphe_lumped}, or {@code caller_assumed}.</li>
 *   <li>{@code source_kind == "unbound"} is always rejected fail-closed with HTTP {@code 400
 *       UnboundParameterStillPresent}.</li>
 *   <li>{@code source_kind == "caller_assumed"} is rejected fail-closed with HTTP {@code 403
 *       ProvenanceRejected} whenever {@code provenance_policy.allow_caller_assumed == false}
 *       (strict audit/epistemic mode).</li>
 * </ul>
 */
@Component
public class ChoraMissingParamsCards {

  public static final String KIND = "chora_missing_params";
  public static final String SOURCE = "chora";
  public static final String PLUGIN_ID = "inbox.chora_missing_params";
  public static final String SCHEMA = "chora.needs_parameters-v1";
  public static final String RECEIPT_SCHEMA = "chora.receipt-v1";
  public static final String CHECKPOINT = "chora_missing_parameters_binding";

  public static final Set<String> VALID_BOUND_SOURCE_KINDS =
      Set.of(
          "ast_extracted",
          "metron_attested",
          "noesis_cited",
          "morphe_lumped",
          "caller_assumed");

  private static final Pattern HEX64 = Pattern.compile("^[0-9a-f]{64}$");
  private static final ObjectMapper JSON = new ObjectMapper();

  private final InboxService inbox;

  public ChoraMissingParamsCards(InboxService inbox) {
    this.inbox = inbox;
  }

  public record ParameterBinding(
      String key,
      String value,
      @JsonAlias("source_kind") @JsonProperty("source_kind") String sourceKind,
      @JsonAlias("source_ref") @JsonProperty("source_ref") String sourceRef,
      @JsonAlias("source_digest") @JsonProperty("source_digest") String sourceDigest) {}

  public record BoundParametersBundle(
      @JsonProperty("schema") String schema,
      @JsonProperty("model_id") String modelId,
      @JsonProperty("model_sha256") String modelSha256,
      @JsonProperty("allow_caller_assumed") boolean allowCallerAssumed,
      @JsonProperty("exploratory_assumptions") boolean exploratoryAssumptions,
      @JsonProperty("input_provenance_merkle_root") String inputProvenanceMerkleRoot,
      List<ParameterBinding> bindings) {}

  @Transactional
  public InboxCard take(long owner, JsonNode payload) {
    NewCard card = parseAndValidate(payload);
    return inbox.put(owner, card);
  }

  /** Lightweight structural validation called from {@link InboxCards#validate(NewCard)}. */
  public static void assertPayloadShape(JsonNode payload) {
    if (payload == null || !payload.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }
    String modelId = firstText(payload, "modelId", "model_id");
    JsonNode missing = firstArray(payload, "missingParameters", "missing_parameters", "unboundKeys", "unbound_keys");
    if (modelId.isEmpty() || missing == null || missing.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }
  }

  /**
   * Parses and validates a Chora {@code needs_parameters} payload into an {@link InboxCards.NewCard}.
   */
  public static NewCard parseAndValidate(JsonNode raw) {
    if (raw == null || !raw.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }
    String schema = firstText(raw, "schema");
    if (!schema.isEmpty() && !SCHEMA.equals(schema) && !RECEIPT_SCHEMA.equals(schema)) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }
    String status = firstText(raw, "status");
    if (!status.isEmpty() && !"needs_parameters".equalsIgnoreCase(status)) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }

    String modelId = firstText(raw, "modelId", "model_id");
    if (modelId.isEmpty() || modelId.length() > 160) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }

    JsonNode policy = raw.path("provenance_policy").isObject()
        ? raw.path("provenance_policy")
        : raw.path("provenancePolicy");
    boolean allowCallerAssumed =
        (policy.isObject() && (policy.path("allow_caller_assumed").asBoolean(false)
            || policy.path("allowCallerAssumed").asBoolean(false)))
            || raw.path("allow_caller_assumed").asBoolean(false)
            || raw.path("allowCallerAssumed").asBoolean(false);

    JsonNode rawMissing =
        firstArray(raw, "missingParameters", "missing_parameters", "unboundKeys", "unbound_keys");
    if (rawMissing == null || rawMissing.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }

    ArrayNode normalizedMissing = JSON.createArrayNode();
    Set<String> seenKeys = new LinkedHashSet<>();
    for (JsonNode entry : rawMissing) {
      String key;
      String type = "f64";
      String unit = "";
      String description = "";
      if (entry.isTextual()) {
        key = entry.asText().strip();
      } else if (entry.isObject()) {
        key = firstText(entry, "key", "name", "parameter");
        type = firstNonEmpty(firstText(entry, "type"), "f64");
        unit = firstText(entry, "unit");
        description = firstText(entry, "description");
      } else {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
      }
      if (key.isEmpty() || key.length() > 120 || !seenKeys.add(key)) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
      }
      ObjectNode item = normalizedMissing.addObject();
      item.put("key", key);
      item.put("type", type);
      item.put("status", "unbound");
      item.put("source_kind", "unbound");
      if (!unit.isEmpty()) item.put("unit", unit);
      if (!description.isEmpty()) item.put("description", description);
    }

    String modelSha = stripShaPrefix(firstText(raw, "modelSha256", "model_sha256")).toLowerCase(Locale.ROOT);
    if (!HEX64.matcher(modelSha).matches()) {
      modelSha = sha256Hex(modelId + "|" + String.join(",", seenKeys));
    }

    String externalId = firstNonEmpty(firstText(raw, "id", "externalId", "external_id"), "chora:params:" + modelId + ":" + modelSha.substring(0, 12));
    String title =
        firstNonEmpty(
            firstText(raw, "title"),
            "Chora Missing Parameters: " + modelId + " (" + seenKeys.size() + " unbound)");
    String summary =
        firstNonEmpty(
            firstText(raw, "summary"),
            "Model \""
                + modelId
                + "\" halted before trajectory 0 (needs_parameters). Bind "
                + String.join(", ", seenKeys)
                + " with explicit source_kind provenance ("
                + (allowCallerAssumed ? "caller_assumed allowed as exploratory" : "strict zero-guess: caller_assumed forbidden")
                + ").");
    String artifactRef =
        firstNonEmpty(
            firstText(raw, "artifactRef", "artifact_ref"),
            "chora://models/" + modelId + "/needs-parameters/" + modelSha.substring(0, 16));

    ObjectNode normalized = raw.deepCopy();
    normalized.put("schema", SCHEMA);
    normalized.put("kind", KIND);
    normalized.put("plugin_id", PLUGIN_ID);
    normalized.put("status", "needs_parameters");
    normalized.put("model_id", modelId);
    normalized.put("modelId", modelId);
    normalized.put("model_sha256", modelSha);
    normalized.put("modelSha256", modelSha);
    normalized.put("allow_caller_assumed", allowCallerAssumed);
    normalized.put("allowCallerAssumed", allowCallerAssumed);
    normalized.set("missing_parameters", normalizedMissing);
    normalized.set("missingParameters", normalizedMissing.deepCopy());

    String custodyClass = firstNonEmpty(firstText(raw, "custody_class", "custodyClass"), "personal_private");
    normalized.put("custody_class", custodyClass);

    return new NewCard(
        SOURCE,
        InboxCards.fit(externalId, 256),
        KIND,
        InboxCards.fit(title, 300),
        InboxCards.fit(summary, 4000),
        InboxCards.fit(artifactRef, 512),
        modelSha,
        normalized);
  }

  /**
   * Validates operator-supplied parameter bindings against the card's unbound keys and
   * {@code allow_caller_assumed} policy, returning a deterministically hashed provenance bundle.
   */
  public static BoundParametersBundle validateAndBindParameters(
      JsonNode cardPayload, List<ParameterBinding> bindings) {
    assertPayloadShape(cardPayload);
    if (bindings == null || bindings.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "UnboundParameterStillPresent");
    }

    String modelId = firstText(cardPayload, "model_id", "modelId");
    String modelSha = stripShaPrefix(firstText(cardPayload, "model_sha256", "modelSha256")).toLowerCase(Locale.ROOT);
    boolean allowCallerAssumed =
        cardPayload.path("allow_caller_assumed").asBoolean(false)
            || cardPayload.path("allowCallerAssumed").asBoolean(false);

    Set<String> requiredKeys = new LinkedHashSet<>();
    JsonNode missingArr = firstArray(cardPayload, "missing_parameters", "missingParameters", "unbound_keys", "unboundKeys");
    if (missingArr != null) {
      for (JsonNode item : missingArr) {
        String key = item.isTextual() ? item.asText().strip() : firstText(item, "key", "name");
        if (!key.isEmpty()) requiredKeys.add(key);
      }
    }

    Map<String, ParameterBinding> byKey = new LinkedHashMap<>();
    boolean usedCallerAssumed = false;
    for (ParameterBinding b : bindings) {
      if (b == null || b.key() == null || b.key().isBlank()) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
      }
      String key = b.key().strip();
      if (!requiredKeys.contains(key)) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "UnknownParameterKey");
      }
      if (b.value() == null || b.value().isBlank()) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "UnboundParameterStillPresent");
      }
      String sourceKind = b.sourceKind() == null ? "" : b.sourceKind().strip().toLowerCase(Locale.ROOT);
      if (sourceKind.isEmpty() || "unbound".equals(sourceKind)) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "UnboundParameterStillPresent");
      }
      if (!VALID_BOUND_SOURCE_KINDS.contains(sourceKind)) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
      }
      if ("caller_assumed".equals(sourceKind)) {
        if (!allowCallerAssumed) {
          throw new InboxException(HttpStatus.FORBIDDEN, "ProvenanceRejected");
        }
        usedCallerAssumed = true;
      } else {
        boolean hasRef = b.sourceRef() != null && !b.sourceRef().isBlank();
        boolean hasDigest = b.sourceDigest() != null && !b.sourceDigest().isBlank();
        if (!hasRef && !hasDigest) {
          throw new InboxException(HttpStatus.BAD_REQUEST, "MissingProvenanceReference");
        }
      }
      String cleanRef = b.sourceRef() == null ? "" : b.sourceRef().strip();
      String cleanDigest = b.sourceDigest() == null ? "" : b.sourceDigest().strip();
      byKey.put(key, new ParameterBinding(key, b.value().strip(), sourceKind, cleanRef, cleanDigest));
    }

    if (!byKey.keySet().containsAll(requiredKeys)) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "UnboundParameterStillPresent");
    }

    List<ParameterBinding> sorted = new ArrayList<>(byKey.values());
    sorted.sort(Comparator.comparing(ParameterBinding::key));

    StringBuilder merkleMaterial = new StringBuilder("chora.provenance-v1|").append(modelId).append('|').append(modelSha);
    for (ParameterBinding b : sorted) {
      merkleMaterial
          .append('\n')
          .append(b.key()).append('=')
          .append(b.value()).append('|')
          .append(b.sourceKind()).append('|')
          .append(b.sourceRef()).append('|')
          .append(b.sourceDigest());
    }
    String merkleRoot = "sha256:" + sha256Hex(merkleMaterial.toString());

    return new BoundParametersBundle(
        "chora.bound_parameters-v1",
        modelId,
        modelSha,
        allowCallerAssumed,
        usedCallerAssumed,
        merkleRoot,
        List.copyOf(sorted));
  }

  private static String firstText(JsonNode node, String... fields) {
    if (node == null) return "";
    for (String f : fields) {
      JsonNode child = node.get(f);
      if (child != null && child.isTextual() && !child.asText().isBlank()) {
        return child.asText().strip();
      }
    }
    return "";
  }

  private static JsonNode firstArray(JsonNode node, String... fields) {
    if (node == null) return null;
    for (String f : fields) {
      JsonNode child = node.get(f);
      if (child != null && child.isArray()) {
        return child;
      }
    }
    return null;
  }

  private static String firstNonEmpty(String a, String fallback) {
    return (a != null && !a.isBlank()) ? a : fallback;
  }

  private static String stripShaPrefix(String raw) {
    if (raw == null) return "";
    return raw.startsWith("sha256:") ? raw.substring(7) : raw;
  }

  private static String sha256Hex(String input) {
    try {
      byte[] digest = MessageDigest.getInstance("SHA-256").digest(input.getBytes(StandardCharsets.UTF_8));
      return HexFormat.of().formatHex(digest);
    } catch (Exception e) {
      throw new IllegalStateException(e);
    }
  }
}
