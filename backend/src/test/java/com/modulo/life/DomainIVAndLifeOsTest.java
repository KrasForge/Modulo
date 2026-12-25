package com.modulo.life;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.inbox.DomainIVSignoffCards;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxException;
import java.math.BigDecimal;
import java.nio.charset.StandardCharsets;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.security.Signature;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * End-to-end unit and sabotage tests for ADR-0018 ({@code MORPHE-117}, {@code SAB-HW-06}) and
 * ADR-0019 ({@code MODULO-201}..{@code 208}, {@code SAB-LIFE-02}, {@code SAB-LIFE-03},
 * {@code SAB-LIFE-05}).
 */
class DomainIVAndLifeOsTest {

  private final ObjectMapper json = new ObjectMapper();
  private final PersonalVaultCustodyGuard custodyGuard = new PersonalVaultCustodyGuard();
  private final CyclePlannerService cyclePlanner = new CyclePlannerService();
  private final LifeOsService lifeOs = new LifeOsService(custodyGuard);
  private final EnclavePurgeService enclavePurge = new EnclavePurgeService(null);

  private static final String SHA_A = "1".repeat(64);
  private static final String SHA_B = "2".repeat(64);

  // ---- ADR-0018: MORPHE-117 & SAB-HW-06 ----

  @Test
  void parsesValidDomainIVSignoffReceiptAndEnforcesSabHw06NdaPdkLock() throws Exception {
    String baseReceipt = """
        {
          "schema": "aristoteles.morphe.signoff_receipt-v1",
          "capsule_id": "hw_changes/2026-12-dma-iommu-v2",
          "tier": 3,
          "pdk": "sky130_fd_sc_hd",
          "custody_mode": "%s",
          "artifacts": {
            "rtl_commit_sha": "8a4f21c9d0e112b34f56a7890c123d45e678f901",
            "systemrdl_sha256": "sha256:%s",
            "gdsii_sha256": "sha256:%s"
          },
          "verification_gates": {
            "formal_sva_status": "proved_unbounded",
            "cover_vacuity_failures": 0,
            "cdc_souffle_violations": 0,
            "hdl_mutation_kill_rate": 0.91,
            "sta_worst_setup_slack_ns": 0.18,
            "sta_worst_hold_slack_ns": 0.09,
            "drc_violations": 0,
            "lvs_mismatches": 0,
            "chora_worst_droop_mv": 84.3,
            "chora_peak_junction_c": 111.6
          },
          "modulo_inbox_approval_ref": "modulo://approvals/hw-2026-0094"
        }
        """;

    // Open PDK local receipt parses cleanly
    JsonNode openPdk = json.readTree(String.format(baseReceipt, "open_pdk_local", SHA_A, SHA_B));
    InboxCards.NewCard openCard = DomainIVSignoffCards.parseAndValidate(openPdk);
    assertEquals(DomainIVSignoffCards.KIND, openCard.kind());
    assertEquals("morphe", openCard.source());
    assertEquals(SHA_B, openCard.artifactSha256());
    assertEquals("TLP:AMBER", openCard.payload().path("tlpCeiling").asText());
    assertFalse(openCard.payload().path("localOnlyCustody").asBoolean());

    // SAB-HW-06: pdk_nda_airgap locks card to TLP:RED local-only custody
    JsonNode ndaPdk = json.readTree(String.format(baseReceipt, "pdk_nda_airgap", SHA_A, SHA_B));
    InboxCards.NewCard ndaCard = DomainIVSignoffCards.parseAndValidate(ndaPdk);
    assertEquals("TLP:RED", ndaCard.payload().path("tlpCeiling").asText());
    assertTrue(ndaCard.payload().path("localOnlyCustody").asBoolean());
    assertFalse(ndaCard.payload().path("allowOutboundExport").asBoolean());

    // SAB-HW-06: attempting TLP:AMBER or TLP:GREEN export on pdk_nda_airgap fails closed with 403 NdaPdkCustodyViolation
    for (String forbiddenTlp : List.of("TLP:AMBER", "TLP:GREEN", "TLP:CLEAR")) {
      InboxException ex =
          assertThrows(
              InboxException.class,
              () -> DomainIVSignoffCards.assertExportAllowed(ndaCard.payload(), forbiddenTlp, false));
      assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
      assertEquals("NdaPdkCustodyViolation", ex.getReason());
    }
    InboxException externalEx =
        assertThrows(
            InboxException.class,
            () -> DomainIVSignoffCards.assertExportAllowed(ndaCard.payload(), "TLP:RED", true));
    assertEquals(HttpStatus.FORBIDDEN, externalEx.getStatusCode());
    assertEquals("NdaPdkCustodyViolation", externalEx.getReason());
  }

