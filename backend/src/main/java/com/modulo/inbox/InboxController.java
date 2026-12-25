package com.modulo.inbox;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.audit.AuditEventService;
import com.modulo.garden.BasanosDisclosureGuard;
import com.modulo.garden.BasanosDisclosureGuard.DisclosureExportRequest;
import com.modulo.garden.BasanosDisclosureGuard.DisclosureExportResult;
import com.modulo.garden.BasanosDisclosureGuard.TlpDisclosureException;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxService.Receipt;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/inbox")
public class InboxController {
  private static final Set<String> OFFERED = Set.of("audit-core", "morphe");
  private final InboxService inbox;
  private final AuditCoreCards audits;
  private final LocalReviews reviews;
  private final AuthenticatedUserService users;
  private final AuditEventService audit;
  private final BasanosDecisionVerifier decisionVerifier;
  private final BasanosDisclosureGuard disclosureGuard;
  private final DomainIAlphaReviewCards domainIAlphaReviews;
  private final DomainIVSignoffCards domainIVSignoffs;
  private final ChoraMissingParamsCards choraMissingParams;

  @Autowired
  public InboxController(
      InboxService inbox,
      AuditCoreCards audits,
      LocalReviews reviews,
      AuthenticatedUserService users,
      AuditEventService audit,
      BasanosDecisionVerifier decisionVerifier,
      BasanosDisclosureGuard disclosureGuard,
      DomainIAlphaReviewCards domainIAlphaReviews,
      DomainIVSignoffCards domainIVSignoffs,
      ChoraMissingParamsCards choraMissingParams) {
    this.inbox = inbox;
    this.audits = audits;
    this.reviews = reviews;
    this.users = users;
    this.audit = audit;
    this.decisionVerifier = decisionVerifier;
    this.disclosureGuard = disclosureGuard;
    this.domainIAlphaReviews = domainIAlphaReviews;
    this.domainIVSignoffs = domainIVSignoffs;
    this.choraMissingParams = choraMissingParams;
  }

  public InboxController(
      InboxService inbox,
      AuditCoreCards audits,
      LocalReviews reviews,
      AuthenticatedUserService users,
      AuditEventService audit,
      BasanosDecisionVerifier decisionVerifier,
      BasanosDisclosureGuard disclosureGuard,
      DomainIAlphaReviewCards domainIAlphaReviews,
      DomainIVSignoffCards domainIVSignoffs) {
    this(
        inbox,
        audits,
        reviews,
        users,
        audit,
        decisionVerifier,
        disclosureGuard,
        domainIAlphaReviews,
        domainIVSignoffs,
        new ChoraMissingParamsCards(inbox));
  }

  public InboxController(
      InboxService inbox,
      AuditCoreCards audits,
      LocalReviews reviews,
      AuthenticatedUserService users,
      AuditEventService audit,
      BasanosDecisionVerifier decisionVerifier,
      BasanosDisclosureGuard disclosureGuard,
      DomainIAlphaReviewCards domainIAlphaReviews) {
    this(
        inbox,
        audits,
        reviews,
        users,
        audit,
        decisionVerifier,
        disclosureGuard,
        domainIAlphaReviews,
        new DomainIVSignoffCards(inbox));
  }

  public InboxController(
      InboxService inbox,
      AuditCoreCards audits,
      LocalReviews reviews,
      AuthenticatedUserService users,
      AuditEventService audit,
      BasanosDecisionVerifier decisionVerifier,
      BasanosDisclosureGuard disclosureGuard) {
    this(
        inbox,
        audits,
        reviews,
        users,
        audit,
        decisionVerifier,
        disclosureGuard,
        new DomainIAlphaReviewCards(inbox),
        new DomainIVSignoffCards(inbox));
  }

  public InboxController(
      InboxService inbox,
      AuditCoreCards audits,
      LocalReviews reviews,
      AuthenticatedUserService users,
      AuditEventService audit) {
    this(
        inbox,
        audits,
        reviews,
        users,
        audit,
        new BasanosDecisionVerifier(new ObjectMapper()),
        new BasanosDisclosureGuard(),
        new DomainIAlphaReviewCards(inbox),
        new DomainIVSignoffCards(inbox));
  }

