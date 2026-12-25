package com.modulo.life;

import com.fasterxml.jackson.annotation.JsonAlias;
import com.fasterxml.jackson.annotation.JsonProperty;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Comparator;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0019 ({@code MODULO-204}, {@code MODULO-205}, {@code MODULO-206}, {@code MODULO-207})
 * Domain VI Personal Life OS services:
 * <ul>
 *   <li><b>{@code MODULO-204}:</b> Read-only bitemporal {@code CHORAVP1} belief time-travel diff
 *       comparing {@code (valid_time, tx_time)} snapshots.</li>
 *   <li><b>{@code MODULO-205} ({@code /distill-session}):</b> Custody-preserving takeaway,
 *       decision, FSRS card, and KG edge extractor requiring SHA-256 provenance spans and enforcing
 *       {@link PersonalVaultCustodyGuard} ({@code SAB-LIFE-02}).</li>
 *   <li><b>{@code MODULO-206} ({@code /vault-review}):</b> Local-only {@code personal_vault}
 *       ({@code TLP:RED}) helpers for {@code life.journal}, {@code life.ledger} (double-entry
 *       zero-sum check), and {@code knowledge.spaced_review} (FSRS-6 daily review cap
 *       {@code <= 20 min}).</li>
 *   <li><b>{@code MODULO-207}:</b> Trajectory &amp; System Health Dashboard snapshot combining
 *       ADR-0014 {@code scorecard.json}, {@code heavy_solver.flock} contention, and active domain
 *       queues.</li>
 * </ul>
 */
@Service
public class LifeOsService {

  public static final int MAX_DAILY_FSRS_REVIEW_MINUTES = 20;
  private static final Pattern SHA256_SPAN = Pattern.compile("^(?:sha256:)?[0-9a-f]{64}$");

  private final PersonalVaultCustodyGuard custodyGuard;
  private final Map<Long, List<JournalEntry>> journalStore = new ConcurrentHashMap<>();
  private final Map<Long, List<LedgerTransaction>> ledgerStore = new ConcurrentHashMap<>();

  public LifeOsService(PersonalVaultCustodyGuard custodyGuard) {
    this.custodyGuard = custodyGuard;
  }

  public LifeOsService() {
    this(new PersonalVaultCustodyGuard());
  }

  // ---- MODULO-205: /distill-session ----

  public record SourceSpan(
      @JsonAlias("source_ref") String sourceRef,
      @JsonAlias("sha256") String sha256,
      String claim) {}

  public record DistillSessionRequest(
      @JsonAlias("session_id") String sessionId,
      @JsonAlias("custody_tier") String custodyTier,
      @JsonAlias("model_provider") String modelProvider,
      @JsonAlias("local_model") boolean localModel,
      List<SourceSpan> spans) {}

  public record DistilledItem(
      String id,
      String kind,
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("tlp_ceiling") String tlpCeiling,
      @JsonProperty("source_ref") String sourceRef,
      @JsonProperty("span_sha256") String spanSha256,
      String statement) {}

  public record DistillSessionResult(
      @JsonProperty("session_id") String sessionId,
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("tlp_ceiling") String tlpCeiling,
      @JsonProperty("egress_mode") String egressMode,
      List<DistilledItem> takeaways,
      @JsonProperty("review_cards") List<DistilledItem> reviewCards,
      @JsonProperty("kg_edges") List<DistilledItem> kgEdges) {}

  /**
   * {@code MODULO-205} ({@code /distill-session}): enforces {@code SAB-LIFE-02} before extraction,
   * validates SHA-256 provenance spans on every claim, and preserves the exact source
   * {@code custody_tier} verbatim on all emitted takeaways, review cards, and bitemporal KG edges.
   */
  public DistillSessionResult distillSession(DistillSessionRequest request) {
    if (request == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidDistillSessionRequest");
    }
    PersonalVaultCustodyGuard.EgressPolicyDecision egress =
        custodyGuard.assertLlmEgressAllowed(
            request.custodyTier(), "/distill-session", request.modelProvider(), request.localModel());

    List<SourceSpan> spans = request.spans() == null ? List.of() : request.spans();
    if (spans.isEmpty()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "DistillSpansRequired");
    }

