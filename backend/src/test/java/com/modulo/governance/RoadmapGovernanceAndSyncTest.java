package com.modulo.governance;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.governance.AuditDecisionLedgerService.ContinuationCheckResult;
import com.modulo.governance.AuditDecisionLedgerService.DecisionReceipt;
import com.modulo.governance.AuditDecisionLedgerService.LedgerEntry;
import com.modulo.governance.AuditDecisionLedgerService.LedgerVerificationResult;
import com.modulo.governance.AuditDecisionLedgerService.SignDecisionRequest;
import com.modulo.governance.HostProfileAndCockpitService.CitationSpan;
import com.modulo.governance.HostProfileAndCockpitService.EpistemicPublishClearance;
import com.modulo.governance.HostProfileAndCockpitService.EpistemicPublishGateRequest;
import com.modulo.governance.HostProfileAndCockpitService.HostManifestV1;
import com.modulo.governance.HostProfileAndCockpitService.HostProfileResolution;
import com.modulo.governance.HostProfileAndCockpitService.MorpheEdaViewportProjection;
import com.modulo.governance.HostProfileAndCockpitService.MorpheEdaViewportRequest;
import com.modulo.governance.HostProfileAndCockpitService.MorpheLayoutReviewProjection;
import com.modulo.governance.HostProfileAndCockpitService.MorpheLayoutReviewRequest;
import com.modulo.governance.HostProfileAndCockpitService.OikosRolloutGateProjection;
import com.modulo.governance.HostProfileAndCockpitService.OikosRolloutGateRequest;
import com.modulo.governance.HostProfileAndCockpitService.PraxisGraphMonitorProjection;
import com.modulo.governance.HostProfileAndCockpitService.PraxisGraphMonitorRequest;
import com.modulo.governance.HostProfileAndCockpitService.PraxisNodeStatus;
import com.modulo.governance.HostProfileAndCockpitService.TechneSessionInspectorProjection;
import com.modulo.governance.HostProfileAndCockpitService.TechneSessionInspectorRequest;
import com.modulo.governance.LongevityAndSyncService.ArchivalExportRequest;
import com.modulo.governance.LongevityAndSyncService.ArchivalExportResult;
import com.modulo.governance.LongevityAndSyncService.CrdtDelta;
import com.modulo.governance.LongevityAndSyncService.CrdtMergeResult;
import com.modulo.governance.LongevityAndSyncService.ExportBeancountTransaction;
import com.modulo.governance.LongevityAndSyncService.ExportCitationRecord;
import com.modulo.governance.LongevityAndSyncService.ExportNoteRecord;
import com.modulo.governance.LongevityAndSyncService.ExportParquetTableMeta;
import com.modulo.governance.LongevityAndSyncService.VerifiedArchiveReport;
import com.modulo.plugin.manifest.ClosedWorldRegistryValidator;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * Comprehensive JUnit 5 verification for Modulo roadmap items ({@code KrasForge/Modulo#114}):
 * <ul>
 *   <li>{@code #044} + {@code #054}: Ed25519 signing, NATS {@code v2.15.4} subject emission,
 *       Merkle-chained ledger verification, tamper detection, and {@code 409 ArtifactDrift}.</li>
 *   <li>Seam 3 ({@code #016} -> {@code #015}): {@code compact_16gb_noswap} hides Neo4j and
 *       delegates traversal &amp; bitemporal diffs to Chora {@code CHORAVP1}.</li>
 *   <li>{@code #049} {@code inbox.epistemic_publish_gate}: 100% citation-span SHA-256 verification
 *       ({@code BROKEN_PROVENANCE_SPAN} fail-closed) and zero unresolved contradictions.</li>
 *   <li>{@code #050}, {@code #051}, {@code #055}, {@code #056}, {@code #063}: read-only
 *       {@code stateless_projector} / sign-off projections ({@code db_writes == 0}).</li>
 *   <li>{@code #193} Offline CRDT Delta-Sync: commutativity, associativity, idempotency, and
 *       airgap custody block.</li>
 *   <li>{@code #197} Plain-Text Archival Exit-Hatch {@code .tar.gz}: verifiable POSIX USTAR
 *       tarball with Markdown+YAML, BibTeX, Beancount, Parquet manifest, {@code MANIFEST.sha256},
 *       and custody/TLP filtering.</li>
 * </ul>
 */
class RoadmapGovernanceAndSyncTest {

  private AuditDecisionLedgerService ledgerService;
  private HostProfileAndCockpitService cockpitService;
  private LongevityAndSyncService longevityService;

  @BeforeEach
  void setUp() {
    ledgerService = new AuditDecisionLedgerService();
    cockpitService = new HostProfileAndCockpitService();
    longevityService = new LongevityAndSyncService();
  }

  // ---------------------------------------------------------------------------
  // 1. #044 + #054 Merkle-Chained Ed25519 Ledger, Tamper Detection & 409 Drift
  // ---------------------------------------------------------------------------

  @Test
  void ed25519SigningMerkleChainAndNatsDescriptorVerifyCleanly() {
    String sha1 = AuditDecisionLedgerService.sha256Prefixed("morphe.signoff_receipt-v1:capsule-01");
    String sha2 = AuditDecisionLedgerService.sha256Prefixed("oikos.rollout-v1:nixos-gen-42");
    String sha3 = AuditDecisionLedgerService.sha256Prefixed("epistemic.pub-v1:paper-09");

    LedgerEntry e1 =
        ledgerService.signAndAppend(
            new SignDecisionRequest(
                "dec-001",
                "hardware",
                HostProfileAndCockpitService.PLUGIN_MORPHE_REVIEWER,
                "morphe://capsule-01/signoff_receipt-v1.json",
                sha1,
                sha1,
                "APPROVED",
                "reviewer@krasforge.local",
                "STA/DRC/Chora thermal margins verified",
                "TLP:RED",
                "pdk_nda_airgap",
                "2026-12-26T02:00:00Z"));

    LedgerEntry e2 =
        ledgerService.signAndAppend(
            new SignDecisionRequest(
                "dec-002",
                "oikos",
                HostProfileAndCockpitService.PLUGIN_OIKOS_ROLLOUT_GATE,
                "oikos://host-01/nixos-gen-42.json",
                sha2,
                sha2,
                "APPROVED",
                "reviewer@krasforge.local",
                "policy_reachability_diff reviewed",
                "TLP:RED",
                "internal_eng",
                "2026-12-26T02:05:00Z"));

    LedgerEntry e3 =
        ledgerService.signAndAppend(
            new SignDecisionRequest(
                "dec-003",
                "epistemic",
                HostProfileAndCockpitService.PLUGIN_EPISTEMIC_GATE,
                "noesis://paper-09/manifest.json",
                sha3,
                sha3,
                "APPROVED",
                "reviewer@krasforge.local",
                "100% citation spans verified, 0 contradictions",
                "TLP:CLEAR",
                "internal_eng",
                "2026-12-26T02:10:00Z"));

    assertEquals(1L, e1.sequence());
    assertEquals(AuditDecisionLedgerService.GENESIS_HASH, e1.prevHash());
    assertEquals(e1.entryHash(), e2.prevHash());
    assertEquals(e2.entryHash(), e3.prevHash());

    assertEquals("2.15.4", e1.natsEvent().natsVersion());
    assertEquals("aristoteles.inbox.decision.hardware", e1.natsEvent().subject());
    assertEquals("aristoteles.inbox.decision.oikos", e2.natsEvent().subject());
    assertEquals("aristoteles.inbox.decision.epistemic", e3.natsEvent().subject());

    assertTrue(ledgerService.verifyReceiptSignature(e1.receipt()));
    assertTrue(ledgerService.verifyReceiptSignature(e2.receipt()));
    assertTrue(ledgerService.verifyReceiptSignature(e3.receipt()));

    LedgerVerificationResult verification = ledgerService.verifyLedger();
    assertTrue(verification.valid());
    assertEquals(3, verification.totalEntries());
    assertEquals(0L, verification.firstTamperedSequence());
    assertEquals(e3.entryHash(), verification.headHash());
    assertEquals(e3.merkleRoot(), verification.merkleRoot());
    assertTrue(verification.violations().isEmpty());

    // Continuation passes when workspace digest matches signed artifact_sha256
    ContinuationCheckResult cont = ledgerService.verifyContinuation("dec-002", sha2);
    assertTrue(cont.allowed());
    assertTrue(cont.signatureVerified());
    assertEquals("aristoteles.inbox.decision.oikos", cont.natsSubject());
  }

  @Test
  void merkleLedgerDetectsTamperedOutcomeSignatureAndPrevHash() {
    String sha1 = AuditDecisionLedgerService.sha256Prefixed("spec-v1");
    String sha2 = AuditDecisionLedgerService.sha256Prefixed("spec-v2");

    LedgerEntry e1 =
        ledgerService.signAndAppend(
            new SignDecisionRequest(
                "dec-a",
                "inbox",
                AuditDecisionLedgerService.PLUGIN_SIGNER_ID,
                "praxis://spec-v1.toml",
                sha1,
                null,
                "APPROVED",
                "alice",
                "looks good",
                "TLP:AMBER",
                "internal_eng",
                "2026-12-26T02:00:00Z"));
    LedgerEntry e2 =
        ledgerService.signAndAppend(
            new SignDecisionRequest(
                "dec-b",
                "inbox",
                AuditDecisionLedgerService.PLUGIN_SIGNER_ID,
                "praxis://spec-v2.toml",
                sha2,
                null,
                "REJECTED",
                "alice",
                "missing waiver",
                "TLP:AMBER",
                "internal_eng",
                "2026-12-26T02:01:00Z"));

    // Tamper #1: mutate outcome on entry 1 without re-signing
    DecisionReceipt forgedReceipt =
        new DecisionReceipt(
            e1.receipt().schema(),
            e1.receipt().signerPluginId(),
            e1.receipt().decisionId(),
            e1.receipt().pack(),
            e1.receipt().gatePluginId(),
            e1.receipt().artifactRef(),
            e1.receipt().artifactSha256(),
            "WAIVED", // tampered!
            e1.receipt().actor(),
            e1.receipt().rationale(),
            e1.receipt().tlp(),
            e1.receipt().enclave(),
            e1.receipt().decidedAt(),
            e1.receipt().algorithm(),
            e1.receipt().keyId(),
            e1.receipt().publicKey(),
            e1.receipt().canonicalStatement(),
            e1.receipt().statementDigest(),
            e1.receipt().signature());
    LedgerEntry tamperedE1 =
        new LedgerEntry(
            e1.sequence(),
            e1.prevHash(),
            e1.leafHash(),
            e1.entryHash(),
            e1.merkleRoot(),
            forgedReceipt,
            e1.natsEvent());

    LedgerVerificationResult res1 = ledgerService.verifyChain(List.of(tamperedE1, e2));
    assertFalse(res1.valid());
    assertEquals(1L, res1.firstTamperedSequence());
    assertFalse(res1.violations().isEmpty());

    // Tamper #2: corrupt prevHash link on entry 2
    LedgerEntry brokenLinkE2 =
        new LedgerEntry(
            e2.sequence(),
            "sha256:" + "f".repeat(64),
            e2.leafHash(),
            e2.entryHash(),
            e2.merkleRoot(),
            e2.receipt(),
            e2.natsEvent());

    LedgerVerificationResult res2 = ledgerService.verifyChain(List.of(e1, brokenLinkE2));
    assertFalse(res2.valid());
    assertEquals(2L, res2.firstTamperedSequence());
  }

  @Test
  void artifactDriftRejectsWithHttp409OnSignAndContinuation() {
    String reviewedSha = AuditDecisionLedgerService.sha256Prefixed("spec.toml@v1");
    String mutatedSha = AuditDecisionLedgerService.sha256Prefixed("spec.toml@v2-drifted");

    // 1. Drift detected at signing time -> 409 ArtifactDrift
    ResponseStatusException signDrift =
        assertThrows(
            ResponseStatusException.class,
            () ->
                ledgerService.signAndAppend(
                    new SignDecisionRequest(
                        "dec-drift-1",
                        "engineering",
                        HostProfileAndCockpitService.PLUGIN_OIKOS_ROLLOUT_GATE,
                        "spec.toml",
                        reviewedSha,
                        mutatedSha,
                        "APPROVED",
                        "alice",
                        "sign",
                        "TLP:RED",
                        "internal_eng",
                        null)));
    assertEquals(HttpStatus.CONFLICT, signDrift.getStatusCode());
    assertEquals("ArtifactDrift", signDrift.getReason());

    // 2. Clean sign, then workspace file mutates before Praxis continuation -> 409 ArtifactDrift
    ledgerService.signAndAppend(
        new SignDecisionRequest(
            "dec-drift-2",
            "engineering",
            HostProfileAndCockpitService.PLUGIN_OIKOS_ROLLOUT_GATE,
            "spec.toml",
            reviewedSha,
            reviewedSha,
            "APPROVED",
            "alice",
            "approved clean snapshot",
            "TLP:RED",
            "internal_eng",
            null));

    ResponseStatusException contDrift =
        assertThrows(
            ResponseStatusException.class,
            () -> ledgerService.verifyContinuation("dec-drift-2", mutatedSha));
    assertEquals(HttpStatus.CONFLICT, contDrift.getStatusCode());
    assertEquals("ArtifactDrift", contDrift.getReason());
  }

  // ---------------------------------------------------------------------------
  // 2. Seam 3 (#016 -> #015) Compact Host Profile Graceful Degradation
  // ---------------------------------------------------------------------------

  @Test
  void compact16gbNoswapHidesNeo4jAndDelegatesToChoraVp1() {
    HostProfileResolution compact =
        cockpitService.evaluateHostProfile(
            new HostManifestV1(
                "oikos.host_manifest-v1",
                "laptop-16g",
                "compact_16gb_noswap",
                16,
                false,
                true));

    assertTrue(compact.degraded());
    assertFalse(compact.neo4jEnabled());
    assertTrue(compact.neo4jHidden());
    assertEquals("knowledge.neo4j_cypher_lens", compact.neo4jPluginId());
    assertEquals(16, compact.neo4jPluginNumber());
    assertEquals("knowledge.chora_graph_explorer", compact.delegatePluginId());
    assertEquals(15, compact.delegatePluginNumber());
    assertEquals("CHORAVP1", compact.wireProtocol());
    assertEquals("knowledge.chora_graph_explorer", compact.bitemporalDiffsEngine());
    assertEquals(0, compact.dbWrites());

    HostProfileResolution workstation =
        cockpitService.evaluateHostProfile(
            new HostManifestV1(
                "oikos.host_manifest-v1",
                "ws-64g",
                "workstation_64gb",
                64,
                true,
                true));

    assertFalse(workstation.degraded());
    assertTrue(workstation.neo4jEnabled());
    assertFalse(workstation.neo4jHidden());
    assertEquals(0, workstation.dbWrites());
  }

  // ---------------------------------------------------------------------------
  // 3. #049 Epistemic Publish Gate (BROKEN_PROVENANCE_SPAN & Contradictions)
  // ---------------------------------------------------------------------------

  @Test
  void epistemicPublishGateEnforcesCitationSha256AndZeroContradictions() {
    String excerpt1 = "Theorem 3.1: The LWW-Element-Set merge is commutative and idempotent.";
    String excerpt2 = "Empirical benchmark shows p99 latency under 1.8 ms on CHORAVP1.";
    String sha1 = HostProfileAndCockpitService.sha256Prefixed(excerpt1);
    String sha2 = HostProfileAndCockpitService.sha256Prefixed(excerpt2);

    EpistemicPublishClearance cleared =
        cockpitService.evaluateEpistemicPublishGate(
            new EpistemicPublishGateRequest(
                "doc-epistemic-01",
                "Sovereign Local-First CRDT Verification",
                "internal_eng",
                "TLP:CLEAR",
                0,
                List.of(
                    new CitationSpan("span-1", "noesis://paper-a#L10", excerpt1, sha1),
                    new CitationSpan("span-2", "noesis://bench-b#L44", excerpt2, sha2))));

    assertTrue(cleared.clearedForTlpClear());
    assertEquals("TLP:CLEAR", cleared.effectiveTlp());
    assertEquals(2, cleared.verifiedSpanCount());
    assertEquals(1.0, cleared.groundingRatio());
    assertEquals(0, cleared.unresolvedContradictions());
    assertEquals(0, cleared.dbWrites());
    assertTrue(cleared.requiresEd25519Signature());

    // Tampered span digest -> fail-closed BROKEN_PROVENANCE_SPAN
    String wrongSha = HostProfileAndCockpitService.sha256Prefixed("forged citation text");
    ResponseStatusException broken =
        assertThrows(
            ResponseStatusException.class,
            () ->
                cockpitService.evaluateEpistemicPublishGate(
                    new EpistemicPublishGateRequest(
                        "doc-epistemic-02",
                        "Tampered Span Doc",
                        "internal_eng",
                        "TLP:CLEAR",
                        0,
                        List.of(
                            new CitationSpan("span-1", "noesis://paper-a#L10", excerpt1, wrongSha)))));
    assertEquals(HttpStatus.UNPROCESSABLE_ENTITY, broken.getStatusCode());
    assertEquals("BROKEN_PROVENANCE_SPAN", broken.getReason());

    // Unresolved contradiction -> rejected fail-closed
    ResponseStatusException contradiction =
        assertThrows(
            ResponseStatusException.class,
            () ->
                cockpitService.evaluateEpistemicPublishGate(
                    new EpistemicPublishGateRequest(
                        "doc-epistemic-03",
                        "Contradictory Doc",
                        "internal_eng",
                        "TLP:CLEAR",
                        2,
                        List.of(
                            new CitationSpan("span-1", "noesis://paper-a#L10", excerpt1, sha1)))));
    assertEquals(HttpStatus.CONFLICT, contradiction.getStatusCode());
    assertEquals("UNRESOLVED_CONTRADICTION", contradiction.getReason());

    // personal_vault cannot clear TLP:CLEAR
    ResponseStatusException custody =
        assertThrows(
            ResponseStatusException.class,
            () ->
                cockpitService.evaluateEpistemicPublishGate(
                    new EpistemicPublishGateRequest(
                        "doc-vault-01",
                        "Private Note",
                        "personal_vault",
                        "TLP:CLEAR",
                        0,
                        List.of(
                            new CitationSpan("span-1", "noesis://paper-a#L10", excerpt1, sha1)))));
    assertEquals(HttpStatus.FORBIDDEN, custody.getStatusCode());
    assertEquals("TLP_CUSTODY_BLOCKED", custody.getReason());
  }

  // ---------------------------------------------------------------------------
  // 4. #050/#051/#055/#056/#063 Read-Only Projections + 200/200 Registry Check
  // ---------------------------------------------------------------------------

  @Test
  void pack04And05CockpitsAreStrictlyReadOnlyAndMatch200PluginRegistry() throws Exception {
    MorpheLayoutReviewProjection p50 =
        cockpitService.projectMorpheLayoutReviewer(
            new MorpheLayoutReviewRequest(
                "morphe-cap-01",
                "sky130_nda",
                "pdk_nda_airgap",
                -4.2,
                520.0,
                14800.0,
                0.18,
                0.09,
                0,
                0,
                22.5,
                84.3,
                null));
    assertEquals("inbox.morphe_layout_reviewer", p50.pluginId());
    assertEquals(50, p50.pluginNumber());
    assertTrue(p50.readOnly());
    assertEquals(0, p50.dbWrites());
    assertTrue(p50.sqlWritePermissions().isEmpty());
    assertEquals("TLP:RED", p50.effectiveTlp());
    assertTrue(p50.ndaLocked());
    assertTrue(p50.readyForSignoff());

    OikosRolloutGateProjection p51 =
        cockpitService.projectOikosRolloutGate(
            new OikosRolloutGateRequest(
                "rollout-07",
                "oikos-node-01",
                "nixos-gen-114",
                List.of("chora:8200->modulo:8080"),
                List.of("neo4j:7687->modulo:8080"),
                List.of(),
                null));
    assertEquals("inbox.oikos_rollout_gate", p51.pluginId());
    assertEquals(51, p51.pluginNumber());
    assertTrue(p51.readOnly());
    assertEquals(0, p51.dbWrites());
    assertTrue(p51.sqlWritePermissions().isEmpty());
    assertEquals(2, p51.policyReachabilityDiffCount());

    PraxisGraphMonitorProjection p55 =
        cockpitService.projectPraxisGraphMonitor(
            new PraxisGraphMonitorRequest(
                "pg-wave4",
                2,
                4,
                "bundle://praxis/pg-wave4/recover.bundle",
                List.of(
                    new PraxisNodeStatus("node-build", "COMPLETED", null),
                    new PraxisNodeStatus("node-signoff", "AWAITING_HUMAN_SIGNOFF", "inbox.oikos_rollout_gate"))));
    assertEquals("engineering.praxis_graph_monitor", p55.pluginId());
    assertEquals(55, p55.pluginNumber());
    assertEquals("stateless_projector", p55.storage());
    assertTrue(p55.readOnly());
    assertEquals(0, p55.dbWrites());
    assertTrue(p55.sqlWritePermissions().isEmpty());
    assertTrue(p55.worktreeQuotaOk());
    assertEquals(1, p55.pausedHumanGates());

    TechneSessionInspectorProjection p56 =
        cockpitService.projectTechneSessionInspector(
            new TechneSessionInspectorRequest(
                "techne-sess-12", 14, 0.91, 3, 5, 0, List.of("rg", "mvn", "vitest")));
    assertEquals("engineering.techne_session_inspector", p56.pluginId());
    assertEquals(56, p56.pluginNumber());
    assertEquals("stateless_projector", p56.storage());
    assertTrue(p56.readOnly());
    assertEquals(0, p56.dbWrites());
    assertTrue(p56.sqlWritePermissions().isEmpty());
    assertEquals(-5, p56.lspErrorDelta());

    MorpheEdaViewportProjection p63 =
        cockpitService.projectMorpheEdaViewport(
            new MorpheEdaViewportRequest(
                "alu_top_v3",
                "pdk_nda_airgap",
                List.of("alu_top", "csr_bank", "fifo_sync"),
                48,
                "0ns..2500ns (FST)",
                List.of("M1", "M2", "M3", "VIA12"),
                6));
    assertEquals("engineering.morphe_eda_viewport", p63.pluginId());
    assertEquals(63, p63.pluginNumber());
    assertEquals("stateless_projector", p63.storage());
    assertTrue(p63.readOnly());
    assertEquals(0, p63.dbWrites());
    assertTrue(p63.sqlWritePermissions().isEmpty());
    assertEquals("TLP:RED", p63.effectiveTlp());

    // Confirm ADR-0020 200/200 closed-world registry remains 100% intact and all canonical slots match
    ClosedWorldRegistryValidator validator = new ClosedWorldRegistryValidator();
    ClosedWorldRegistryValidator.RegistrySnapshot snapshot = validator.loadDefaultRegistry();
    assertEquals(200, snapshot.pluginCount());
    assertEquals("knowledge.chora_graph_explorer", snapshot.numberToId().get(15));
    assertEquals("knowledge.neo4j_cypher_lens", snapshot.numberToId().get(16));
    assertEquals("inbox.ed25519_signer_gate", snapshot.numberToId().get(44));
    assertEquals("inbox.epistemic_publish_gate", snapshot.numberToId().get(49));
    assertEquals("inbox.morphe_layout_reviewer", snapshot.numberToId().get(50));
    assertEquals("inbox.oikos_rollout_gate", snapshot.numberToId().get(51));
    assertEquals("inbox.audit_decision_ledger", snapshot.numberToId().get(54));
    assertEquals("engineering.praxis_graph_monitor", snapshot.numberToId().get(55));
    assertEquals("engineering.techne_session_inspector", snapshot.numberToId().get(56));
    assertEquals("engineering.morphe_eda_viewport", snapshot.numberToId().get(63));
    assertEquals("core_ops.mobile_offline_crdt_sync", snapshot.numberToId().get(193));
    assertEquals("core_ops.universal_export_archiver", snapshot.numberToId().get(197));
  }

  // ---------------------------------------------------------------------------
  // 5. #193 Offline CRDT Delta-Sync: Commutativity, Associativity, Idempotency
  // ---------------------------------------------------------------------------

  @Test
  void crdtMergeIsCommutativeAssociativeIdempotentAndBlocksAirgap() {
    CrdtDelta d1 =
        new CrdtDelta(
            "note-42",
            "title",
            "Desktop Draft",
            false,
            1_766_707_200_100L,
            1,
            "desktop-linux",
            Map.of("desktop-linux", 1L),
            "personal_vault");
    CrdtDelta d2 =
        new CrdtDelta(
            "note-42",
            "title",
            "Android Offline Edit",
            false,
            1_766_707_200_100L,
            1,
            "android-pixel",
            Map.of("android-pixel", 2L),
            "personal_vault");
    CrdtDelta d3 =
        new CrdtDelta(
            "note-42",
            "body",
            "Synced offline body text",
            false,
            1_766_707_200_250L,
            3,
            "android-pixel",
            Map.of("android-pixel", 3L, "desktop-linux", 1L),
            "personal_vault");
    CrdtDelta d4 =
        new CrdtDelta(
            "note-99",
            "status",
            null,
            true,
            1_766_707_200_500L,
            4,
            "desktop-linux",
            Map.of("desktop-linux", 4L),
            "personal_vault");

    // Commutativity: all orderings yield identical state digest, active values, tombstones, clock
    CrdtMergeResult m1234 = longevityService.mergeDeltas(List.of(d1, d2, d3, d4));
    CrdtMergeResult m4321 = longevityService.mergeDeltas(List.of(d4, d3, d2, d1));
    CrdtMergeResult m2413 = longevityService.mergeDeltas(List.of(d2, d4, d1, d3));

    assertEquals(m1234.stateDigest(), m4321.stateDigest());
    assertEquals(m1234.stateDigest(), m2413.stateDigest());
    assertEquals(m1234.activeValues(), m4321.activeValues());
    assertEquals(m1234.tombstonedKeys(), m4321.tombstonedKeys());
    assertEquals(m1234.mergedVectorClock(), m4321.mergedVectorClock());
    assertEquals("Desktop Draft", m1234.activeValues().get("note-42::title")); // "desktop-linux" > "android-pixel"
    assertEquals(List.of("note-99::status"), m1234.tombstonedKeys());
    assertEquals(1, m1234.conflictQueue().size());

    // Idempotency: merge(S ∪ S) == merge(S)
    CrdtMergeResult idempotent =
        longevityService.mergeDeltas(List.of(d1, d2, d3, d4, d1, d2, d3, d4));
    assertEquals(m1234.stateDigest(), idempotent.stateDigest());
    assertEquals(m1234.activeValues(), idempotent.activeValues());
    assertEquals(m1234.mergedVectorClock(), idempotent.mergedVectorClock());

    // Associativity: merge(merge(A, B), C) == merge(A, merge(B, C))
    CrdtMergeResult ab = longevityService.mergeDeltas(List.of(d1, d2));
    List<CrdtDelta> abPlusC = new ArrayList<>(ab.mergedEntries());
    abPlusC.add(d3);
    abPlusC.add(d4);
    CrdtMergeResult leftAssoc = longevityService.mergeDeltas(abPlusC);

    CrdtMergeResult bc = longevityService.mergeDeltas(List.of(d2, d3, d4));
    List<CrdtDelta> aPlusBc = new ArrayList<>();
    aPlusBc.add(d1);
    aPlusBc.addAll(bc.mergedEntries());
    CrdtMergeResult rightAssoc = longevityService.mergeDeltas(aPlusBc);

    assertEquals(leftAssoc.stateDigest(), rightAssoc.stateDigest());
    assertEquals(leftAssoc.activeValues(), rightAssoc.activeValues());
    assertEquals(leftAssoc.mergedVectorClock(), rightAssoc.mergedVectorClock());

    // Custody guard: engagement_airgap / pdk_nda_airgap deltas cannot sync to mobile
    CrdtDelta airgapDelta =
        new CrdtDelta(
            "secret-1",
            "title",
            "NDA Schematic",
            false,
            1_766_707_200_999L,
            1,
            "desktop-linux",
            Map.of("desktop-linux", 1L),
            "pdk_nda_airgap");
    ResponseStatusException denied =
        assertThrows(
            ResponseStatusException.class,
            () -> longevityService.mergeDeltas(List.of(airgapDelta)));
    assertEquals(HttpStatus.FORBIDDEN, denied.getStatusCode());
    assertEquals("CUSTODY_SYNC_DENIED", denied.getReason());
  }

  // ---------------------------------------------------------------------------
  // 6. #197 100% Plain-Text Archival Exit-Hatch Tarball Exporter (.tar.gz)
  // ---------------------------------------------------------------------------

  @Test
  void archivalExitHatchProducesVerifiablePlainTextTarGzAndRespectsCustody() {
    ArchivalExportResult result =
        longevityService.exportArchivalTarball(
            new ArchivalExportRequest(
                "sovereign-backup-2026",
                "TLP:RED",
                List.of("personal_vault", "internal_eng"),
                List.of(
                    new ExportNoteRecord(
                        "daily-2026-12-26",
                        "Daily Vault Reflection",
                        "# Today\nCompleted Modulo governance roadmap.",
                        List.of("journal", "life"),
                        "personal_vault",
                        "TLP:RED",
                        "2026-12-26T01:00:00Z"),
                    new ExportNoteRecord(
                        "airgap-secret-note",
                        "NDA PDK Floorplan",
                        "TOP SECRET FLOORPLAN",
                        List.of("nda"),
                        "pdk_nda_airgap",
                        "TLP:RED",
                        "2026-12-26T01:00:00Z")),
                List.of(
                    new ExportCitationRecord(
                        "shapiro2011crdt",
                        "inproceedings",
                        "Marc Shapiro et al.",
                        "Conflict-Free Replicated Data Types",
                        2011,
                        "SSS",
                        "internal_eng",
                        "TLP:CLEAR")),
                List.of(
                    new ExportBeancountTransaction(
                        "2026-12-26",
                        "Hardware workstation SSD",
                        "Expenses:Hardware",
                        "Assets:Checking",
                        "249.00",
                        "USD",
                        "personal_vault",
                        "TLP:RED")),
                List.of(
                    new ExportParquetTableMeta(
                        "telemetry_rollups",
                        10240L,
                        Map.of("ts", "TIMESTAMP", "latency_ms", "DOUBLE"),
                        "sha256:" + "a".repeat(64),
                        "internal_eng",
                        "TLP:AMBER"))));

    assertEquals("core_ops.universal_export_archiver", result.pluginId());
    assertEquals(197, result.pluginNumber());
    assertEquals("sovereign-backup-2026.tar.gz", result.archiveFilename());
    assertTrue(result.plainTextOnly());
    assertEquals(1, result.excludedByCustodyCount()); // pdk_nda_airgap excluded
    assertTrue(result.tarballSizeBytes() > 0);
    assertTrue(result.tarballSha256().startsWith("sha256:"));

    // Decompress and verify every file against MANIFEST.sha256
    VerifiedArchiveReport verified = longevityService.readAndVerifyTarball(result.tarballBytes());
    assertTrue(verified.valid(), "Tarball verification violations: " + verified.violations());
    assertTrue(verified.files().containsKey("notes/daily-2026-12-26.md"));
    assertFalse(verified.files().containsKey("notes/airgap-secret-note.md"));
    assertTrue(verified.files().containsKey("citations/references.bib"));
    assertTrue(verified.files().containsKey("finance/ledger.beancount"));
    assertTrue(verified.files().containsKey("analytics/parquet_manifest.json"));
    assertTrue(verified.files().containsKey("MANIFEST.sha256"));

    // Verify plain-text content formats (zero proprietary binary lock-in)
    String md = verified.files().get("notes/daily-2026-12-26.md");
    assertTrue(md.startsWith("---\n"));
    assertTrue(md.contains("title: \"Daily Vault Reflection\""));
    assertTrue(md.contains("Completed Modulo governance roadmap."));

    String bib = verified.files().get("citations/references.bib");
    assertTrue(bib.contains("@inproceedings{shapiro2011crdt,"));

    String bc = verified.files().get("finance/ledger.beancount");
    assertTrue(bc.contains("2026-12-26 * \"Hardware workstation SSD\""));
    assertTrue(bc.contains("Expenses:Hardware  249.00 USD"));
    assertTrue(bc.contains("Assets:Checking  -249.00 USD"));

    String pq = verified.files().get("analytics/parquet_manifest.json");
    assertTrue(pq.contains("modulo.exit_hatch.parquet_manifest-v1"));
    assertTrue(pq.contains("\"table_name\": \"telemetry_rollups\""));

    // Verify TLP:CLEAR target excludes personal_vault (TLP:RED) records automatically
    ArchivalExportResult clearArchive =
        longevityService.exportArchivalTarball(
            new ArchivalExportRequest(
                "public-clear-export",
                "TLP:CLEAR",
                List.of("personal_vault", "internal_eng", "public_publish"),
                List.of(
                    new ExportNoteRecord(
                        "private-journal",
                        "Private",
                        "Secret journal text",
                        List.of(),
                        "personal_vault",
                        "TLP:RED",
                        "2026-12-26T01:00:00Z"),
                    new ExportNoteRecord(
                        "public-essay",
                        "Public Essay",
                        "Open essay text",
                        List.of("public"),
                        "public_publish",
                        "TLP:CLEAR",
                        "2026-12-26T01:00:00Z")),
                List.of(),
                List.of(),
                List.of()));
    VerifiedArchiveReport clearVerified =
        longevityService.readAndVerifyTarball(clearArchive.tarballBytes());
    assertTrue(clearVerified.valid());
    assertEquals(1, clearArchive.excludedByCustodyCount());
    assertFalse(clearVerified.files().containsKey("notes/private-journal.md"));
    assertTrue(clearVerified.files().containsKey("notes/public-essay.md"));

    // Explicitly requesting airgap enclave fails closed with 403 CUSTODY_EXPORT_DENIED
    ResponseStatusException airgapForbidden =
        assertThrows(
            ResponseStatusException.class,
            () ->
                longevityService.exportArchivalTarball(
                    new ArchivalExportRequest(
                        "bad-export",
                        "TLP:RED",
                        List.of("engagement_airgap"),
                        List.of(),
                        List.of(),
                        List.of(),
                        List.of())));
    assertEquals(HttpStatus.FORBIDDEN, airgapForbidden.getStatusCode());
    assertEquals("CUSTODY_EXPORT_DENIED", airgapForbidden.getReason());
  }
}
