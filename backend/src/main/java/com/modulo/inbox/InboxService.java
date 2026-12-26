package com.modulo.inbox;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalService;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.events.DomainEvents;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.text.Normalizer;
import java.time.Instant;
import java.time.format.DateTimeFormatterBuilder;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Typed cards of the reviewer inbox and the signed receipts of their resolution (MODULO-INV-02). */
@Service
public class InboxService {
  private static final Logger log = LoggerFactory.getLogger(InboxService.class);
  private static final String RECEIPTS = "select r.*, d.state as delivery_state, d.last_error as delivery_error "
      + "from inbox_receipts r left join inbox_deliveries d on d.receipt_id = r.id where r.owner_id = ? and ";
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final TransactionTemplate transaction;
  private final ApprovalSigningService signing;
  private final InboxCards cards;
  private final InboxDeliveries deliveries;
  private final Map<String, InboxConnector> connectors;
  private DomainEvents events;

  @Autowired(required = false)
  public void setEvents(DomainEvents events) {
    this.events = events;
  }

  public InboxService(JdbcTemplate jdbc, ObjectMapper json, PlatformTransactionManager manager,
      ApprovalSigningService signing, InboxCards cards, InboxDeliveries deliveries, List<InboxConnector> connectors) {
    this.jdbc = jdbc;
    this.json = json;
    this.transaction = new TransactionTemplate(manager);
    this.signing = signing;
    this.cards = cards;
    this.deliveries = deliveries;
    this.connectors = connectors.stream().collect(Collectors.toMap(InboxConnector::source, Function.identity()));
  }

  public record Resolution(
      String outcome,
      @JsonAlias("artifact_sha256") String artifactSha256,
      String rationale,
      @JsonAlias("prioritized_lead_ids") List<String> prioritizedLeadIds,
      @JsonAlias("deferred_lead_ids") List<String> deferredLeadIds,
      @JsonAlias("parameter_bindings") List<ChoraMissingParamsCards.ParameterBinding> parameterBindings) {
    public Resolution(String outcome, String artifactSha256, String rationale) {
      this(outcome, artifactSha256, rationale, null, null, null);
    }

    public Resolution(
        String outcome,
        String artifactSha256,
        String rationale,
        List<String> prioritizedLeadIds,
        List<String> deferredLeadIds) {
      this(outcome, artifactSha256, rationale, prioritizedLeadIds, deferredLeadIds, null);
    }
  }

  public record Receipt(UUID id, UUID cardId, long cardRevision, String outcome, String rationale,
      String artifactSha256, String artifactChecked, JsonNode envelope, Instant createdAt, Delivery delivery) {}

  /** What the other system did with the decision; null when it was not to be told. */
  public record Delivery(String state, String error) {}

  public InboxCard put(long owner, NewCard card) {
    cards.put(owner, card);
    return jdbc.queryForObject("select * from inbox_cards where owner_id = ? and source = ? and external_id = ?",
        this::card, owner, card.source(), card.externalId());
  }

  /** Newest first; {@code before} is the last card of the previous page. */
  public List<InboxCard> list(long owner, String state, UUID before, int limit) {
    return jdbc.query("""
        select c.* from inbox_cards c left join inbox_cards b on b.id = ? and b.owner_id = c.owner_id
        where c.owner_id = ? and c.state = ? and (b.id is null or (c.updated_at, c.id) < (b.updated_at, b.id))
        order by c.updated_at desc, c.id desc limit ?""",
        this::card, before, owner, state, Math.clamp(limit, 1, 100));
  }

  public InboxCard get(long owner, UUID id) {
    return find(owner, id, "");
  }

  public List<Receipt> receipts(long owner, UUID id) {
    get(owner, id);
    return jdbc.query(RECEIPTS + "r.card_id = ? order by r.card_revision desc",
        this::receipt, owner, id);
  }

