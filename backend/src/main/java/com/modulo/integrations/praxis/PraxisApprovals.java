package com.modulo.integrations.praxis;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.audit.AuditEventService;
import com.modulo.blueprint.approval.ApprovalService;
import com.modulo.blueprint.approval.ApprovalSigningService;
import java.time.format.DateTimeFormatterBuilder;
import java.util.UUID;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.regex.Pattern;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Service;

/**
 * The signed-in user's pending Praxis approvals, for the unified Approvals inbox (#553).
 *
 * <p>Praxis has no cross-process approval listing, so this asks Praxis for the pending
 * approvals of each process the user submitted through Modulo ({@link PraxisSubmissions}).
 * Every call carries the delegated identity from {@link PraxisIdentity}, so Praxis
 * applies its own ownership check as well. Processes the user did not submit through
 * Modulo are never asked about.
 *
 * <p>Decisions made through Modulo are relayed to Praxis and, once Praxis has accepted
 * them, recorded in Modulo's audit trail ({@code audit_events}, event type
 * {@value #AUDIT_EVENT}) (#555).
 */
@Service
public class PraxisApprovals {
  private static final Logger log = LoggerFactory.getLogger(PraxisApprovals.class);
  static final String SOURCE = "praxis";
  public static final String AUDIT_EVENT = "PRAXIS_APPROVAL_DECISION";

  private final ObjectProvider<PraxisClient> clients;
  private final PraxisIdentity identity;
  private final PraxisSubmissions submissions;
  private final AuditEventService audit;
  private final ObjectMapper json;
  private final ApprovalSigningService signing;
  private final PraxisEffectDecisions decisions;

  private com.modulo.inbox.InboxCards cards;

  @org.springframework.beans.factory.annotation.Autowired(required = false)
  void setCards(com.modulo.inbox.InboxCards cards) {
    this.cards = cards;
  }

  public PraxisApprovals(ObjectProvider<PraxisClient> clients, PraxisIdentity identity, PraxisSubmissions submissions,
      AuditEventService audit, ObjectMapper json, ApprovalSigningService signing, PraxisEffectDecisions decisions) {
    this.signing = signing;
    this.decisions = decisions;
    this.clients = clients;
    this.identity = identity;
    this.submissions = submissions;
    this.audit = audit;
    this.json = json;
  }

  /**
   * Relays a decision to Praxis for the signed-in user and audits it once Praxis has
   * accepted it. A refusal (409 {@code stale_process_attempt}, 409 {@code approval_rejected},
   * 403, 404, ...) raises {@link PraxisException} before anything is recorded.
   */
  public JsonNode decide(String processId, String effectId, long version, String attemptId, boolean approved,
      String reason) {
    return decide(null, processId, effectId, version, attemptId, approved, reason);
  }

  /** {@code who}: null for the signed-in user. */
  JsonNode decide(PraxisIdentity.Principal who, String processId, String effectId, long version, String attemptId,
      boolean approved, String reason) {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    PraxisIdentity.Principal user = who == null ? identity.current() : who;
    // Another owner's task and a task that does not exist are indistinguishable here.
    if (!submissions.owns(user.ownerId(), processId)) throw new PraxisException(404, "process_not_found", null, null);
    JsonNode accepted = signing != null && signing.configured()
        ? decideSigned(client, user, processId, effectId, version, attemptId, approved, reason)
        : client.decide(processId, effectId, version, attemptId, approved, reason, user.onBehalfOf());
    audit(user, processId, effectId, version, attemptId, approved, reason);
    return accepted;
  }