  // ---- ADR-0019: MODULO-201/202, SAB-LIFE-02, SAB-LIFE-03 ----

  @Test
  void sabLife02BlocksCloudLlmEgressOnPersonalVaultAndAllowsLocalWeights() {
    // Cloud LLM on personal_vault fails closed with 403 CUSTODY_EGRESS_DENIED
    var distillCloud =
        new LifeOsService.DistillSessionRequest(
            "sess-1",
            "personal_vault",
            "openai",
            false,
            List.of(new LifeOsService.SourceSpan("journal/2026-12-25.md", SHA_A, "Private reflection")));

    var ex =
        assertThrows(
            PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
            () -> lifeOs.distillSession(distillCloud));
    assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
    assertEquals(PersonalVaultCustodyGuard.CODE_CUSTODY_EGRESS_DENIED, ex.code());

    // /vault-review with cloud model also fails closed with 403 CUSTODY_EGRESS_DENIED
    var reviewCloud =
        new LifeOsService.VaultReviewRequest("personal_vault", "anthropic", false, 20, List.of());
    var exReview =
        assertThrows(
            PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
            () -> lifeOs.runVaultReview(1L, reviewCloud));
    assertEquals(HttpStatus.FORBIDDEN, exReview.getStatusCode());
    assertEquals(PersonalVaultCustodyGuard.CODE_CUSTODY_EGRESS_DENIED, exReview.code());

    // Local Oikos quantized weights succeed and preserve personal_vault custody + SHA-256 spans
    var distillLocal =
        new LifeOsService.DistillSessionRequest(
            "sess-1",
            "personal_vault",
            "oikos_local",
            true,
            List.of(new LifeOsService.SourceSpan("journal/2026-12-25.md", SHA_A, "Private reflection")));
    var distilled = lifeOs.distillSession(distillLocal);
    assertEquals("personal_vault", distilled.custodyTier());
    assertEquals("TLP:RED", distilled.tlpCeiling());
    assertEquals("local_weights_only", distilled.egressMode());
    assertEquals(1, distilled.takeaways().size());
    assertEquals("sha256:" + SHA_A, distilled.takeaways().getFirst().spanSha256());
  }

  @Test
  void sabLife03EnforcesCrossTierRlsIsolationAndBlocksDirectDbImports() {
    // personal_vault cannot read engagement_airgap or pdk_nda_airgap
    for (String airgapped : List.of("engagement_airgap", "pdk_nda_airgap")) {
      var ex =
          assertThrows(
              PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
              () -> custodyGuard.assertCrossTierReadAllowed("personal_vault", airgapped, 1L, 1L));
      assertEquals(HttpStatus.FORBIDDEN, ex.getStatusCode());
      assertEquals(PersonalVaultCustodyGuard.CODE_CROSS_TIER_RLS_VIOLATION, ex.code());

      var engEx =
          assertThrows(
              PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
              () -> custodyGuard.assertCrossTierReadAllowed("internal_eng", airgapped, 1L, 1L));
      assertEquals(HttpStatus.FORBIDDEN, engEx.getStatusCode());
    }

    // Cross-owner read fails RLS isolation
    var ownerEx =
        assertThrows(
            PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
            () -> custodyGuard.assertCrossTierReadAllowed("personal_vault", "personal_vault", 1L, 2L));
    assertEquals(HttpStatus.FORBIDDEN, ownerEx.getStatusCode());

    // Direct DB import fails closed
    var dbEx =
        assertThrows(
            PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
            () -> custodyGuard.assertNoDirectDbBypass("life.journal", List.of("pg", "neo4j-driver")));
    assertEquals(HttpStatus.FORBIDDEN, dbEx.getStatusCode());
    assertEquals(PersonalVaultCustodyGuard.CODE_DIRECT_DB_BYPASS, dbEx.code());
  }

  // ---- ADR-0019: MODULO-203 & SAB-LIFE-05 (/plan-cycle) ----

