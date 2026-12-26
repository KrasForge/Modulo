package com.modulo.plugin.manager;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.plugin.api.PluginException;
import com.modulo.plugin.manifest.PluginTaxonomyManifest;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import java.util.List;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * ADR-0013 (MODULO-222) tests enforcing that ONLY registered {@code archetype = "bridge"}
 * first-party plugins ({@code platform.bridge_*}) may invoke direct mTLS sibling engine RPC.
 */
class EngineBridgePolicyTest {

  private PluginTaxonomyValidator validator;
  private EngineBridgePolicy policy;

  @BeforeEach
  void setUp() throws Exception {
    validator = new PluginTaxonomyValidator();
    validator.loadDefaultDirectory();
    policy = new EngineBridgePolicy(validator);
  }

  @ParameterizedTest
  @ValueSource(strings = {"noesis", "chora", "praxis", "metron", "basanos", "morphe", "logos", "laplace"})
  void registeredBridgePluginsMayInvokeTheirOwnSiblingEngine(String engine) {
    assertDoesNotThrow(() -> policy.assertDirectEngineRpcAllowed("platform.bridge_" + engine, engine));
  }

  @Test
  void nonBridgePluginsAreRejectedFromDirectMtlsEngineRpc() {
    for (String nonBridge : List.of(
        "knowledge.chora_graph_explorer", // surface
        "knowledge.noesis_evidence_block", // block
        "inbox.praxis_effect_release", // card
        "security.stix_taxii_ingest", // ingest
        "knowledge.public_garden_exporter", // publish
        "platform.hook_capture_triage", // hook
        "life.finance_ledger_view", // surface
        "platform.trace_inspector", // ADR-0014 read-only surface
        "inbox.agent_anomaly", // ADR-0014 inbox card
        "inbox.domain_i_alpha_review", // Domain I v3.0 (MEV-112) inbox card
        "inbox.domain_iv_signoff", // Domain IV (ADR-0018, MORPHE-117) inbox card
        "engineering.sim_envelope_block", // ADR-0017 (MODULO-230) simulation fence block
        "inbox.chora_missing_params", // ADR-0017 (MODULO-230) missing-params inbox card
        "engineering.logos_proof_workbench", // ADR-0021 (#059) stateless proof projector
        "engineering.glossa_lowering_diff", // ADR-0021 (#060) stateless lowering diff projector
        "data_science.optimization_solver_desk", // ADR-0021 (#100) optimization desk
        "engineering.laplace_trace_viewer", // ADR-0022 (#062) stateless trace projector
        "engineering.incident_postmortem_desk" // ADR-0022 (#070) incident postmortem desk
    )) {
      PluginException ex = assertThrows(
          PluginException.class,
          () -> policy.assertDirectEngineRpcAllowed(nonBridge, "noesis"));
      assertTrue(ex.getMessage().contains("only archetype=\"bridge\""), nonBridge + ": " + ex.getMessage());
    }
  }

  @Test
  void bridgeCannotCrossCallDifferentSiblingEngineOrUnknownEngine() {
    PluginException wrongEngine = assertThrows(
        PluginException.class,
        () -> policy.assertDirectEngineRpcAllowed("platform.bridge_chora", "noesis"));
    assertTrue(wrongEngine.getMessage().contains("expected \"platform.bridge_noesis\""), wrongEngine.getMessage());

    PluginException unknownEngine = assertThrows(
        PluginException.class,
        () -> policy.assertDirectEngineRpcAllowed("platform.bridge_noesis", "rogue_engine"));
    assertTrue(unknownEngine.getMessage().contains("Unknown sibling engine"), unknownEngine.getMessage());

    PluginException unregistered = assertThrows(
        PluginException.class,
        () -> policy.assertDirectEngineRpcAllowed("platform.bridge_fake", "noesis"));
    assertTrue(unregistered.getMessage().contains("not registered"), unregistered.getMessage());
  }

