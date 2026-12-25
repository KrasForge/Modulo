package com.modulo.chora;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.chora.ChoraExploratoryTemplateService.AskesisFsrsRequest;
import com.modulo.chora.ChoraExploratoryTemplateService.ExploratoryReceipt;
import com.modulo.chora.ChoraExploratoryTemplateService.LifeRunwayRequest;
import com.modulo.chora.ChoraVp1Codec.DecodedViewport;
import com.modulo.chora.ChoraVp1Codec.EdgeRecord;
import com.modulo.chora.ChoraVp1Codec.NodeRecord;
import com.modulo.inbox.ChoraMissingParamsCards;
import com.modulo.inbox.ChoraMissingParamsCards.BoundParametersBundle;
import com.modulo.inbox.ChoraMissingParamsCards.ParameterBinding;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxException;
import com.modulo.life.PersonalVaultCustodyGuard;
import java.nio.ByteBuffer;
import java.nio.ByteOrder;
import java.time.Instant;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.http.HttpStatus;
import org.springframework.web.server.ResponseStatusException;

/**
 * ADR-0017 ({@code MODULO-230}, {@code MODULO-231}) unit and sabotage tests covering:
 * <ul>
 *   <li>64-byte cache-line-aligned {@code CHORAVP1} bitemporal KG frame encoding/decoding with zero
 *       DB writes ({@code knowledge.chora_graph_explorer}).</li>
 *   <li>{@code inbox.chora_missing_params} provenance binding ({@code CHORA-INV-03}), rejecting
 *       {@code unbound} and disallowed {@code caller_assumed} parameters fail-closed.</li>
 *   <li>Declarative {@code chora.model-v1} exploratory {@code Life} runway &amp; {@code Askesis}
 *       FSRS templates carrying {@code exploratory_assumptions: true}, ADR-0011 RLS owner
 *       isolation, and Public Garden export blocking.</li>
 * </ul>
 */
class ChoraProjectorAndExploratoryTest {

  private final ObjectMapper json = new ObjectMapper();
  private final PersonalVaultCustodyGuard custodyGuard = new PersonalVaultCustodyGuard();
  private final ChoraExploratoryTemplateService exploratory =
      new ChoraExploratoryTemplateService(custodyGuard, json);

  @Test
  void choraVp1CodecEncodesAndDecodesExact64ByteAlignedBitemporalFramesWithZeroDbWrites() {
    long validAt = Instant.parse("2026-06-01T00:00:00Z").toEpochMilli();
    long knownAt = Instant.parse("2026-12-25T12:00:00Z").toEpochMilli();
    long seed = 20261225L;

    List<NodeRecord> nodes =
        List.of(
            new NodeRecord(1, 12.5f, -4.25f, 0.0f, 3.0f, 0.875f, 2, ChoraVp1Codec.NODE_FLAG_ACTIVE, "Noesis Claim #1"),
            new NodeRecord(2, -8.0f, 16.0f, 1.5f, 2.5f, 0.425f, 2, ChoraVp1Codec.NODE_FLAG_LOGOS_INFERRED, "Logos Proof #2"));
    List<EdgeRecord> edges =
        List.of(
            new EdgeRecord(10, 1, 2, 0.95f, 0.99f, ChoraVp1Codec.EDGE_FLAG_LOGOS_INFERRED, "supports_claim"));

    byte[] frame =
        ChoraVp1Codec.encode(
            ChoraVp1Codec.FLAG_BITEMPORAL | ChoraVp1Codec.FLAG_CENTRALITY_OVERLAY,
            42,
            validAt,
            knownAt,
            seed,
            nodes,
            edges);

    // 1 header (64B) + 2 nodes (128B) + 1 edge (64B) = 256 bytes exact
    assertEquals(64 * 4, frame.length);
    assertEquals(0, frame.length % 64);

    DecodedViewport decoded = ChoraVp1Codec.decode(frame);
    assertEquals("knowledge.chora_graph_explorer", decoded.pluginId());
    assertEquals("stateless_projector", decoded.storage());
    assertTrue(decoded.readOnly());
    assertEquals(0, decoded.dbWrites());
    assertEquals(256, decoded.frameBytes());
    assertEquals(64, decoded.header().recordStride());
    assertEquals(2, decoded.header().nodeCount());
    assertEquals(1, decoded.header().edgeCount());
    assertEquals(42, decoded.header().frameTick());
    assertEquals(validAt, decoded.header().validAtEpochMs());
    assertEquals(knownAt, decoded.header().knownAtEpochMs());
    assertEquals(seed, decoded.header().masterSeed());

    assertEquals(2, decoded.nodes().size());
    assertEquals("Noesis Claim #1", decoded.nodes().get(0).label());
    assertEquals(0.875f, decoded.nodes().get(0).centrality(), 1e-6f);
    assertEquals(1, decoded.edges().size());
    assertEquals("supports_claim", decoded.edges().get(0).predicate());
    assertEquals(ChoraVp1Codec.EDGE_FLAG_LOGOS_INFERRED, decoded.edges().get(0).edgeFlags());

    // Sabotage checks: misaligned buffer, wrong magic, corrupted stride, and NaN float
    assertThrows(ResponseStatusException.class, () -> ChoraVp1Codec.decode(new byte[63]));

    byte[] badMagic = frame.clone();
    badMagic[0] = 'X';
    assertThrows(ResponseStatusException.class, () -> ChoraVp1Codec.decode(badMagic));

    byte[] badStride = frame.clone();
    ByteBuffer.wrap(badStride).order(ByteOrder.LITTLE_ENDIAN).putInt(56, 32);
    assertThrows(ResponseStatusException.class, () -> ChoraVp1Codec.decode(badStride));

    byte[] nanNode = frame.clone();
    ByteBuffer.wrap(nanNode).order(ByteOrder.LITTLE_ENDIAN).putFloat(64 + 8, Float.NaN);
    assertThrows(ResponseStatusException.class, () -> ChoraVp1Codec.decode(nanNode));
  }