  @Test
  void sabLife05ReturnsUnsatWithMinimalUnsatisfiableCoreWhen65hSubmittedInto40hWindow() {
    var overconstrained =
        new CyclePlannerService.CyclePlanRequest(
            "2026-W52",
            "personal_vault",
            40.0,
            5,
            7.5,
            2,
            20,
            List.of(new CyclePlannerService.CalendarCommitment("standups", 4.0)),
            List.of(
                new CyclePlannerService.HardDeadlineCommitment("DEADLINE-A", "EPIC-1", 25.0, 28.0, true),
                new CyclePlannerService.HardDeadlineCommitment("DEADLINE-B", "EPIC-1", 22.0, 25.0, true),
                new CyclePlannerService.HardDeadlineCommitment("DEADLINE-C", "EPIC-2", 18.0, 20.0, true)),
            2,
            3);

    CyclePlannerService.CyclePlanResponse plan = cyclePlanner.planCycle(overconstrained);
    assertEquals(CyclePlannerService.SCHEMA, plan.schema());
    assertEquals("UNSAT", plan.clingoScheduleStatus());
    assertNotNull(plan.unsatCore());
    assertEquals(36.0, plan.unsatCore().availableHours());
    assertEquals(65.0, plan.unsatCore().requiredHardHours());
    assertEquals(7.5, plan.unsatCore().sleepFloorPreservedHoursPerDay());
    assertTrue(plan.unsatCore().violatedConstraints().contains("window_capacity_hours"));
    // Minimal unsatisfiable core: DEADLINE-A (25h) + DEADLINE-B (22h) = 47h > 36h (size 2, minimal!)
    assertEquals(List.of("DEADLINE-A", "DEADLINE-B"), plan.unsatCore().conflictingCommitmentIds());
    assertTrue(plan.activeEpics().isEmpty(), "UNSAT schedule must never silently double-book");
  }

  @Test
  void planCycleReturnsOptimalSatWithinWipCapAndSleepFloor() {
    var feasible =
        new CyclePlannerService.CyclePlanRequest(
            "2026-W52",
            "personal_vault",
            40.0,
            5,
            7.5,
            2,
            20,
            List.of(new CyclePlannerService.CalendarCommitment("sync", 4.0)),
            List.of(
                new CyclePlannerService.HardDeadlineCommitment("T1", "WAVE1-CHORA-LOGOS", 16.0, 18.0, true),
                new CyclePlannerService.HardDeadlineCommitment("T2", "BASANOS-WAVE-A", 12.0, 14.0, true)),
            2,
            3);

    CyclePlannerService.CyclePlanResponse plan = cyclePlanner.planCycle(feasible);
    assertEquals("OPTIMAL_SAT", plan.clingoScheduleStatus());
    assertNull(plan.unsatCore());
    assertEquals(2, plan.constraintsEnforced().maxConcurrentEpics());
    assertEquals(7.5, plan.constraintsEnforced().minSleepRecoveryHoursPerDay());
    assertEquals(14, plan.constraintsEnforced().deepWorkBlocksAllocated());
    assertEquals(2, plan.activeEpics().size());
    assertTrue(plan.activeEpics().get(0).choraP80CompletionProb() > 0.5);
  }

  // ---- ADR-0019: MODULO-204, 206, 207 ----

  @Test
  void lifeOsHelpersEnforceDoubleEntryBalanceFsrs20MinCapAndChoraBitemporalDiff() {
    // Journal & double-entry ledger inside personal_vault
    var journal = lifeOs.recordJournalEntry(7L, "2026-12-25", "Shutdown log", "Closed Wave 4.");
    assertEquals("personal_vault", journal.custodyTier());
    assertEquals("TLP:RED", journal.tlpCeiling());

    assertThrows(
        ResponseStatusException.class,
        () ->
            lifeOs.recordLedgerTransaction(
                7L,
                "2026-12-25",
                "Unbalanced",
                List.of(
                    new LifeOsService.LedgerPosting("Expenses:Hardware", new BigDecimal("100.00"), "EUR"),
                    new LifeOsService.LedgerPosting("Assets:Checking", new BigDecimal("-90.00"), "EUR"))));

    var tx =
        lifeOs.recordLedgerTransaction(
            7L,
            "2026-12-25",
            "Oscilloscope probes",
            List.of(
                new LifeOsService.LedgerPosting("Expenses:LabBench", new BigDecimal("120.00"), "EUR"),
                new LifeOsService.LedgerPosting("Assets:Checking", new BigDecimal("-120.00"), "EUR")));
    assertEquals("personal_vault", tx.custodyTier());

    // FSRS-6 review cap <= 20 min
    var review =
        lifeOs.runVaultReview(
            7L,
            new LifeOsService.VaultReviewRequest(
                "personal_vault",
                "oikos_local",
                true,
                30, // clamped to <= 20 min
                List.of(
                    new LifeOsService.FsrsCard("c1", "CDC 2-FF rule", 4.0, 5.0, 8.0, 0.42),
                    new LifeOsService.FsrsCard("c2", "FSRS stability", 6.0, 4.0, 9.0, 0.55),
                    new LifeOsService.FsrsCard("c3", "Chora CSR format", 10.0, 3.0, 7.0, 0.81))));
    assertEquals(20, review.spacedReview().dailyCapMinutes());
    assertEquals(17.0, review.spacedReview().scheduledMinutes());
    assertEquals(2, review.spacedReview().scheduledCards().size());
    assertEquals(1, review.spacedReview().deferredCards().size());
    assertEquals("c3", review.spacedReview().deferredCards().getFirst().cardId());

    // Bitemporal CHORAVP1 diff (MODULO-204)
    Instant t1 = Instant.parse("2026-10-01T00:00:00Z");
    Instant t2 = Instant.parse("2026-11-01T00:00:00Z");
    Instant t3 = Instant.parse("2026-12-25T00:00:00Z");
    var diff =
        lifeOs.computeChoraBitemporalDiff(
            new LifeOsService.BitemporalDiffRequest(
                t1,
                t1,
                t3,
                t3,
                List.of(
                    new LifeOsService.BitemporalEdge("e-old", "Q4Plan", "assumes", "SwapEnabled", 0.9, t1, t2, t1, t2),
                    new LifeOsService.BitemporalEdge("e-new", "OikosHost", "enforces", "NoSwap16GB", 0.99, t2, null, t2, null))));
    assertTrue(diff.readOnly());
    assertEquals("stateless_projector", diff.projectorRole());
    assertEquals(1, diff.addedEdges().size());
    assertEquals("e-new", diff.addedEdges().getFirst().edgeId());
    assertEquals(1, diff.retractedEdges().size());
    assertEquals("e-old", diff.retractedEdges().getFirst().edgeId());
  }