  Receipt receipt(long owner, UUID receipt) {
    return jdbc.query(RECEIPTS + "r.id = ?", this::receipt, owner, receipt).getFirst();
  }

  /** Oldest first, for a system that fetches its decisions, such as audit-core. */
  public List<Map<String, Object>> receiptsOf(long owner, String source, UUID after, int limit) {
    return jdbc.query("""
        select r.id, r.envelope, r.outcome, r.artifact_sha256, r.created_at, c.external_id, c.kind from inbox_receipts r
        join inbox_cards c on c.id = r.card_id left join inbox_receipts a on a.id = ? and a.owner_id = r.owner_id
        where r.owner_id = ? and c.source = ? and (a.id is null or (r.created_at, r.id) > (a.created_at, a.id))
        order by r.created_at, r.id limit ?""", (row, index) -> Map.<String, Object>of("id", row.getObject("id", UUID.class),
            "externalId", row.getString("external_id"), "kind", row.getString("kind"), "outcome", row.getString("outcome"),
            "artifactSha256", row.getString("artifact_sha256"), "createdAt", row.getTimestamp("created_at").toInstant(),
            "envelope", read(row.getString("envelope"))), after, owner, source, Math.clamp(limit, 1, 200));
  }

  /**
   * Signs the reviewer's decision about the artifact they saw. Fails with {@code ArtifactDrift}
   * when the card, or the system behind it, holds anything else by now, and with 503 when that
   * system cannot be asked. Repeating a resolution returns its receipt.
   */
  public Receipt resolve(long owner, String actor, UUID id, Resolution wanted) {
    if (wanted.artifactSha256() == null) throw new InboxException(HttpStatus.BAD_REQUEST, "ArtifactDigestRequired");
    String submittedSha = normalizeSubmittedDigest(wanted.artifactSha256());
    InboxCard seen = get(owner, id);
    if (!outcomes(seen).contains(Objects.toString(wanted.outcome(), ""))) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidOutcome");
    String rationale = bindLeadPrioritization(seen, rationale(wanted.rationale()), wanted.prioritizedLeadIds(), wanted.deferredLeadIds());
    boolean hasChoraMissingParamsPayload =
        seen.payload() != null
            && (seen.payload().has("missing_parameters")
                || seen.payload().has("missingParameters")
                || seen.payload().has("unbound_keys")
                || seen.payload().has("unboundKeys"));
    ChoraMissingParamsCards.BoundParametersBundle choraBinding =
        (ChoraMissingParamsCards.KIND.equals(seen.kind())
                && "APPROVED".equals(wanted.outcome())
                && hasChoraMissingParamsPayload)
            ? ChoraMissingParamsCards.validateAndBindParameters(seen.payload(), wanted.parameterBindings())
            : null;
    var earlier = replay(owner, seen, wanted, submittedSha, rationale);
    if (earlier.isPresent()) return earlier.get();
    requireSame(seen, submittedSha);
    if (!signing.configured()) throw new InboxException(HttpStatus.SERVICE_UNAVAILABLE, "SigningNotConfigured");
    // Outside the transaction: the other system may take seconds, and must not hold the row lock.
    boolean asked = askUpstream(owner, seen);
    Receipt signed = transaction.execute(status -> {
      InboxCard card = find(owner, id, " for update");
      var concurrent = replay(owner, card, wanted, submittedSha, rationale);
      if (concurrent.isPresent()) return concurrent.get();
      requireSame(card, submittedSha);
      if (card.revision() != seen.revision()) throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
      UUID receipt = sign(owner, card, actor, wanted.outcome(), rationale, asked ? "upstream" : "card", choraBinding);
      if (asked && connectors.get(card.source()).takes(card.kind(), wanted.outcome())) {
        jdbc.update("insert into inbox_deliveries (receipt_id, owner_id) values (?, ?)", receipt, owner);
      }
      return receiptOf(owner, id, card.revision()).orElseThrow();
    });
    if (signed.delivery() == null || !signed.delivery().state().equals("PENDING")) return signed;
    // Tried at once so that the reviewer sees the result; InboxDeliveries repeats what fails.
    deliveries.deliver(signed.id());
    return receipt(owner, signed.id());
  }