  /**
   * MODULO-02: the decision is signed with Modulo's approval key as a {@code modulo.approval.decision.v1}
   * statement bound to the effect the reviewer saw, stored, and sent to {@code POST /v1/effects/{id}/decision}.
   * A retry re-sends the stored statement, so a lost response never produces a second decision.
   */
  private JsonNode decideSigned(PraxisClient client, PraxisIdentity.Principal user, String processId, String effectId,
      long version, String attemptId, boolean approved, String reason) {
    JsonNode effect = null;
    for (JsonNode candidate : client.approvals(processId, user.onBehalfOf()).path("approvals")) {
      if (effectId.equals(candidate.path("effect_id").asText())) effect = candidate;
    }
    String outcome = approved ? "APPROVE" : "REJECT";
    var stored = decisions.find(user.ownerId(), effectId, version);
    if (effect == null && stored.isEmpty()) throw new PraxisException(404, "effect_not_found", null, null);
    if (effect != null && (effect.path("version").asLong() != version || !attemptId.equals(effect.path("attempt_id").asText()))) {
      throw new PraxisException(409, "stale_process_attempt", null, null);
    }
    JsonNode envelope;
    UUID decisionId;
    if (stored.isPresent()) {
      if (!stored.get().outcome().equals(outcome)) throw new PraxisException(409, "decision_already_signed", null, null);
      decisionId = stored.get().id();
      envelope = stored.get().envelope();
    } else {
      decisionId = UUID.randomUUID();
      Map<String, Object> signed = signing.signStatement(statement(decisionId, processId, effect, user, outcome, reason));
      if (!decisions.insert(decisionId, user.ownerId(), processId, effect, outcome, signed)) {
        throw new PraxisException(409, "decision_already_signed", null, null);
      }
      envelope = json.valueToTree(signed);
    }
    try {
      JsonNode accepted = client.decideSigned(effectId, envelope, user.onBehalfOf());
      decisions.accepted(decisionId, accepted);
      ObjectNode result = accepted.isObject() ? ((ObjectNode) accepted).deepCopy() : json.createObjectNode();
      ObjectNode evidence = result.putObject("evidence");
      evidence.put("decisionId", decisionId.toString());
      evidence.set("envelope", envelope);
      return result;
    } catch (PraxisException refused) {
      if (refused.status() >= 400 && refused.status() < 500) decisions.refused(decisionId, refused.code());
      throw refused;
    }
  }

  private static Map<String, String> statement(UUID decisionId, String processId, JsonNode effect,
      PraxisIdentity.Principal user, String outcome, String reason) {
    Map<String, String> fields = new LinkedHashMap<>();
    fields.put("decisionId", decisionId.toString());
    fields.put("requestId", effect.path("effect_id").asText());
    fields.put("requestRevision", Long.toString(effect.path("version").asLong()));
    fields.put("runId", effect.path("process_id").asText());
    fields.put("runAttempt", effect.path("attempt_id").asText());
    fields.put("nodeId", "praxis-effect");
    fields.put("blueprintDigest", ApprovalService.hash("praxis-task:" + processId));
    fields.put("evidenceDigest", PraxisEvidence.effectDigest(effect));
    fields.put("policyDigest", ApprovalService.hash("praxis-policy:" + effect.path("kind").asText() + ":"
        + effect.path("target").asText()));
    fields.put("nonceDigest", ApprovalService.hash(UUID.randomUUID().toString()));
    fields.put("checkpoint", "praxis-effect-decision");
    fields.put("actor", user.onBehalfOf());
    fields.put("outcome", outcome);
    fields.put("comment", java.text.Normalizer.normalize(reason, java.text.Normalizer.Form.NFC));
    fields.put("commentDigest", ApprovalService.hash(fields.get("comment")));
    fields.put("decidedAt", new DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(Instant.now()));
    fields.put("idempotencyKey", "modulo-" + decisionId);
    return fields;
  }

  public List<Map<String, Object>> evidence(String processId) {
    PraxisIdentity.Principal user = identity.current();
    if (!submissions.owns(user.ownerId(), processId)) throw new PraxisException(404, "process_not_found", null, null);
    return decisions.evidence(user.ownerId(), processId);
  }