  // ---- ADR-0019: MODULO-208 (/enclave-purge) ----

  @Test
  void enclavePurgeRequiresValidEd25519SignedOrderAndEmitsSignedShredReceipt() throws Exception {
    KeyPairGenerator gen = KeyPairGenerator.getInstance("Ed25519");
    KeyPair kp = gen.generateKeyPair();
    String pubB64 = Base64.getEncoder().encodeToString(kp.getPublic().getEncoded());

    String orderId = "purge-2026-001";
    String enclaveId = "client-acme-audit-2026";
    String tier = "engagement_airgap";
    String actor = "modulo|1";
    String canonical =
        EnclavePurgeService.canonicalOrderStatement(orderId, enclaveId, tier, SHA_A, actor);

    Signature signer = Signature.getInstance("Ed25519");
    signer.initSign(kp.getPrivate());
    signer.update(canonical.getBytes(StandardCharsets.UTF_8));
    String sigB64 = Base64.getEncoder().encodeToString(signer.sign());

    // Unsigned order fails closed
    var unsignedEx =
        assertThrows(
            ResponseStatusException.class,
            () ->
                enclavePurge.executePurge(
                    new EnclavePurgeService.SignedPurgeOrder(
                        orderId, enclaveId, tier, SHA_A, actor, "Engagement closed", "", "")));
    assertEquals(HttpStatus.FORBIDDEN, unsignedEx.getStatusCode());

    // Tampered order (different enclaveId with same signature) fails closed
    var tamperedEx =
        assertThrows(
            ResponseStatusException.class,
            () ->
                enclavePurge.executePurge(
                    new EnclavePurgeService.SignedPurgeOrder(
                        orderId, "other-enclave", tier, SHA_A, actor, "Tampered", pubB64, sigB64)));
    assertEquals(HttpStatus.FORBIDDEN, tamperedEx.getStatusCode());

    // personal_vault cannot be enclave-purged
    var personalEx =
        assertThrows(
            ResponseStatusException.class,
            () ->
                enclavePurge.executePurge(
                    new EnclavePurgeService.SignedPurgeOrder(
                        orderId, "my-vault", "personal_vault", SHA_A, actor, "Wrong tier", pubB64, sigB64)));
    assertEquals(HttpStatus.FORBIDDEN, personalEx.getStatusCode());

    // Valid Ed25519 signed order shreds all 4 stores and emits signed receipt
    EnclavePurgeService.EnclavePurgeReceipt receipt =
        enclavePurge.executePurge(
            new EnclavePurgeService.SignedPurgeOrder(
                orderId, enclaveId, tier, SHA_A, actor, "Engagement complete", pubB64, sigB64));
    assertEquals(EnclavePurgeService.RECEIPT_SCHEMA, receipt.schema());
    assertTrue(receipt.orderSignatureVerified());
    assertEquals(4, receipt.shreddedStores().size());
    assertTrue(receipt.shreddedStores().stream().allMatch(s -> s.shredded() && s.residualRecords() == 0));
    assertTrue(enclavePurge.isPurged(enclaveId));
  }
}