  /**
   * The receipt of a decision about something Modulo holds itself, for {@link LocalReviews}. The caller has compared
   * the digest and carries the decision out in the same transaction. Empty without a signing key.
   */
  Optional<Receipt> record(long owner, String actor, NewCard decided, String outcome, String rationale) {
    if (!signing.configured()) return Optional.empty();
    return transaction.execute(status -> {
      InboxCard card = find(owner, put(owner, decided).id(), " for update");
      if (!card.state().equals("OPEN")) throw new InboxException(HttpStatus.CONFLICT, "CardAlreadyResolved");
      sign(owner, card, actor, outcome, rationale, "upstream", null);
      return receiptOf(owner, card.id(), card.revision());
    });
  }

  /** Within a transaction that holds the card. */
  private UUID sign(
      long owner,
      InboxCard card,
      String actor,
      String outcome,
      String rationale,
      String checked,
      ChoraMissingParamsCards.BoundParametersBundle choraBinding) {
    UUID receipt = UUID.randomUUID();
    String decidedAt = new DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(Instant.now());
    var envelope = new LinkedHashMap<String, Object>(
        signing.signoff(statement(receipt, card, actor, outcome, rationale, checked, decidedAt)));
    // ADR-0015 (BASANOS-249): Basanos finding triage cards also carry an Ed25519
    // modulo.approval.decision.v1 envelope pinned directly to card.artifactSha256() as evidenceDigest.
    if ("security_finding_triage".equals(card.kind())) {
      envelope.put(
          "approvalDecision",
          signing.signStatement(approvalDecisionStatement(receipt, card, actor, outcome, rationale, decidedAt)));
    } else if (DomainIAlphaReviewCards.KIND.equals(card.kind())) {
      // Domain I v3.0 (MEV-112): emit an Ed25519-signed modulo.approval.decision.v1 air-gap export
      // receipt pinned to card.artifactSha256() as evidenceDigest.
      Map<String, Object> decisionEnvelope =
          signing.signStatement(domainIApprovalDecisionStatement(receipt, card, actor, outcome, rationale, decidedAt));
      envelope.put("approvalDecision", decisionEnvelope);
      if ("APPROVED".equals(outcome)) {
        var airGapExport = new LinkedHashMap<String, Object>();
        airGapExport.put("schema", DomainIAlphaReviewCards.AIRGAP_EXPORT_RECEIPT_SCHEMA);
        airGapExport.put("exportAuthorized", true);
        airGapExport.put("boundary", "air_gapped_export");
        airGapExport.put("keylessResearchPlane", true);
        airGapExport.put("decisionId", receipt.toString());
        airGapExport.put("keyId", decisionEnvelope.get("keyId"));
        airGapExport.put("artifactSha256", card.artifactSha256());
        airGapExport.put("alphaSpecSha256", DomainIAlphaReviewCards.extractAlphaSpecSha256(card.payload()));
        airGapExport.put("choraWitnessRef", DomainIAlphaReviewCards.extractChoraWitnessRef(card.payload()));
        airGapExport.put("logosSafetyReceipt", DomainIAlphaReviewCards.extractLogosSafetyReceipt(card.payload()));
        airGapExport.put("decidedAt", decidedAt);
        envelope.put("airGapExport", airGapExport);
      }
    } else if (DomainIVSignoffCards.KIND.equals(card.kind())) {
      // Domain IV (MORPHE-117, SAB-HW-06): emit an Ed25519-signed modulo.approval.decision.v1
      // hardware sign-off receipt pinned to card.artifactSha256(), honoring pdk_nda_airgap TLP:RED lock.
      DomainIVSignoffCards.assertNdaPdkCustody(card.payload());
      Map<String, Object> decisionEnvelope =
          signing.signStatement(domainIVApprovalDecisionStatement(receipt, card, actor, outcome, rationale, decidedAt));
      envelope.put("approvalDecision", decisionEnvelope);
      var hwSignoff = new LinkedHashMap<String, Object>();
      boolean ndaLocked = DomainIVSignoffCards.isNdaPdkAirgap(card.payload());
      hwSignoff.put("schema", DomainIVSignoffCards.SCHEMA);
      hwSignoff.put("decisionId", receipt.toString());
      hwSignoff.put("keyId", decisionEnvelope.get("keyId"));
      hwSignoff.put("artifactSha256", card.artifactSha256());
      hwSignoff.put("custodyMode", DomainIVSignoffCards.resolveCustodyMode(card.payload()));
      hwSignoff.put("tlpCeiling", ndaLocked ? "TLP:RED" : "TLP:AMBER");
      hwSignoff.put("localOnlyCustody", ndaLocked);
      hwSignoff.put("decidedAt", decidedAt);
      envelope.put("hardwareSignoff", hwSignoff);
    } else if (ChoraMissingParamsCards.KIND.equals(card.kind())) {
      Map<String, Object> decisionEnvelope =
          signing.signStatement(choraMissingParamsDecisionStatement(receipt, card, actor, outcome, rationale, decidedAt));
      envelope.put("approvalDecision", decisionEnvelope);
      if (choraBinding != null) {
        envelope.put("choraParameterBinding", choraBinding);
      }
    }
    jdbc.update("insert into inbox_receipts (id, owner_id, card_id, card_revision, outcome, rationale, artifact_sha256, artifact_checked, envelope) "
        + "values (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)", receipt, owner, card.id(), card.revision(), outcome, rationale,
        card.artifactSha256(), checked, write(envelope));
    jdbc.update("update inbox_cards set state = 'RESOLVED', updated_at = clock_timestamp() where id = ? and owner_id = ?", card.id(), owner);
    if (events != null) {
      var connector = connectors.get(card.source());
      events.emit(owner, DomainEvents.GATE_RESOLVED, "receipt:" + receipt, Instant.now(), connector == null ? null : connector.cause(card),
          json.createObjectNode().put("receipt_id", receipt.toString()).put("source", card.source()).put("kind", card.kind())
              .put("external_id", card.externalId()).put("outcome", outcome).put("artifact_sha256", card.artifactSha256()));
    }
    return receipt;
  }