  private void audit(PraxisIdentity.Principal user, String processId, String effectId, long version, String attemptId,
      boolean approved, String reason) {
    Map<String, Object> entry = new LinkedHashMap<>();
    entry.put("source", SOURCE);
    entry.put("ownerId", user.ownerId());
    entry.put("processId", processId);
    entry.put("effectId", effectId);
    entry.put("version", version);
    entry.put("attemptId", attemptId);
    entry.put("decision", approved ? "approve" : "reject");
    entry.put("reason", reason);
    entry.put("decidedAt", Instant.now().toString());
    try {
      audit.record(AUDIT_EVENT, null, null, null, approved ? "APPROVED" : "REJECTED", null, json.writeValueAsString(entry));
    } catch (JsonProcessingException | RuntimeException error) {
      // Praxis has already applied the decision, so the request must not report failure;
      // the log line keeps the record the audit table could not.
      log.error("Praxis accepted a decision but its audit entry could not be written: {} ({})",
          entry.entrySet().stream().filter(field -> !"reason".equals(field.getKey())).toList(), error.toString());
    }
  }

  /**
   * {@code configured} is false and the list empty when Praxis is not set up.
   * {@code complete} is false when Praxis could not answer for some processes; the
   * approvals it did return are still listed.
   */
  public Map<String, Object> pending() {
    Map<String, Object> result = new LinkedHashMap<>();
    List<Map<String, Object>> approvals = new ArrayList<>();
    PraxisClient client = clients.getIfAvailable();
    result.put("configured", client != null);
    result.put("approvals", approvals);
    if (client == null) {
      result.put("complete", true);
      return result;
    }
    PraxisIdentity.Principal user = identity.current();
    boolean complete = true;
    for (Map<String, Object> submission : submissions.list(user.ownerId())) {
      String processId = String.valueOf(submission.get("processId"));
      JsonNode pending;
      try {
        pending = client.approvals(processId, user.onBehalfOf());
      } catch (PraxisException error) {
        // The process is gone or no longer this user's: nothing to decide there.
        if (error.status() == 403 || error.status() == 404) continue;
        complete = false;
        log.warn("Praxis approvals for {} unavailable: {}", processId, error.code());
        // Unreachable Praxis would fail the same way for every process; stop asking.
        if (error.status() == 0 || error.status() == 401) break;
        continue;
      }
      Map<String, Object> verification = null;
      for (JsonNode approval : pending.path("approvals")) {
        if (!approval.isObject()) continue;
        if (verification == null) verification = verification(client, processId, user.onBehalfOf());
        Map<String, Object> item = normalize(processId, submission, approval);
        item.put("verification", verification);
        item.put("signed", signing != null && signing.configured());
        // Usually an event has brought the card already. It is where a signed decision is made.
        if (cards != null) PraxisInbox.offer(cards, json, user.ownerId(), processId, approval);
        approvals.add(item);
      }
    }
    result.put("complete", complete);
    return result;
  }

  /** Whether Praxis verified the task's result yet; the reviewer sees it next to the effect. */
  private Map<String, Object> verification(PraxisClient client, String processId, String onBehalfOf) {
    Map<String, Object> result = new LinkedHashMap<>();
    try {
      JsonNode process = client.inspect(processId, onBehalfOf);
      JsonNode verification = process.path("verification");
      result.put("state", process.path("state").asText(null));
      result.put("available", verification.isObject());
      result.put("approved", verification.isObject() ? verification.path("approved").asBoolean(false) : null);
      result.put("requiredFailures", verification.path("required_failures").isArray()
          ? json.convertValue(verification.get("required_failures"), List.class) : List.of());
      result.put("proofs", proofs(verification.path("results")));
    } catch (PraxisException unavailable) {
      result.put("available", false);
      result.put("approved", null);
    }
    return result;
  }

  private static final Pattern RECEIPT = Pattern.compile("sha256:[0-9a-f]{64}");
  private static final Pattern PROOF = Pattern.compile("[A-Za-z][A-Za-z0-9_.-]{0,99}");