  public record VerifyBasanosReceiptRequest(
      JsonNode envelope,
      @JsonAlias("artifact_sha256") String artifactSha256,
      @JsonAlias("card_id") UUID cardId,
      @JsonAlias("trusted_key_id") String trustedKeyId) {}

  public record VerifiedAirGapExportReceipt(
      String format,
      String decisionId,
      String keyId,
      String actor,
      String outcome,
      String artifactSha256,
      String checkpoint,
      String rationale,
      String decidedAt,
      boolean exportAuthorized) {}

  @GetMapping("/cards")
  public Map<String, Object> list(@RequestParam(defaultValue = "OPEN") String state,
      @RequestParam(required = false) UUID before, @RequestParam(defaultValue = "50") int limit) {
    if (!Set.of("OPEN", "RESOLVED", "WITHDRAWN").contains(state)) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidState");
    return Map.of("cards", inbox.list(users.requireUserId(), state, before, limit), "outcomes", InboxCards.OUTCOMES);
  }

  /**
   * For tools that act for the user. Cards of Noesis, Metron and Praxis come only from their connectors:
   * a decision about them is carried out with Modulo's own credentials.
   */
  @PutMapping("/cards")
  public InboxCard put(@RequestBody NewCard card) {
    if (card.source() == null || !OFFERED.contains(card.source())) throw new InboxException(HttpStatus.FORBIDDEN, "CardSourceReserved");
    return inbox.put(users.requireUserId(), card);
  }

  /** The {@code reviewer-cards.json} of audit-core, all cards of one engagement (p7 or p4 --leads-only). */
  @PostMapping("/audit-core")
  public Map<String, Object> importAudit(@RequestBody JsonNode file) {
    return Map.of("cards", audits.take(users.requireUserId(), file));
  }

  /** ADR-0015 (`BASANOS-235`): imports a {@code p4} {@code --leads-only} clustered {@code exploit-candidates.json} checkpoint. */
  @PostMapping("/basanos/leads")
  public Map<String, Object> importBasanosLeads(@RequestBody JsonNode file) {
    return Map.of("cards", audits.takeLeadsCheckpoint(users.requireUserId(), file));
  }

  /**
   * ADR-0015 (`BASANOS-249`): verifies Ed25519 signature integrity ({@code modulo.approval.decision.v1} /
   * {@code modulo.signoff-v1}) and {@code artifact_sha256} binding against a target finding digest
   * or owned Inbox card, failing closed with HTTP {@code 409 ArtifactDrift} on digest tampering/drift.
   */
  @PostMapping("/basanos/verify-receipt")
  public BasanosDecisionVerifier.VerifiedDecision verifyBasanosReceipt(@RequestBody VerifyBasanosReceiptRequest request) {
    if (request == null) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    String expectedSha = request.artifactSha256();
    if (request.cardId() != null) {
      InboxCard card = inbox.get(users.requireUserId(), request.cardId());
      if (expectedSha != null && !expectedSha.isBlank()) {
        String cleanExpected = BasanosDecisionVerifier.stripShaPrefix(expectedSha);
        if (!card.artifactSha256().equals(cleanExpected)) {
          throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
        }
      }
      expectedSha = card.artifactSha256();
    }
    return decisionVerifier.verifyBasanosReceipt(request.envelope(), expectedSha, request.trustedKeyId());
  }

  /**
   * ADR-0015 (`BASANOS-250`): TLP-capped disclosure export gate for Basanos findings. Strictly blocks
   * {@code TLP:RED} findings from {@code TLP:GREEN} / {@code TLP:CLEAR} (and all outbound) feeds.
   */
  @PostMapping("/basanos/disclosures/export")
  public DisclosureExportResult exportBasanosDisclosure(@RequestBody DisclosureExportRequest request) {
    users.requireUserId();
    return disclosureGuard.export(request);
  }

  /**
   * Domain I v3.0 (`MEV-112`): imports and validates an {@code aristoteles.mev.alpha_review/v1}
   * keyless alpha-promotion bundle routed to {@code modulo://inbox/domain_i_alpha_review},
   * enforcing the fail-closed Keyless Custody Guard.
   */
  @PostMapping("/domain-i/alpha-review")
  public InboxCard importDomainIAlphaReview(@RequestBody JsonNode bundle) {
    return domainIAlphaReviews.take(users.requireUserId(), bundle);
  }