  /** What a person has to say about a decision, or a refusal. */
  static String rationale(String text) {
    String rationale = text == null ? "" : Normalizer.normalize(text, Normalizer.Form.NFC).strip();
    if (rationale.isEmpty() || rationale.length() > 2000) throw new InboxException(HttpStatus.BAD_REQUEST, "RationaleRequired");
    return rationale;
  }

  /** Everything that waits for a decision: cards, workflow approvals, proposals of agents and layout reviews. */
  public long waiting(long owner) {
    return jdbc.queryForObject("""
        select (select count(*) from inbox_cards where owner_id = ? and state = 'OPEN')
          + (select count(*) from approval_requests a where a.state = 'PENDING' and (a.owner_id = ? or (a.approver_id = ?
              and exists (select 1 from approval_grants g where g.blueprint_id = a.blueprint_id and g.owner_id = a.owner_id
                and g.approver_id = a.approver_id and g.enabled))))
          + (select count(*) from plugin_state where owner_id = ? and workspace_id = 'personal' and not deleted
              and value->>'status' = 'pending' and (namespace = 'agent-proposals'
                or namespace = 'layout-reviews' and value->'card'->>'schema' = 'chora.review-card-v1'
                or namespace = 'simulation-cards' and value->'card'->>'schema' = 'chora.sim-card-v1'))""",
        Long.class, owner, owner, owner, owner);
  }