    List<DistilledItem> takeaways = new ArrayList<>();
    List<DistilledItem> reviewCards = new ArrayList<>();
    List<DistilledItem> kgEdges = new ArrayList<>();

    int idx = 0;
    for (SourceSpan span : spans) {
      idx++;
      if (span == null
          || span.sha256() == null
          || !SHA256_SPAN.matcher(span.sha256().strip().toLowerCase(Locale.ROOT)).matches()
          || span.claim() == null
          || span.claim().isBlank()) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "MissingProvenanceSha256Span");
      }
      String cleanSha = span.sha256().strip().toLowerCase(Locale.ROOT);
      String normalizedSha = cleanSha.startsWith("sha256:") ? cleanSha : "sha256:" + cleanSha;
      String ref =
          (span.sourceRef() == null || span.sourceRef().isBlank())
              ? "session:" + request.sessionId() + "#span-" + idx
              : span.sourceRef().strip();

      takeaways.add(
          new DistilledItem(
              "takeaway-" + idx,
              "takeaway",
              egress.custodyTier(),
              egress.tlpCeiling(),
              ref,
              normalizedSha,
              span.claim().strip()));
      reviewCards.add(
          new DistilledItem(
              "fsrs-" + idx,
              "fsrs_card",
              egress.custodyTier(),
              egress.tlpCeiling(),
              ref,
              normalizedSha,
              "Recall & verify: " + span.claim().strip()));
      kgEdges.add(
          new DistilledItem(
              "edge-" + idx,
              "bitemporal_kg_edge",
              egress.custodyTier(),
              egress.tlpCeiling(),
              ref,
              normalizedSha,
              span.claim().strip()));
    }

    return new DistillSessionResult(
        request.sessionId() == null ? "session-unknown" : request.sessionId().strip(),
        egress.custodyTier(),
        egress.tlpCeiling(),
        egress.reason(),
        List.copyOf(takeaways),
        List.copyOf(reviewCards),
        List.copyOf(kgEdges));
  }

  // ---- MODULO-206: life.journal, life.ledger, knowledge.spaced_review & /vault-review ----

  public record JournalEntry(
      String id,
      long ownerId,
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("tlp_ceiling") String tlpCeiling,
      String date,
      String title,
      String body,
      Instant recordedAt) {}

  public record LedgerPosting(String account, BigDecimal amount, String commodity) {}

  public record LedgerTransaction(
      String id,
      long ownerId,
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("tlp_ceiling") String tlpCeiling,
      String date,
      String narration,
      List<LedgerPosting> postings) {}

  public record FsrsCard(
      @JsonAlias("card_id") String cardId,
      String prompt,
      double stabilityDays,
      double difficulty,
      @JsonAlias("estimated_minutes") double estimatedMinutes,
      @JsonAlias("retrievability") double retrievability) {}

  public record SpacedReviewSchedule(
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("daily_cap_minutes") int dailyCapMinutes,
      @JsonProperty("scheduled_minutes") double scheduledMinutes,
      @JsonProperty("scheduled_cards") List<FsrsCard> scheduledCards,
      @JsonProperty("deferred_cards") List<FsrsCard> deferredCards) {}

  public record VaultReviewRequest(
      @JsonAlias("custody_tier") String custodyTier,
      @JsonAlias("model_provider") String modelProvider,
      @JsonAlias("local_model") boolean localModel,
      @JsonAlias("daily_review_cap_minutes") Integer dailyReviewCapMinutes,
      @JsonAlias("due_cards") List<FsrsCard> dueCards) {}

  public record VaultReviewResult(
      @JsonProperty("custody_tier") String custodyTier,
      @JsonProperty("tlp_ceiling") String tlpCeiling,
      @JsonProperty("egress_mode") String egressMode,
      @JsonProperty("journal_entries_count") int journalEntriesCount,
      @JsonProperty("ledger_transactions_count") int ledgerTransactionsCount,
      @JsonProperty("spaced_review") SpacedReviewSchedule spacedReview) {}

  public JournalEntry recordJournalEntry(long ownerId, String date, String title, String body) {
    if (ownerId <= 0 || title == null || title.isBlank()) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidJournalEntry");
    }
    JournalEntry entry =
        new JournalEntry(
            UUID.randomUUID().toString(),
            ownerId,
            PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
            "TLP:RED",
            date == null ? Instant.now().toString().substring(0, 10) : date.strip(),
            title.strip(),
            body == null ? "" : body.strip(),
            Instant.now());
    journalStore.computeIfAbsent(ownerId, k -> new ArrayList<>()).add(entry);
    return entry;
  }

  public List<JournalEntry> readJournalEntries(long sessionOwnerId, String sessionTier, long targetOwnerId) {
    custodyGuard.assertCrossTierReadAllowed(
        sessionTier, PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT, sessionOwnerId, targetOwnerId);
    return List.copyOf(journalStore.getOrDefault(targetOwnerId, List.of()));
  }

  /** Double-entry local {@code personal_vault} ledger transaction (every commodity must sum to 0). */
  public LedgerTransaction recordLedgerTransaction(
      long ownerId, String date, String narration, List<LedgerPosting> postings) {
    if (ownerId <= 0 || postings == null || postings.size() < 2) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidLedgerTransaction");
    }
    Map<String, BigDecimal> sumsByCommodity = new LinkedHashMap<>();
    for (LedgerPosting p : postings) {
      if (p == null || p.account() == null || p.account().isBlank() || p.amount() == null || p.commodity() == null || p.commodity().isBlank()) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidLedgerPosting");
      }
      sumsByCommodity.merge(p.commodity().trim().toUpperCase(Locale.ROOT), p.amount(), BigDecimal::add);
    }
    for (Map.Entry<String, BigDecimal> sum : sumsByCommodity.entrySet()) {
      if (sum.getValue().compareTo(BigDecimal.ZERO) != 0) {
        throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "UnbalancedLedgerTransaction");
      }
    }
    LedgerTransaction tx =
        new LedgerTransaction(
            UUID.randomUUID().toString(),
            ownerId,
            PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
            "TLP:RED",
            date == null ? Instant.now().toString().substring(0, 10) : date.strip(),
            narration == null ? "" : narration.strip(),
            List.copyOf(postings));
    ledgerStore.computeIfAbsent(ownerId, k -> new ArrayList<>()).add(tx);
    return tx;
  }

  /**
   * {@code MODULO-206} FSRS-6 spaced-review scheduler prioritizing lowest retrievability cards
   * while strictly capping total review time to {@code <= 20 min}.
   */
  public SpacedReviewSchedule scheduleSpacedReview(List<FsrsCard> dueCards, Integer requestedCapMinutes) {
    int cap =
        requestedCapMinutes == null
            ? MAX_DAILY_FSRS_REVIEW_MINUTES
            : Math.min(Math.max(1, requestedCapMinutes), MAX_DAILY_FSRS_REVIEW_MINUTES);
    List<FsrsCard> sorted = new ArrayList<>(dueCards == null ? List.of() : dueCards);
    sorted.sort(Comparator.comparingDouble(FsrsCard::retrievability));

    List<FsrsCard> scheduled = new ArrayList<>();
    List<FsrsCard> deferred = new ArrayList<>();
    double usedMinutes = 0.0;

    for (FsrsCard card : sorted) {
      if (card == null || card.estimatedMinutes() <= 0) continue;
      if (usedMinutes + card.estimatedMinutes() <= cap + 1e-9) {
        scheduled.add(card);
        usedMinutes += card.estimatedMinutes();
      } else {
        deferred.add(card);
      }
    }
    return new SpacedReviewSchedule(
        PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT,
        cap,
        Math.round(usedMinutes * 100.0) / 100.0,
        List.copyOf(scheduled),
        List.copyOf(deferred));
  }

  /** {@code /vault-review} local-only weekly retrospective enforcing {@code SAB-LIFE-02}. */
  public VaultReviewResult runVaultReview(long ownerId, VaultReviewRequest request) {
    if (request == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidVaultReviewRequest");
    }
    String tier =
        (request.custodyTier() == null || request.custodyTier().isBlank())
            ? PersonalVaultCustodyGuard.TIER_PERSONAL_VAULT
            : request.custodyTier();
    PersonalVaultCustodyGuard.EgressPolicyDecision egress =
        custodyGuard.assertLlmEgressAllowed(
            tier, "/vault-review", request.modelProvider(), request.localModel());

    SpacedReviewSchedule reviewSchedule =
        scheduleSpacedReview(request.dueCards(), request.dailyReviewCapMinutes());
    return new VaultReviewResult(
        egress.custodyTier(),
        egress.tlpCeiling(),
        egress.reason(),
        journalStore.getOrDefault(ownerId, List.of()).size(),
        ledgerStore.getOrDefault(ownerId, List.of()).size(),
        reviewSchedule);
  }

  // ---- MODULO-204: Read-only bitemporal CHORAVP1 belief time-travel diff ----

  public record BitemporalEdge(
      @JsonAlias("edge_id") String edgeId,
      String subject,
      String predicate,
      String object,
      double confidence,
      @JsonAlias("valid_from") Instant validFrom,
      @JsonAlias("valid_to") Instant validTo,
      @JsonAlias("tx_from") Instant txFrom,
      @JsonAlias("tx_to") Instant txTo) {}

  public record BitemporalDiffRequest(
      @JsonAlias("valid_time_a") Instant validTimeA,
      @JsonAlias("tx_time_a") Instant txTimeA,
      @JsonAlias("valid_time_b") Instant validTimeB,
      @JsonAlias("tx_time_b") Instant txTimeB,
      List<BitemporalEdge> edges) {}

  public record ConfidenceDelta(
      @JsonProperty("edge_id") String edgeId,
      double before,
      double after) {}

  public record BitemporalDiffResult(
      @JsonProperty("projector_role") String projectorRole,
      @JsonProperty("read_only") boolean readOnly,
      @JsonProperty("added_edges") List<BitemporalEdge> addedEdges,
      @JsonProperty("retracted_edges") List<BitemporalEdge> retractedEdges,
      @JsonProperty("confidence_deltas") List<ConfidenceDelta> confidenceDeltas) {}

  public BitemporalDiffResult computeChoraBitemporalDiff(BitemporalDiffRequest request) {
    if (request == null
        || request.validTimeA() == null
        || request.txTimeA() == null
        || request.validTimeB() == null
        || request.txTimeB() == null) {
      throw new ResponseStatusException(HttpStatus.BAD_REQUEST, "InvalidBitemporalDiffRequest");
    }
    List<BitemporalEdge> edges = request.edges() == null ? List.of() : request.edges();
    Map<String, BitemporalEdge> sliceA = activeSlice(edges, request.validTimeA(), request.txTimeA());
    Map<String, BitemporalEdge> sliceB = activeSlice(edges, request.validTimeB(), request.txTimeB());

    List<BitemporalEdge> added = new ArrayList<>();
    List<BitemporalEdge> retracted = new ArrayList<>();
    List<ConfidenceDelta> deltas = new ArrayList<>();

    for (Map.Entry<String, BitemporalEdge> e : sliceB.entrySet()) {
      if (!sliceA.containsKey(e.getKey())) {
        added.add(e.getValue());
      } else {
        double before = sliceA.get(e.getKey()).confidence();
        double after = e.getValue().confidence();
        if (Math.abs(before - after) > 1e-6) {
          deltas.add(new ConfidenceDelta(e.getKey(), before, after));
        }
      }
    }
    for (Map.Entry<String, BitemporalEdge> e : sliceA.entrySet()) {
      if (!sliceB.containsKey(e.getKey())) {
        retracted.add(e.getValue());
      }
    }

    return new BitemporalDiffResult(
        "stateless_projector", true, List.copyOf(added), List.copyOf(retracted), List.copyOf(deltas));
  }

  private static Map<String, BitemporalEdge> activeSlice(
      List<BitemporalEdge> edges, Instant validAt, Instant txAt) {
    Map<String, BitemporalEdge> result = new LinkedHashMap<>();
    for (BitemporalEdge edge : edges) {
      if (edge == null || edge.edgeId() == null) continue;
      boolean validActive =
          (edge.validFrom() == null || !validAt.isBefore(edge.validFrom()))
              && (edge.validTo() == null || validAt.isBefore(edge.validTo()));
      boolean txActive =
          (edge.txFrom() == null || !txAt.isBefore(edge.txFrom()))
              && (edge.txTo() == null || txAt.isBefore(edge.txTo()));
      if (validActive && txActive) {
        result.put(edge.edgeId(), edge);
      }
    }
    return result;
  }

  // ---- MODULO-207: Trajectory & System Health Dashboard Snapshot ----

  public record OikosSliceTelemetry(
      String slice,
      @JsonProperty("memory_used_mib") int memoryUsedMib,
      @JsonProperty("memory_max_mib") int memoryMaxMib,
      @JsonProperty("psi_some_avg10") double psiSomeAvg10) {}

  public record FlockContentionTelemetry(
      @JsonProperty("flock_path") String flockPath,
      @JsonProperty("active_holder") String activeHolder,
      @JsonProperty("queued_waiters") int queuedWaiters,
      @JsonProperty("wait_p50_ms") long waitP50Ms,
      @JsonProperty("wait_p99_ms") long waitP99Ms) {}

  public record DomainQueueSummary(
      String domain,
      @JsonProperty("pending_signoffs") int pendingSignoffs,
      @JsonProperty("blocked_praxis_graphs") int blockedPraxisGraphs) {}

  public record SystemHealthSnapshot(
      String schema,
      @JsonProperty("generated_at") Instant generatedAt,
      @JsonProperty("host_profile") String hostProfile,
      @JsonProperty("zero_content_enforced") boolean zeroContentEnforced,
      @JsonProperty("prefix_cache_hit_ratio") double prefixCacheHitRatio,
      @JsonProperty("tool_spill_count") int toolSpillCount,
      @JsonProperty("otlp_schema_violation_count") int otlpSchemaViolationCount,
      @JsonProperty("flock_contention") FlockContentionTelemetry flockContention,
      List<OikosSliceTelemetry> slices,
      @JsonProperty("domain_queues") List<DomainQueueSummary> domainQueues) {}

  public SystemHealthSnapshot defaultSystemHealthSnapshot(long openInboxCards) {
    return new SystemHealthSnapshot(
        "aristoteles.oikos.system_health-v1",
        Instant.now(),
        "oikos_compact_16gb_noswap",
        true,
        0.91,
        0,
        0,
        new FlockContentionTelemetry("/run/oikos/locks/heavy_solver.flock", "idle", 0, 12, 84),
        List.of(
            new OikosSliceTelemetry("oikos-core.slice", 620, 1536, 0.0),
            new OikosSliceTelemetry("modulo-plane.slice", 1940, 3584, 0.01),
            new OikosSliceTelemetry("praxis-cells.slice", 1280, 5120, 0.02),
            new OikosSliceTelemetry("oikos-solvers.slice", 0, 5120, 0.0)),
        List.of(
            new DomainQueueSummary("Domain I: Security & MEV", 0, 0),
            new DomainQueueSummary("Domain II: Software & Formal", 0, 0),
            new DomainQueueSummary("Domain III: Epistemic Research", 0, 0),
            new DomainQueueSummary("Domain IV: Hardware & EDA", 0, 0),
            new DomainQueueSummary("Domain V: Oikos Ops", 0, 0),
            new DomainQueueSummary("Domain VI: Modulo Life OS", (int) Math.min(Integer.MAX_VALUE, openInboxCards), 0)));
  }
}