  /**
   * Domain I v3.0 (`MEV-112`): verifies an Ed25519-signed {@code modulo.approval.decision.v1}
   * (or {@code modulo.signoff-v1} carrying {@code approvalDecision}) air-gap export receipt
   * pinned to {@code artifact_sha256}, rejecting tampered/drifted {@code artifact_sha256} with
   * HTTP {@code 409 ArtifactDrift}.
   */
  @PostMapping("/domain-i/verify-receipt")
  public VerifiedAirGapExportReceipt verifyDomainIAirGapReceipt(@RequestBody VerifyBasanosReceiptRequest request) {
    if (request == null) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDecisionEnvelope");
    String expectedSha = request.artifactSha256();
    if (request.cardId() != null) {
      InboxCard card = inbox.get(users.requireUserId(), request.cardId());
      if (!DomainIAlphaReviewCards.KIND.equals(card.kind())) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIAlphaReview");
      }
      if (expectedSha != null && !expectedSha.isBlank()) {
        String cleanExpected = BasanosDecisionVerifier.stripShaPrefix(expectedSha);
        if (!card.artifactSha256().equals(cleanExpected)) {
          throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
        }
      }
      expectedSha = card.artifactSha256();
    }
    BasanosDecisionVerifier.VerifiedDecision verified =
        decisionVerifier.verifyBasanosReceipt(request.envelope(), expectedSha, request.trustedKeyId());
    if (!DomainIAlphaReviewCards.AIRGAP_EXPORT_CHECKPOINT.equals(verified.checkpoint())
        && !DomainIAlphaReviewCards.KIND.equals(verified.checkpoint())) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "UnsupportedDecisionFormat");
    }
    return new VerifiedAirGapExportReceipt(
        verified.format(),
        verified.decisionId(),
        verified.keyId(),
        verified.actor(),
        verified.outcome(),
        verified.artifactSha256(),
        verified.checkpoint(),
        verified.rationale(),
        verified.decidedAt(),
        "APPROVED".equals(verified.outcome()));
  }

  public record DomainIVExportRequest(
      @JsonAlias("card_id") UUID cardId,
      @JsonAlias("target_tlp") String targetTlp,
      @JsonAlias("external_channel") boolean externalChannel) {}

  /**
   * Domain IV (`MORPHE-117`, `SAB-HW-06`): imports and validates an
   * {@code aristoteles.morphe.signoff_receipt-v1} hardware sign-off card, locking
   * {@code pdk_nda_airgap} payloads to {@code TLP:RED} local-only custody.
   */
  @PostMapping("/domain-iv/signoff")
  public InboxCard importDomainIVSignoff(@RequestBody JsonNode receipt) {
    return domainIVSignoffs.take(users.requireUserId(), receipt);
  }

  /**
   * Domain IV (`SAB-HW-06`): enforces {@code pdk_nda_airgap} {@code TLP:RED} local-only custody,
   * rejecting any {@code TLP:AMBER} / {@code TLP:GREEN} / {@code TLP:CLEAR} or external export with
   * HTTP {@code 403 NdaPdkCustodyViolation}.
   */
  @PostMapping("/domain-iv/signoff/export")
  public Map<String, Object> exportDomainIVSignoff(@RequestBody DomainIVExportRequest request) {
    if (request == null || request.cardId() == null) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    InboxCard card = inbox.get(users.requireUserId(), request.cardId());
    if (!DomainIVSignoffCards.KIND.equals(card.kind())) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidDomainIVSignoff");
    }
    DomainIVSignoffCards.assertExportAllowed(card.payload(), request.targetTlp(), request.externalChannel());
    return Map.of(
        "cardId", card.id(),
        "custodyMode", DomainIVSignoffCards.resolveCustodyMode(card.payload()),
        "targetTlp", Objects.toString(request.targetTlp(), "TLP:RED"),
        "exportAllowed", true);
  }

  public record ChoraBindParametersRequest(
      @JsonAlias("parameter_bindings") List<ChoraMissingParamsCards.ParameterBinding> parameterBindings) {}

  /**
   * ADR-0017 ({@code MODULO-230}, {@code CHORA-INV-03}): imports a Chora {@code needs_parameters}
   * template into Hub 2 Inbox as an {@code inbox.chora_missing_params} card.
   */
  @PostMapping("/chora/missing-params")
  public InboxCard importChoraMissingParams(@RequestBody JsonNode payload) {
    return choraMissingParams.take(users.requireUserId(), payload);
  }

  /**
   * ADR-0017 ({@code MODULO-230}, {@code CHORA-INV-03}): validates and binds missing constants
   * with explicit {@code source_kind} provenance, rejecting {@code unbound} or disallowed
   * {@code caller_assumed} bindings fail-closed.
   */
  @PostMapping("/chora/missing-params/{id}/bind")
  public ChoraMissingParamsCards.BoundParametersBundle bindChoraMissingParams(
      @PathVariable UUID id, @RequestBody ChoraBindParametersRequest request) {
    InboxCard card = inbox.get(users.requireUserId(), id);
    if (!ChoraMissingParamsCards.KIND.equals(card.kind())) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidChoraMissingParams");
    }
    return ChoraMissingParamsCards.validateAndBindParameters(
        card.payload(), request == null ? List.of() : request.parameterBindings());
  }

  /** Signed decisions for a system that fetches them; {@code after} is the last one it has. */
  @GetMapping("/receipts")
  public List<Map<String, Object>> receiptsOf(@RequestParam String source, @RequestParam(required = false) UUID after,
      @RequestParam(defaultValue = "100") int limit) {
    return inbox.receiptsOf(users.requireUserId(), source, after, limit);
  }

  /** The number at the inbox, without the captures, which a client counts itself. */
  @GetMapping("/count")
  public Map<String, Long> count() {
    return Map.of("waiting", inbox.waiting(users.requireUserId()));
  }

  /** What agents proposed, and layouts to compare. */
  @GetMapping("/reviews")
  public Map<String, Object> reviews() {
    return Map.of("reviews", reviews.open());
  }

  @PostMapping("/reviews/{kind}/{id}/resolution")
  public LocalReviews.Decided review(@PathVariable String kind, @PathVariable String id, @RequestBody Resolution resolution) {
    User user = users.requireUser();
    var decided = reviews.resolve(user.getId(), actor(user), kind, id, resolution);
    audit.record("INBOX_CARD_RESOLVED", null, null, null, resolution.outcome(), null, kind + "=" + id
        + " receipt=" + (decided.receipt() == null ? "unsigned" : decided.receipt().id()) + " artifact=" + resolution.artifactSha256());
    return decided;
  }

  @GetMapping("/cards/{id}")
  public InboxCard get(@PathVariable UUID id) {
    return inbox.get(users.requireUserId(), id);
  }

  @GetMapping("/cards/{id}/receipts")
  public List<Receipt> receipts(@PathVariable UUID id) {
    return inbox.receipts(users.requireUserId(), id);
  }

  @PostMapping("/cards/{id}/resolution")
  public Receipt resolve(@PathVariable UUID id, @RequestBody Resolution resolution) {
    User user = users.requireUser();
    Receipt receipt = inbox.resolve(user.getId(), actor(user), id, resolution);
    audit.record("INBOX_CARD_RESOLVED", null, null, null, receipt.outcome(), null,
        "card=" + id + " receipt=" + receipt.id() + " artifact=" + receipt.artifactSha256());
    return receipt;
  }

  /** Whoever checks a receipt elsewhere knows the sign-in provider's subject, not Modulo's user ids. */
  private String actor(User user) {
    String issuer = user.getJwtIssuer() != null && !user.getJwtIssuer().isBlank() ? user.getJwtIssuer() : users.trustedIssuer();
    return user.getOidcSubject() == null ? "modulo|" + user.getId() : issuer + "|" + user.getOidcSubject();
  }

  @ExceptionHandler(InboxException.class)
  ResponseEntity<Map<String, String>> refused(InboxException refusal) {
    return ResponseEntity.status(refusal.getStatusCode()).body(Map.of("code", refusal.getReason()));
  }

  @ExceptionHandler(TlpDisclosureException.class)
  ResponseEntity<Map<String, Object>> tlpRefused(TlpDisclosureException refusal) {
    return ResponseEntity.status(refusal.getStatusCode())
        .body(Map.of("code", Objects.toString(refusal.getReason(), "TlpCeilingViolation"), "blocked", refusal.blocked()));
  }
}