  /** What may be decided about this card. */
  private static List<String> outcomes(InboxCard card) {
    var allowed = InboxCards.OUTCOMES.get(card.kind());
    var offered = card.payload().path("actions");
    if (!offered.isArray()) return allowed;
    var names = new HashSet<String>();
    offered.forEach(name -> names.add(name.asText()));
    return allowed.stream().filter(names::contains).toList();
  }

  private Optional<Receipt> replay(long owner, InboxCard card, Resolution wanted, String submittedSha, String rationale) {
    if (card.state().equals("OPEN")) return Optional.empty();
    if (card.state().equals("WITHDRAWN")) throw new InboxException(HttpStatus.CONFLICT, "CardWithdrawn");
    var receipt = receiptOf(owner, card.id(), card.revision()).orElseThrow();
    if (receipt.outcome().equals(wanted.outcome()) && receipt.artifactSha256().equals(submittedSha)
        && receipt.rationale().equals(rationale)) return Optional.of(receipt);
    throw new InboxException(HttpStatus.CONFLICT, "CardAlreadyResolved");
  }

  private static String normalizeSubmittedDigest(String raw) {
    String trimmed = raw.strip();
    return trimmed.startsWith("sha256:") ? trimmed.substring("sha256:".length()) : trimmed;
  }

  private static void requireSame(InboxCard card, String sha256) {
    if (!card.artifactSha256().equals(sha256)) {
      throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
    }
    JsonNode payloadDigest = card.payload() == null ? null : card.payload().path("artifact").path("sha256");
    if (payloadDigest != null && payloadDigest.isTextual() && !payloadDigest.asText().isBlank()) {
      String expectedFromPayload = normalizeSubmittedDigest(payloadDigest.asText());
      if (!expectedFromPayload.equals(card.artifactSha256()) || !expectedFromPayload.equals(sha256)) {
        throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
      }
    }
  }