  @Test
  void nonBridgePluginsRouteDelegatedCallsThroughRegisteredBridgeOnlyWithinDeclaredScopes() throws Exception {
    PluginTaxonomyManifest bridge =
        policy.resolveDelegatedBridge("knowledge.chora_graph_explorer", "noesis", "noesis:kb:main:read");
    assertEquals("platform.bridge_noesis", bridge.id());

    PluginTaxonomyManifest choraBridge =
        policy.resolveDelegatedBridge("knowledge.chora_graph_explorer", "chora", "chora:viewport:read");
    assertEquals("platform.bridge_chora", choraBridge.id());

    // ADR-0014 Trace Inspector routes strictly through registered Praxis & Noesis bridges
    PluginTaxonomyManifest praxisBridge =
        policy.resolveDelegatedBridge("platform.trace_inspector", "praxis", "praxis:traces:read");
    assertEquals("platform.bridge_praxis", praxisBridge.id());

    PluginTaxonomyManifest noesisReceiptBridge =
        policy.resolveDelegatedBridge("platform.trace_inspector", "noesis", "noesis:receipts:read");
    assertEquals("platform.bridge_noesis", noesisReceiptBridge.id());

    // ADR-0015 Basanos finding triage & p4 --leads-only prioritization route strictly through platform.bridge_basanos
    PluginTaxonomyManifest basanosFindingsBridge =
        policy.resolveDelegatedBridge("inbox.basanos_finding_triage", "basanos", "basanos:findings:read");
    assertEquals("platform.bridge_basanos", basanosFindingsBridge.id());

    PluginTaxonomyManifest basanosLeadsBridge =
        policy.resolveDelegatedBridge("inbox.basanos_finding_triage", "basanos", "basanos:leads:read");
    assertEquals("platform.bridge_basanos", basanosLeadsBridge.id());

    // Domain I v3.0 (MEV-112) alpha-promotion review card routes strictly through Praxis & Basanos bridges
    PluginTaxonomyManifest domainIPraxisBridge =
        policy.resolveDelegatedBridge("inbox.domain_i_alpha_review", "praxis", "praxis:mev:read");
    assertEquals("platform.bridge_praxis", domainIPraxisBridge.id());

    PluginTaxonomyManifest domainIBasanosBridge =
        policy.resolveDelegatedBridge("inbox.domain_i_alpha_review", "basanos", "basanos:fork_delta:read");
    assertEquals("platform.bridge_basanos", domainIBasanosBridge.id());

    // Domain IV (MORPHE-117) hardware sign-off card routes strictly through Morphe & Chora bridges
    PluginTaxonomyManifest domainIVMorpheBridge =
        policy.resolveDelegatedBridge("inbox.domain_iv_signoff", "morphe", "morphe:signoff:read");
    assertEquals("platform.bridge_morphe", domainIVMorpheBridge.id());

    PluginTaxonomyManifest domainIVChoraBridge =
        policy.resolveDelegatedBridge("inbox.domain_iv_signoff", "chora", "chora:physics:read");
    assertEquals("platform.bridge_chora", domainIVChoraBridge.id());

    // ADR-0017 (MODULO-230) Chora projectors & missing-params card route strictly via platform.bridge_chora
    assertEquals(
        "platform.bridge_chora",
        policy.resolveDelegatedBridge("knowledge.chora_graph_explorer", "chora", "chora:csr:read").id());
    assertEquals(
        "platform.bridge_chora",
        policy.resolveDelegatedBridge("engineering.sim_envelope_block", "chora", "chora:receipt:read").id());
    assertEquals(
        "platform.bridge_chora",
        policy.resolveDelegatedBridge("inbox.chora_missing_params", "chora", "chora:model:read").id());
    assertEquals(
        "platform.bridge_metron",
        policy.resolveDelegatedBridge("inbox.chora_missing_params", "metron", "metron:personal_ledger:read").id());

    // ADR-0021 (LOGOS-226, 227, 238) Logos projectors & optimization desk route strictly via platform.bridge_logos
    assertEquals(
        "platform.bridge_logos",
        policy.resolveDelegatedBridge("engineering.logos_proof_workbench", "logos", "logos:receipts:read").id());
    assertEquals(
        "platform.bridge_logos",
        policy.resolveDelegatedBridge("engineering.glossa_lowering_diff", "logos", "logos:lowering:read").id());
    assertEquals(
        "platform.bridge_logos",
        policy.resolveDelegatedBridge("data_science.optimization_solver_desk", "logos", "logos:solver:run").id());

    // ADR-0022 (LAPLACE-313) Laplace trace viewer (#062), postmortem desk (#070), & Basanos #045 route via platform.bridge_laplace
    assertEquals(
        "platform.bridge_laplace",
        policy.resolveDelegatedBridge("engineering.laplace_trace_viewer", "laplace", "laplace:transcripts:read").id());
    assertEquals(
        "platform.bridge_laplace",
        policy.resolveDelegatedBridge("engineering.laplace_trace_viewer", "laplace", "laplace:slices:read").id());
    assertEquals(
        "platform.bridge_laplace",
        policy.resolveDelegatedBridge("engineering.incident_postmortem_desk", "laplace", "laplace:capsules:read").id());
    assertEquals(
        "platform.bridge_laplace",
        policy.resolveDelegatedBridge("inbox.basanos_finding_triage", "laplace", "laplace:receipts:read").id());

    // Undeclared scope is rejected fail-closed
    PluginException undeclared = assertThrows(
        PluginException.class,
        () -> policy.resolveDelegatedBridge("life.home_inventory_view", "noesis", "noesis:kb:main:read"));
    assertTrue(undeclared.getMessage().contains("did not declare engine_bridges scope"), undeclared.getMessage());

    // Media plugin can never reach Noesis
    PluginException mediaLeak = assertThrows(
        PluginException.class,
        () -> policy.resolveDelegatedBridge("media.leisure_packs_view", "noesis", "noesis:kb:main:read"));
    assertTrue(mediaLeak.getMessage().contains("did not declare engine_bridges scope"), mediaLeak.getMessage());
  }
}