  /**
   * What Logos said about the formal proofs a task depends on. Praxis' {@code logos-proof} check keeps it as its
   * output; a check without a readable one still counts, as a proof nobody could confirm.
   */
  List<Map<String, Object>> proofs(JsonNode results) {
    List<Map<String, Object>> found = new ArrayList<>();
    for (JsonNode result : results) {
      String reason = result.path("reason").asText("");
      if (!reason.startsWith("logos_") && !reason.equals("invalid_logos_parameters")) continue;
      boolean passed = "pass".equals(result.path("status").asText());
      int before = found.size();
      try {
        for (JsonNode proof : json.readTree(result.path("stdout").asText("")).path("proofs")) {
          if (!PROOF.matcher(proof.path("id").asText("")).matches()) continue;
          String receipt = proof.path("receipt_id").asText("");
          Map<String, Object> item = new LinkedHashMap<>();
          item.put("id", proof.path("id").asText());
          item.put("freshness", proof.path("freshness").asText("UNCHECKED"));
          item.put("status", proof.path("status").asText("UNKNOWN_OR_TIMEOUT"));
          item.put("receipt", RECEIPT.matcher(receipt).matches() ? receipt : null);
          item.put("passed", passed);
          found.add(item);
        }
      } catch (JsonProcessingException unreadable) {
        log.warn("The output of proof check {} is not readable", result.path("check_id").asText());
      }
      if (found.size() == before) {
        Map<String, Object> item = new LinkedHashMap<>();
        item.put("id", result.path("check_id").asText(""));
        item.put("freshness", "UNCHECKED");
        item.put("status", "UNKNOWN_OR_TIMEOUT");
        item.put("receipt", null);
        item.put("passed", false);
        found.add(item);
      }
    }
    return found;
  }

  static final int PAYLOAD_PREVIEW = 4000;

  /** The fields the inbox shows and needs to decide; Praxis' names become camelCase. */
  static Map<String, Object> normalize(String processId, Map<String, Object> submission, JsonNode approval) {
    Map<String, Object> item = new LinkedHashMap<>();
    String kind = approval.path("kind").asText("");
    String target = approval.path("target").asText("");
    item.put("source", SOURCE);
    item.put("processId", processId);
    item.put("effectProcessId", approval.path("process_id").asText(processId));
    item.put("effectId", approval.path("effect_id").asText(""));
    item.put("version", approval.path("version").asLong());
    item.put("attemptId", approval.path("attempt_id").asText(""));
    item.put("kind", kind);
    item.put("target", target);
    item.put("reversible", approval.path("reversible").asBoolean(false));
    item.put("title", (kind.isEmpty() ? "Effect" : kind.replace('_', ' ')) + (target.isEmpty() ? "" : " → " + target));
    item.put("summary", submission.get("objective"));
    item.put("requestedAt", requestedAt(approval));
    item.put("submittedAt", submission.get("createdAt"));
    // The authority approving grants: exactly this kind of effect on this target, once.
    item.put("capability", Map.of("kind", kind, "target", target, "irreversible", !approval.path("reversible").asBoolean(false)));
    String payload = approval.path("payload").isMissingNode() ? "{}" : approval.path("payload").toPrettyString();
    item.put("payloadPreview", payload.length() > PAYLOAD_PREVIEW ? payload.substring(0, PAYLOAD_PREVIEW) + "\n…" : payload);
    item.put("payloadTruncated", payload.length() > PAYLOAD_PREVIEW);
    return item;
  }

  /** When Praxis proposed the effect, if it says; null otherwise ({@code submittedAt} is the task's time). */
  private static String requestedAt(JsonNode approval) {
    for (String field : new String[] {"requested_at", "created_at"}) {
      if (approval.path(field).isTextual()) return approval.path(field).asText();
    }
    return null;
  }
}