  /**
   * Validates optional {@code p4} {@code --leads-only} cluster/lead selections and deterministically
   * binds them into the signed rationale so Ed25519 receipts commit to prioritized vs deferred leads.
   */
  private static String bindLeadPrioritization(
      InboxCard card, String baseRationale, List<String> prioritizedLeadIds, List<String> deferredLeadIds) {
    List<String> prioritized = cleanLeadIds(prioritizedLeadIds);
    List<String> deferred = cleanLeadIds(deferredLeadIds);
    if (prioritized.isEmpty() && deferred.isEmpty()) {
      return baseRationale;
    }
    var prioritizedSet = new LinkedHashSet<>(prioritized);
    for (String id : deferred) {
      if (prioritizedSet.contains(id)) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidLeadSelection");
      }
    }
    JsonNode clusters = card.payload() == null ? null : card.payload().path("clusters");
    if (clusters != null && clusters.isArray() && !clusters.isEmpty()) {
      var knownIds = new HashSet<String>();
      for (JsonNode cluster : clusters) {
        String clusterId = cluster.path("id").asText("").strip();
        if (!clusterId.isEmpty()) knownIds.add(clusterId);
        JsonNode candidates = cluster.path("candidates");
        if (candidates.isArray()) {
          for (JsonNode candidate : candidates) {
            String candidateId = candidate.path("id").asText("").strip();
            if (!candidateId.isEmpty()) knownIds.add(candidateId);
          }
        }
      }
      for (String id : prioritized) {
        if (!knownIds.contains(id)) throw new InboxException(HttpStatus.BAD_REQUEST, "UnknownLeadId");
      }
      for (String id : deferred) {
        if (!knownIds.contains(id)) throw new InboxException(HttpStatus.BAD_REQUEST, "UnknownLeadId");
      }
    }
    String tag =
        "[leads: prioritize="
            + String.join(",", prioritized)
            + "; defer="
            + String.join(",", deferred)
            + "]";
    if (baseRationale.contains(tag)) {
      return baseRationale;
    }
    String combined = Normalizer.normalize(baseRationale + " " + tag, Normalizer.Form.NFC);
    if (combined.length() > 2000) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "RationaleRequired");
    }
    return combined;
  }

  private static List<String> cleanLeadIds(List<String> raw) {
    if (raw == null || raw.isEmpty()) return List.of();
    var unique = new LinkedHashSet<String>();
    for (String item : raw) {
      if (item == null || item.isBlank()) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidLeadSelection");
      }
      unique.add(Normalizer.normalize(item.strip(), Normalizer.Form.NFC));
    }
    return List.copyOf(unique);
  }

  private boolean askUpstream(long owner, InboxCard card) {
    InboxConnector connector = connectors.get(card.source());
    if (connector == null) return false;
    Optional<NewCard> current;
    try {
      current = connector.current(card);
    } catch (RuntimeException unreachable) {
      log.warn("Card {} not resolved, {} could not confirm its artifact: {}", card.id(), card.source(), unreachable.toString());
      throw new InboxException(HttpStatus.SERVICE_UNAVAILABLE, "ArtifactUnverifiable");
    }
    if (current.isPresent() && current.get().artifactSha256().equals(card.artifactSha256())) return true;
    // The next look at the inbox shows what is there now.
    current.ifPresentOrElse(now -> cards.put(owner, now), () -> cards.withdraw(owner, card.source(), card.externalId()));
    throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
  }

  private static Map<String, String> statement(
      UUID receipt, InboxCard card, String actor, String outcome, String rationale, String checked, String decidedAt) {
    var fields = new LinkedHashMap<String, String>();
    fields.put("receipt_id", receipt.toString());
    fields.put("card_id", card.id().toString());
    fields.put("card_revision", Long.toString(card.revision()));
    fields.put("source", card.source());
    fields.put("kind", card.kind());
    fields.put("external_id", card.externalId());
    fields.put("artifact_sha256", card.artifactSha256());
    fields.put("artifact_checked", checked);
    fields.put("outcome", outcome);
    fields.put("principal", actor);
    fields.put("rationale", rationale);
    fields.put("decided_at", decidedAt);
    return fields;
  }

  /**
   * Builds the canonical {@code modulo.approval.decision.v1} statement fields for
   * {@code inbox.basanos_finding_triage} cards (`BASANOS-249`), binding {@code evidenceDigest}
   * strictly to {@code card.artifactSha256()}.
   */
  private static Map<String, String> approvalDecisionStatement(
      UUID receipt, InboxCard card, String actor, String outcome, String rationale, String decidedAt) {
    boolean leadsOnly = AuditCoreCards.isLeadsOnlyCard(card.payload());
    String checkpoint = leadsOnly ? "basanos_p4_leads_only" : "basanos_finding_triage";
    String engagement =
        card.payload() != null && card.payload().hasNonNull("engagement")
            ? card.payload().path("engagement").asText("").strip()
            : "";
    String runId = engagement.isEmpty() ? card.externalId() : engagement + ":" + card.externalId();
    var fields = new LinkedHashMap<String, String>();
    fields.put("decisionId", receipt.toString());
    fields.put("requestId", card.id().toString());
    fields.put("requestRevision", Long.toString(card.revision()));
    fields.put("runId", runId);
    fields.put("runAttempt", Long.toString(card.revision()));
    fields.put("nodeId", "inbox.basanos_finding_triage");
    fields.put("blueprintDigest", ApprovalService.hash("basanos:" + card.kind() + ":" + card.externalId()));
    fields.put("evidenceDigest", card.artifactSha256());
    fields.put("policyDigest", ApprovalService.hash("basanos-policy:" + checkpoint));
    fields.put("nonceDigest", ApprovalService.hash(receipt.toString()));
    fields.put("checkpoint", checkpoint);
    fields.put("actor", actor);
    fields.put("outcome", outcome);
    fields.put("comment", rationale);
    fields.put("commentDigest", ApprovalService.hash(rationale));
    fields.put("decidedAt", decidedAt);
    fields.put("idempotencyKey", "basanos-" + receipt);
    return fields;
  }

  /**
   * Builds the canonical {@code modulo.approval.decision.v1} statement fields for
   * {@code inbox.domain_i_alpha_review} cards (`MEV-112`), pinning {@code evidenceDigest}
   * strictly to {@code card.artifactSha256()} across the air-gapped export boundary.
   */
  private static Map<String, String> domainIApprovalDecisionStatement(
      UUID receipt, InboxCard card, String actor, String outcome, String rationale, String decidedAt) {
    String specId =
        card.payload() != null && card.payload().hasNonNull("specId")
            ? card.payload().path("specId").asText("").strip()
            : card.externalId();
    if (specId.isEmpty()) specId = card.externalId();
    var fields = new LinkedHashMap<String, String>();
    fields.put("decisionId", receipt.toString());
    fields.put("requestId", card.id().toString());
    fields.put("requestRevision", Long.toString(card.revision()));
    fields.put("runId", "domain-i:" + specId);
    fields.put("runAttempt", Long.toString(card.revision()));
    fields.put("nodeId", DomainIAlphaReviewCards.PLUGIN_ID);
    fields.put("blueprintDigest", ApprovalService.hash("domain-i:" + card.kind() + ":" + card.externalId()));
    fields.put("evidenceDigest", card.artifactSha256());
    fields.put("policyDigest", ApprovalService.hash("domain-i-policy:" + DomainIAlphaReviewCards.AIRGAP_EXPORT_CHECKPOINT));
    fields.put("nonceDigest", ApprovalService.hash(receipt.toString()));
    fields.put("checkpoint", DomainIAlphaReviewCards.AIRGAP_EXPORT_CHECKPOINT);
    fields.put("actor", actor);
    fields.put("outcome", outcome);
    fields.put("comment", rationale);
    fields.put("commentDigest", ApprovalService.hash(rationale));
    fields.put("decidedAt", decidedAt);
    fields.put("idempotencyKey", "domain-i-" + receipt);
    return fields;
  }

  /**
   * Builds the canonical {@code modulo.approval.decision.v1} statement fields for
   * {@code inbox.domain_iv_signoff} cards (`MORPHE-117`), pinning {@code evidenceDigest}
   * strictly to {@code card.artifactSha256()}.
   */
  private static Map<String, String> domainIVApprovalDecisionStatement(
      UUID receipt, InboxCard card, String actor, String outcome, String rationale, String decidedAt) {
    String capsuleId =
        card.payload() != null && card.payload().hasNonNull("capsuleId")
            ? card.payload().path("capsuleId").asText("").strip()
            : card.externalId();
    if (capsuleId.isEmpty()) capsuleId = card.externalId();
    var fields = new LinkedHashMap<String, String>();
    fields.put("decisionId", receipt.toString());
    fields.put("requestId", card.id().toString());
    fields.put("requestRevision", Long.toString(card.revision()));
    fields.put("runId", "domain-iv:" + capsuleId);
    fields.put("runAttempt", Long.toString(card.revision()));
    fields.put("nodeId", DomainIVSignoffCards.PLUGIN_ID);
    fields.put("blueprintDigest", ApprovalService.hash("domain-iv:" + card.kind() + ":" + card.externalId()));
    fields.put("evidenceDigest", card.artifactSha256());
    fields.put("policyDigest", ApprovalService.hash("domain-iv-policy:" + DomainIVSignoffCards.CHECKPOINT));
    fields.put("nonceDigest", ApprovalService.hash(receipt.toString()));
    fields.put("checkpoint", DomainIVSignoffCards.CHECKPOINT);
    fields.put("actor", actor);
    fields.put("outcome", outcome);
    fields.put("comment", rationale);
    fields.put("commentDigest", ApprovalService.hash(rationale));
    fields.put("decidedAt", decidedAt);
    fields.put("idempotencyKey", "domain-iv-" + receipt);
    return fields;
  }

  private static Map<String, String> choraMissingParamsDecisionStatement(
      UUID receipt, InboxCard card, String actor, String outcome, String rationale, String decidedAt) {
    String modelId =
        card.payload() != null && card.payload().hasNonNull("model_id")
            ? card.payload().path("model_id").asText("").strip()
            : card.externalId();
    if (modelId.isEmpty()) modelId = card.externalId();
    var fields = new LinkedHashMap<String, String>();
    fields.put("decisionId", receipt.toString());
    fields.put("requestId", card.id().toString());
    fields.put("requestRevision", Long.toString(card.revision()));
    fields.put("runId", "chora-params:" + modelId);
    fields.put("runAttempt", Long.toString(card.revision()));
    fields.put("nodeId", ChoraMissingParamsCards.PLUGIN_ID);
    fields.put("blueprintDigest", ApprovalService.hash("chora-params:" + card.kind() + ":" + card.externalId()));
    fields.put("evidenceDigest", card.artifactSha256());
    fields.put("policyDigest", ApprovalService.hash("chora-params-policy:" + ChoraMissingParamsCards.CHECKPOINT));
    fields.put("nonceDigest", ApprovalService.hash(receipt.toString()));
    fields.put("checkpoint", ChoraMissingParamsCards.CHECKPOINT);
    fields.put("actor", actor);
    fields.put("outcome", outcome);
    fields.put("comment", rationale);
    fields.put("commentDigest", ApprovalService.hash(rationale));
    fields.put("decidedAt", decidedAt);
    fields.put("idempotencyKey", "chora-params-" + receipt);
    return fields;
  }

  private InboxCard find(long owner, UUID id, String lock) {
    return jdbc.query("select * from inbox_cards where owner_id = ? and id = ?" + lock, this::card, owner, id)
        .stream().findFirst().orElseThrow(() -> new InboxException(HttpStatus.NOT_FOUND, "CardNotFound"));
  }

  private Optional<Receipt> receiptOf(long owner, UUID card, long revision) {
    return jdbc.query(RECEIPTS + "r.card_id = ? and r.card_revision = ?",
        this::receipt, owner, card, revision).stream().findFirst();
  }

  private InboxCard card(ResultSet row, int index) throws SQLException {
    return new InboxCard(row.getObject("id", UUID.class), row.getLong("owner_id"), row.getString("source"),
        row.getString("external_id"), row.getString("kind"), row.getString("title"), row.getString("summary"),
        row.getString("artifact_ref"), row.getString("artifact_sha256"), read(row.getString("payload")),
        row.getLong("revision"), row.getString("state"), row.getTimestamp("created_at").toInstant(),
        row.getTimestamp("updated_at").toInstant());
  }

  private Receipt receipt(ResultSet row, int index) throws SQLException {
    return new Receipt(row.getObject("id", UUID.class), row.getObject("card_id", UUID.class), row.getLong("card_revision"),
        row.getString("outcome"), row.getString("rationale"), row.getString("artifact_sha256"),
        row.getString("artifact_checked"), read(row.getString("envelope")), row.getTimestamp("created_at").toInstant(),
        row.getString("delivery_state") == null ? null : new Delivery(row.getString("delivery_state"), row.getString("delivery_error")));
  }

  private JsonNode read(String text) {
    try {
      return json.readTree(text);
    } catch (JsonProcessingException corrupt) {
      throw new IllegalStateException(corrupt);
    }
  }

  private String write(Object value) {
    try {
      return json.writeValueAsString(value);
    } catch (JsonProcessingException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
}