  @Test
  void choraMissingParamsCardEnforcesProvenanceBindingAndBlocksDisallowedCallerAssumed()
      throws Exception {
    JsonNode strictRaw =
        json.readTree(
            """
            {
              "schema": "chora.needs_parameters-v1",
              "status": "needs_parameters",
              "model_id": "praxis_worktree_flock_contention",
              "provenance_policy": {
                "allow_caller_assumed": false,
                "halt_on_unbound": true
              },
              "missing_parameters": [
                { "key": "flock_timeout_ms", "type": "u64", "unit": "ms", "description": "Heavy solver flock wait timeout" },
                { "key": "solver_hold_ms_p95", "type": "f64", "unit": "ms", "description": "Measured P95 hold duration" }
              ]
            }
            """);

    InboxCards.NewCard card = ChoraMissingParamsCards.parseAndValidate(strictRaw);
    assertEquals("chora", card.source());
    assertEquals("chora_missing_params", card.kind());
    assertFalse(card.payload().path("allow_caller_assumed").asBoolean());

    // 1. Sabotage: leaving a parameter unbound fails closed with 400 UnboundParameterStillPresent
    InboxException unboundEx =
        assertThrows(
            InboxException.class,
            () ->
                ChoraMissingParamsCards.validateAndBindParameters(
                    card.payload(),
                    List.of(
                        new ParameterBinding("flock_timeout_ms", "30000", "unbound", "", ""),
                        new ParameterBinding("solver_hold_ms_p95", "14200", "metron_attested", "metron://oikos/flock", "sha256:abcd"))));
    assertEquals(HttpStatus.BAD_REQUEST, unboundEx.getStatusCode());
    assertEquals("UnboundParameterStillPresent", unboundEx.getReason());

    // 2. Sabotage: caller_assumed when allow_caller_assumed == false fails closed with 403 ProvenanceRejected
    InboxException assumedEx =
        assertThrows(
            InboxException.class,
            () ->
                ChoraMissingParamsCards.validateAndBindParameters(
                    card.payload(),
                    List.of(
                        new ParameterBinding("flock_timeout_ms", "30000", "caller_assumed", "", ""),
                        new ParameterBinding("solver_hold_ms_p95", "14200", "metron_attested", "metron://oikos/flock", "sha256:abcd"))));
    assertEquals(HttpStatus.FORBIDDEN, assumedEx.getStatusCode());
    assertEquals("ProvenanceRejected", assumedEx.getReason());

    // 3. Sabotage: attested/extracted source_kind without source_ref or source_digest fails closed
    InboxException missingRefEx =
        assertThrows(
            InboxException.class,
            () ->
                ChoraMissingParamsCards.validateAndBindParameters(
                    card.payload(),
                    List.of(
                        new ParameterBinding("flock_timeout_ms", "30000", "ast_extracted", "", ""),
                        new ParameterBinding("solver_hold_ms_p95", "14200", "metron_attested", "metron://oikos/flock", "sha256:abcd"))));
    assertEquals(HttpStatus.BAD_REQUEST, missingRefEx.getStatusCode());
    assertEquals("MissingProvenanceReference", missingRefEx.getReason());

    // 4. Valid provenance binding succeeds and yields deterministic input_provenance_merkle_root
    List<ParameterBinding> validBindings =
        List.of(
            new ParameterBinding(
                "flock_timeout_ms",
                "30000",
                "ast_extracted",
                "repo://Praxis/src/praxis/worktree.py#L42",
                ""),
            new ParameterBinding(
                "solver_hold_ms_p95",
                "14200.0",
                "metron_attested",
                "metron://oikos/flock_p95",
                "sha256:4a8b9c1d"));

    BoundParametersBundle bundleA =
        ChoraMissingParamsCards.validateAndBindParameters(card.payload(), validBindings);
    BoundParametersBundle bundleB =
        ChoraMissingParamsCards.validateAndBindParameters(card.payload(), validBindings);

    assertEquals(bundleA.inputProvenanceMerkleRoot(), bundleB.inputProvenanceMerkleRoot());
    assertTrue(bundleA.inputProvenanceMerkleRoot().startsWith("sha256:"));
    assertFalse(bundleA.exploratoryAssumptions());
    assertEquals(2, bundleA.bindings().size());
  }

  @Test
  void exploratoryLifeAndAskesisTemplatesCarryExploratoryBadgeRlsIsolationAndBlockPublicGarden() {
    var templates = exploratory.listTemplates();
    assertEquals(2, templates.size());
    assertTrue(templates.stream().allMatch(t -> t.allowCallerAssumed() && t.exploratoryAssumptions() && t.publicGardenBlocked()));

    // Life runway stress test hydrated from Metron personal_ledger
    LifeRunwayRequest lifeReq =
        new LifeRunwayRequest(
            24_000.0,
            3_100.0,
            3_200.0,
            "sha256:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
            0.18,
            2_000.0,
            4.0,
            12,
            128,
            9001L,
            null);

    ExploratoryReceipt lifeA = exploratory.runLifeRunwayStressTest(101L, lifeReq);
    ExploratoryReceipt lifeB = exploratory.runLifeRunwayStressTest(101L, lifeReq);

    assertEquals(lifeA.outputSha256(), lifeB.outputSha256(), "Identical seed must yield bit-identical receipt");
    assertTrue(lifeA.exploratoryAssumptions());
    assertTrue(lifeA.allowCallerAssumed());
    assertEquals("personal_vault", lifeA.custodyClass());
    assertEquals("personal_private", lifeA.maxExposure());
    assertEquals("TLP:RED", lifeA.tlp());
    assertTrue(lifeA.publicGardenBlocked());
    assertEquals(12, lifeA.fanSeries().size());
    assertTrue(
        lifeA.provenance().stream()
            .anyMatch(p -> "liquid_reserve_eur".equals(p.key()) && "metron_attested".equals(p.sourceKind())));
    assertTrue(
        lifeA.provenance().stream()
            .anyMatch(p -> "income_shock_probability".equals(p.key()) && "caller_assumed".equals(p.sourceKind())));

    // Askesis FSRS memory-stability review-load forecast
    AskesisFsrsRequest fsrsReq =
        new AskesisFsrsRequest(520, 12.0, 5.8, 0.90, 15, 20.0, 18.0, 14, 128, 9002L, null);
    ExploratoryReceipt fsrs = exploratory.runAskesisFsrsForecast(101L, fsrsReq);

    assertTrue(fsrs.exploratoryAssumptions());
    assertTrue(fsrs.allowCallerAssumed());
    assertEquals("personal_vault", fsrs.custodyClass());
    assertEquals("personal_private", fsrs.maxExposure());
    assertEquals("TLP:RED", fsrs.tlp());
    assertTrue(fsrs.publicGardenBlocked());
    assertEquals(14, fsrs.fanSeries().size());
    assertTrue(fsrs.quantiles().containsKey("daily_minutes_p50"));
    assertTrue(fsrs.quantiles().containsKey("overload_probability"));

    // Unbound slot halts before trajectory 0 with needs_parameters
    ExploratoryReceipt needsParams =
        exploratory.runLifeRunwayStressTest(
            101L,
            new LifeRunwayRequest(null, null, null, null, null, null, null, 12, 64, 9003L, List.of("monthly_burn_eur")));
    assertEquals("needs_parameters", needsParams.status());
    assertEquals(List.of("monthly_burn_eur"), needsParams.missingParameters());
    assertTrue(needsParams.fanSeries().isEmpty());

    // ADR-0011 RLS & cross-tier isolation: owner in personal_vault can read; other owner or other tier blocked (403)
    assertEquals(lifeA.receiptId(), exploratory.readReceipt(101L, "personal_vault", lifeA.receiptId()).receiptId());

    PersonalVaultCustodyGuard.PersonalVaultCustodyException otherOwnerEx =
        assertThrows(
            PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
            () -> exploratory.readReceipt(202L, "personal_vault", lifeA.receiptId()));
    assertEquals(HttpStatus.FORBIDDEN, otherOwnerEx.getStatusCode());
    assertEquals(PersonalVaultCustodyGuard.CODE_CROSS_TIER_RLS_VIOLATION, otherOwnerEx.code());

    PersonalVaultCustodyGuard.PersonalVaultCustodyException crossTierEx =
        assertThrows(
            PersonalVaultCustodyGuard.PersonalVaultCustodyException.class,
            () -> exploratory.readReceipt(101L, "internal_eng", fsrs.receiptId()));
    assertEquals(HttpStatus.FORBIDDEN, crossTierEx.getStatusCode());
    assertEquals(PersonalVaultCustodyGuard.CODE_CROSS_TIER_RLS_VIOLATION, crossTierEx.code());

    // Both Life and Askesis exploratory receipts are barred from Public Garden export
    assertTrue(exploratory.isBlockedFromPublicGarden(lifeA));
    assertTrue(exploratory.isBlockedFromPublicGarden(fsrs));
  }
}
