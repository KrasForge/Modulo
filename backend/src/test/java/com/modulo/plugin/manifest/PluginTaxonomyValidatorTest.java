package com.modulo.plugin.manifest;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.plugin.api.PluginException;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;

/**
 * ADR-0013 (MODULO-220) unit and sabotage tests for {@link PluginTaxonomyValidator}.
 */
class PluginTaxonomyValidatorTest {

  private final PluginTaxonomyValidator validator = new PluginTaxonomyValidator();

  private static final String VALID_SURFACE = """
      {
        "$schema": "https://krasforge.local/schemas/modulo.plugin-v1.json",
        "manifest_api": "modulo.plugin-v1",
        "id": "knowledge.chora_graph_explorer",
        "version": "1.0.0",
        "title": "Chora Bitemporal Graph Explorer",
        "archetype": "surface",
        "hub": "knowledge",
        "off_hours_visible": true,
        "runtime": "first_party",
        "storage": "stateless_projector",
        "max_exposure": "personal_private",
        "engine_bridges": ["noesis:kb:*:read", "chora:viewport:read"],
        "capabilities": ["ui.viewkit_canvas", "core.note.open", "inbox.enqueue_card"],
        "replaces_blueprint": false,
        "owner_isolation_verified": true
      }
      """;

  private static final String VALID_BRIDGE = """
      {
        "manifest_api": "modulo.plugin-v1",
        "id": "platform.bridge_noesis",
        "version": "1.0.0",
        "title": "Noesis mTLS Engine Bridge",
        "archetype": "bridge",
        "hub": "platform",
        "off_hours_visible": true,
        "runtime": "first_party",
        "storage": "stateless_projector",
        "max_exposure": "personal_private",
        "engine_bridges": ["noesis:kb:*:read"],
        "capabilities": ["mtls.engine_rpc", "inbox.enqueue_card"],
        "owner_isolation_verified": true
      }
      """;

  @Test
  void acceptsCanonicalSurfaceAndBridgeManifests() {
    assertEquals(List.of(), validator.validate(PluginTaxonomyValidator.parse(VALID_SURFACE)));
    assertEquals(List.of(), validator.validate(PluginTaxonomyValidator.parse(VALID_BRIDGE)));
  }

  @Test
  void rejectsCoreAsPluginRuntime() {
    String sabotage = VALID_SURFACE.replace("\"first_party\"", "\"core\"");
    List<String> problems = validator.validate(PluginTaxonomyValidator.parse(sabotage));
    assertTrue(problems.stream().anyMatch(p -> p.contains("runtime \"core\" is forbidden")), problems.toString());
  }

  @Test
  void enforcesFailClosedArchetypeToCapabilityMatrix() {
    // surface cannot declare mtls.engine_rpc or export.static_bundle or ui.markdown_fence
    for (String forbidden : List.of("mtls.engine_rpc", "export.static_bundle", "export.tlp_feed", "ui.markdown_fence", "inbox.emit_signed_decision")) {
      String sabotage = VALID_SURFACE.replace("\"core.note.open\"", "\"" + forbidden + "\"");
      List<String> problems = validator.validate(PluginTaxonomyValidator.parse(sabotage));
      assertTrue(
          problems.stream().anyMatch(p -> p.contains("forbidden from declaring capability \"" + forbidden + "\"")),
          "Expected rejection of " + forbidden + " on surface: " + problems);
    }

    // block cannot declare mtls.engine_rpc, export.static_bundle, core.note.stage_draft, or ui.hub_panel
    String blockBase = """
        {
          "manifest_api": "modulo.plugin-v1",
          "id": "knowledge.test_block",
          "version": "1.0.0",
          "title": "Test Block",
          "archetype": "block",
          "hub": "knowledge",
          "off_hours_visible": true,
          "runtime": "first_party",
          "storage": "stateless_projector",
          "max_exposure": "public_eligible",
          "capabilities": ["ui.markdown_fence", "REPLACE_CAP"],
          "owner_isolation_verified": true
        }
        """;
    for (String forbidden : List.of("mtls.engine_rpc", "export.static_bundle", "core.note.stage_draft", "ui.hub_panel", "outbox.enqueue_praxis_trigger")) {
      List<String> problems = validator.validate(PluginTaxonomyValidator.parse(blockBase.replace("REPLACE_CAP", forbidden)));
      assertTrue(
          problems.stream().anyMatch(p -> p.contains("forbidden from declaring capability \"" + forbidden + "\"")),
          "Expected rejection of " + forbidden + " on block: " + problems);
    }

    // hook cannot declare ui.* or mtls.engine_rpc or export.*
    String hookBase = """
        {
          "manifest_api": "modulo.plugin-v1",
          "id": "platform.hook_test",
          "version": "1.0.0",
          "title": "Test Hook",
          "archetype": "hook",
          "hub": "platform",
          "off_hours_visible": true,
          "runtime": "first_party",
          "storage": "stateless_projector",
          "max_exposure": "personal_private",
          "capabilities": ["outbox.enqueue_praxis_trigger", "REPLACE_CAP"],
          "owner_isolation_verified": true
        }
        """;
    for (String forbidden : List.of("ui.hub_panel", "ui.viewkit_canvas", "ui.markdown_fence", "mtls.engine_rpc", "export.static_bundle", "core.note.read")) {
      List<String> problems = validator.validate(PluginTaxonomyValidator.parse(hookBase.replace("REPLACE_CAP", forbidden)));
      assertTrue(
          problems.stream().anyMatch(p -> p.contains("forbidden from declaring capability \"" + forbidden + "\"")),
          "Expected rejection of " + forbidden + " on hook: " + problems);
    }
  }

  @Test
  void rejectsUnknownCapabilitiesAndUnknownJsonFields() {
    String unknownCap = VALID_SURFACE.replace("\"core.note.open\"", "\"shell.exec\"");
    List<String> problems = validator.validate(PluginTaxonomyValidator.parse(unknownCap));
    assertTrue(problems.stream().anyMatch(p -> p.contains("Unknown capability \"shell.exec\"")), problems.toString());

    String unknownField = VALID_SURFACE.replace("\"replaces_blueprint\": false,", "\"backdoor_script\": \"eval(1)\",");
    assertThrows(IllegalArgumentException.class, () -> PluginTaxonomyValidator.parse(unknownField));
  }

  @Test
  void enforcesHubAndStorageStructuralRules() {
    // card outside inbox is refused
    String strayCard = """
        {
          "manifest_api": "modulo.plugin-v1",
          "id": "inbox.stray_card",
          "version": "1.0.0",
          "title": "Stray Card",
          "archetype": "card",
          "hub": "knowledge",
          "off_hours_visible": true,
          "runtime": "first_party",
          "storage": "core_typed",
          "max_exposure": "personal_private",
          "capabilities": ["inbox.emit_signed_decision"],
          "owner_isolation_verified": true
        }
        """;
    assertTrue(validator.validate(PluginTaxonomyValidator.parse(strayCard)).stream()
        .anyMatch(p -> p.contains("hub \"inbox\"")));

    // bridge storing local tables is refused
    String statefulBridge = VALID_BRIDGE.replace("\"stateless_projector\"", "\"isolated_schema\"");
    assertTrue(validator.validate(PluginTaxonomyValidator.parse(statefulBridge)).stream()
        .anyMatch(p -> p.contains("stateless_projector")));

    // media hub plugin reaching Noesis is refused (MODULO-INV-04)
    String mediaNoesis = VALID_SURFACE
        .replace("\"knowledge.chora_graph_explorer\"", "\"media.noesis_leak\"")
        .replace("\"knowledge\"", "\"media\"");
    assertTrue(validator.validate(PluginTaxonomyValidator.parse(mediaNoesis)).stream()
        .anyMatch(p -> p.contains("MODULO-INV-04")));

    // isolated_schema without ADR or owner_isolation_verified is refused
    String unverifiedSchema = VALID_SURFACE
        .replace("\"stateless_projector\"", "\"isolated_schema\"")
        .replace("\"owner_isolation_verified\": true", "\"owner_isolation_verified\": false");
    List<String> schemaProblems = validator.validate(PluginTaxonomyValidator.parse(unverifiedSchema));
    assertTrue(schemaProblems.stream().anyMatch(p -> p.contains("owner_isolation_verified")));
    assertTrue(schemaProblems.stream().anyMatch(p -> p.contains("adr_reference")));
  }

  @Test
  void loadDirectoryFailsClosedOnInvalidOrMismatchedFolder(@TempDir Path tempDir) throws Exception {
    Path badDir = tempDir.resolve("wrong.folder_name");
    Files.createDirectories(badDir);
    Files.writeString(badDir.resolve("plugin.manifest.json"), VALID_SURFACE);

    PluginException ex = assertThrows(PluginException.class, () -> validator.loadDirectory(tempDir));
    assertTrue(ex.getMessage().contains("must match manifest id"), ex.getMessage());

    Path goodRoot = tempDir.resolve("valid");
    Path goodDir = goodRoot.resolve("knowledge.chora_graph_explorer");
    Files.createDirectories(goodDir);
    Files.writeString(goodDir.resolve("plugin.manifest.json"), VALID_SURFACE);

    var loaded = validator.loadDirectory(goodRoot);
    assertEquals(1, loaded.size());
    assertTrue(validator.find("knowledge.chora_graph_explorer").isPresent());
  }

  @Test
  void allFirstPartySharedPluginManifestsValidateAcrossAllArchetypesAndHubs() throws Exception {
    var loaded = validator.loadDefaultDirectory();
    assertEquals(45, loaded.size(), "Expected 45 first-party manifests, found " + loaded.size());

    // Verify ADR-0014 (MODULO-224) observability plugins are registered with exact custody & storage contracts
    PluginTaxonomyManifest traceInspector = loaded.get("platform.trace_inspector");
    assertNotNull(traceInspector, "Missing platform.trace_inspector manifest");
    assertEquals("surface", traceInspector.archetype());
    assertEquals("work_missions", traceInspector.hub());
    assertEquals("stateless_projector", traceInspector.storage());
    assertEquals("personal_private", traceInspector.maxExposure());
    assertEquals("first_party", traceInspector.runtime());
    assertEquals(Boolean.FALSE, traceInspector.offHoursVisible());
    assertFalse(traceInspector.hasCapability("mtls.engine_rpc"));
    assertTrue(traceInspector.engineBridges().containsAll(
        List.of("praxis:traces:read", "noesis:receipts:read", "logos:receipts:read")));

    PluginTaxonomyManifest agentAnomaly = loaded.get("inbox.agent_anomaly");
    assertNotNull(agentAnomaly, "Missing inbox.agent_anomaly manifest");
    assertEquals("card", agentAnomaly.archetype());
    assertEquals("inbox", agentAnomaly.hub());
    assertEquals("core_typed", agentAnomaly.storage());
    assertEquals("personal_private", agentAnomaly.maxExposure());
    assertEquals("first_party", agentAnomaly.runtime());
    assertEquals(Boolean.FALSE, agentAnomaly.offHoursVisible());
    assertTrue(agentAnomaly.hasCapability("inbox.emit_signed_decision"));
    assertTrue(agentAnomaly.hasCapability("outbox.enqueue_praxis_trigger"));

    // Verify ADR-0015 (BASANOS-235/249/250) Basanos triage card & bridge scopes
    PluginTaxonomyManifest basanosTriage = loaded.get("inbox.basanos_finding_triage");
    assertNotNull(basanosTriage, "Missing inbox.basanos_finding_triage manifest");
    assertEquals("card", basanosTriage.archetype());
    assertEquals("inbox", basanosTriage.hub());
    assertEquals("tlp_restricted", basanosTriage.maxExposure());
    assertTrue(basanosTriage.engineBridges().containsAll(List.of("basanos:findings:read", "basanos:leads:read")));
    assertTrue(basanosTriage.hasCapability("inbox.emit_signed_decision"));

    PluginTaxonomyManifest basanosBridge = loaded.get("platform.bridge_basanos");
    assertNotNull(basanosBridge, "Missing platform.bridge_basanos manifest");
    assertTrue(basanosBridge.engineBridges().containsAll(
        List.of("basanos:findings:read", "basanos:leads:read", "basanos:disclosures:read", "basanos:fork_delta:read")));

    // Verify Domain I v3.0 (MEV-112) alpha-promotion review card & Praxis/Basanos read bridge scopes
    PluginTaxonomyManifest domainIAlpha = loaded.get("inbox.domain_i_alpha_review");
    assertNotNull(domainIAlpha, "Missing inbox.domain_i_alpha_review manifest");
    assertEquals("card", domainIAlpha.archetype());
    assertEquals("inbox", domainIAlpha.hub());
    assertEquals("core_typed", domainIAlpha.storage());
    assertEquals("personal_private", domainIAlpha.maxExposure());
    assertEquals("first_party", domainIAlpha.runtime());
    assertEquals(Boolean.FALSE, domainIAlpha.offHoursVisible());
    assertTrue(domainIAlpha.hasCapability("inbox.emit_signed_decision"));
    assertTrue(domainIAlpha.hasCapability("outbox.enqueue_praxis_trigger"));
    assertTrue(domainIAlpha.engineBridges().containsAll(List.of("praxis:mev:read", "basanos:fork_delta:read")));

    PluginTaxonomyManifest praxisBridge = loaded.get("platform.bridge_praxis");
    assertNotNull(praxisBridge, "Missing platform.bridge_praxis manifest");
    assertTrue(praxisBridge.engineBridges().contains("praxis:mev:read"));

    // Verify Domain IV (ADR-0018, MORPHE-117) hardware sign-off card & Morphe/Chora bridge scopes
    PluginTaxonomyManifest domainIVSignoff = loaded.get("inbox.domain_iv_signoff");
    assertNotNull(domainIVSignoff, "Missing inbox.domain_iv_signoff manifest");
    assertEquals("card", domainIVSignoff.archetype());
    assertEquals("inbox", domainIVSignoff.hub());
    assertEquals("core_typed", domainIVSignoff.storage());
    assertEquals("personal_private", domainIVSignoff.maxExposure());
    assertEquals("first_party", domainIVSignoff.runtime());
    assertEquals(Boolean.FALSE, domainIVSignoff.offHoursVisible());
    assertTrue(domainIVSignoff.hasCapability("inbox.emit_signed_decision"));
    assertTrue(domainIVSignoff.engineBridges().containsAll(List.of("morphe:signoff:read", "chora:physics:read")));

    PluginTaxonomyManifest morpheBridge = loaded.get("platform.bridge_morphe");
    assertNotNull(morpheBridge, "Missing platform.bridge_morphe manifest");
    assertTrue(morpheBridge.engineBridges().contains("morphe:signoff:read"));

    PluginTaxonomyManifest choraBridge = loaded.get("platform.bridge_chora");
    assertNotNull(choraBridge, "Missing platform.bridge_chora manifest");
    assertTrue(choraBridge.engineBridges().containsAll(
        List.of("chora:viewport:read", "chora:physics:read", "chora:csr:read", "chora:sweep:read", "chora:receipt:read", "chora:model:read")));

    // Verify ADR-0017 (MODULO-230) Chora stateless projectors & missing-params Inbox card
    PluginTaxonomyManifest choraExplorer = loaded.get("knowledge.chora_graph_explorer");
    assertNotNull(choraExplorer, "Missing knowledge.chora_graph_explorer manifest");
    assertEquals("surface", choraExplorer.archetype());
    assertEquals("knowledge", choraExplorer.hub());
    assertEquals("stateless_projector", choraExplorer.storage());
    assertTrue(choraExplorer.engineBridges().containsAll(List.of("chora:viewport:read", "chora:csr:read")));

    PluginTaxonomyManifest simEnvelopeBlock = loaded.get("engineering.sim_envelope_block");
    assertNotNull(simEnvelopeBlock, "Missing engineering.sim_envelope_block manifest");
    assertEquals("block", simEnvelopeBlock.archetype());
    assertEquals("work_missions", simEnvelopeBlock.hub());
    assertEquals("stateless_projector", simEnvelopeBlock.storage());
    assertEquals("personal_private", simEnvelopeBlock.maxExposure());
    assertTrue(simEnvelopeBlock.hasCapability("ui.markdown_fence"));
    assertTrue(simEnvelopeBlock.engineBridges().containsAll(List.of("chora:receipt:read", "chora:sweep:read")));

    PluginTaxonomyManifest choraMissingParams = loaded.get("inbox.chora_missing_params");
    assertNotNull(choraMissingParams, "Missing inbox.chora_missing_params manifest");
    assertEquals("card", choraMissingParams.archetype());
    assertEquals("inbox", choraMissingParams.hub());
    assertEquals("core_typed", choraMissingParams.storage());
    assertEquals("personal_private", choraMissingParams.maxExposure());
    assertTrue(choraMissingParams.hasCapability("inbox.emit_signed_decision"));
    assertTrue(choraMissingParams.engineBridges().contains("chora:model:read"));

    var archetypes = loaded.values().stream().map(PluginTaxonomyManifest::archetype).collect(java.util.stream.Collectors.toSet());
    var hubs = loaded.values().stream().map(PluginTaxonomyManifest::hub).collect(java.util.stream.Collectors.toSet());
    assertEquals(PluginTaxonomyValidator.ARCHETYPES, archetypes, "All 7 archetypes must be represented");
    assertEquals(PluginTaxonomyValidator.HUBS, hubs, "All 6 UI hubs + platform must be represented");

    // Verify ADR-0021 (LOGOS-226, 227, 238) Logos bridge & stateless workbench manifests
    PluginTaxonomyManifest logosBridge = loaded.get("platform.bridge_logos");
    assertNotNull(logosBridge, "Missing platform.bridge_logos manifest");
    assertTrue(logosBridge.engineBridges().containsAll(
        List.of("logos:receipts:read", "logos:arch:read", "logos:lowering:read", "logos:solver:run", "logos:clingo:run")));

    PluginTaxonomyManifest logosProofWorkbench = loaded.get("engineering.logos_proof_workbench");
    assertNotNull(logosProofWorkbench, "Missing engineering.logos_proof_workbench manifest");
    assertEquals("surface", logosProofWorkbench.archetype());
    assertEquals("work_missions", logosProofWorkbench.hub());
    assertEquals("stateless_projector", logosProofWorkbench.storage());
    assertFalse(logosProofWorkbench.hasCapability("mtls.engine_rpc"));
    assertTrue(logosProofWorkbench.engineBridges().containsAll(
        List.of("logos:receipts:read", "logos:arch:read", "logos:witness:read", "logos:envelope:read")));

    PluginTaxonomyManifest glossaLoweringDiff = loaded.get("engineering.glossa_lowering_diff");
    assertNotNull(glossaLoweringDiff, "Missing engineering.glossa_lowering_diff manifest");
    assertEquals("surface", glossaLoweringDiff.archetype());
    assertEquals("work_missions", glossaLoweringDiff.hub());
    assertEquals("stateless_projector", glossaLoweringDiff.storage());
    assertFalse(glossaLoweringDiff.hasCapability("mtls.engine_rpc"));
    assertTrue(glossaLoweringDiff.engineBridges().containsAll(List.of("logos:lowering:read", "logos:receipts:read")));

    PluginTaxonomyManifest optSolverDesk = loaded.get("data_science.optimization_solver_desk");
    assertNotNull(optSolverDesk, "Missing data_science.optimization_solver_desk manifest");
    assertEquals("surface", optSolverDesk.archetype());
    assertEquals("work_missions", optSolverDesk.hub());
    assertEquals("stateless_projector", optSolverDesk.storage());
    assertFalse(optSolverDesk.hasCapability("mtls.engine_rpc"));
    assertTrue(optSolverDesk.engineBridges().containsAll(List.of("logos:solver:run", "logos:clingo:run")));

    // Verify ADR-0022 (LAPLACE-313) Laplace bridge, trace viewer (#062), & incident postmortem desk (#070)
    PluginTaxonomyManifest laplaceBridge = loaded.get("platform.bridge_laplace");
    assertNotNull(laplaceBridge, "Missing platform.bridge_laplace manifest");
    assertTrue(laplaceBridge.engineBridges().containsAll(
        List.of("laplace:transcripts:read", "laplace:slices:read", "laplace:receipts:read", "laplace:capsules:read", "laplace:cosim:read")));

    PluginTaxonomyManifest laplaceTraceViewer = loaded.get("engineering.laplace_trace_viewer");
    assertNotNull(laplaceTraceViewer, "Missing engineering.laplace_trace_viewer manifest");
    assertEquals("surface", laplaceTraceViewer.archetype());
    assertEquals("work_missions", laplaceTraceViewer.hub());
    assertEquals("stateless_projector", laplaceTraceViewer.storage());
    assertEquals("tlp_restricted", laplaceTraceViewer.maxExposure());
    assertFalse(laplaceTraceViewer.hasCapability("mtls.engine_rpc"));
    assertTrue(laplaceTraceViewer.engineBridges().containsAll(
        List.of("laplace:transcripts:read", "laplace:slices:read", "laplace:receipts:read", "laplace:cosim:read")));

    PluginTaxonomyManifest postmortemDesk = loaded.get("engineering.incident_postmortem_desk");
    assertNotNull(postmortemDesk, "Missing engineering.incident_postmortem_desk manifest");
    assertEquals("surface", postmortemDesk.archetype());
    assertEquals("work_missions", postmortemDesk.hub());
    assertEquals("core_typed", postmortemDesk.storage());
    assertEquals("tlp_restricted", postmortemDesk.maxExposure());
    assertFalse(postmortemDesk.hasCapability("mtls.engine_rpc"));
    assertTrue(postmortemDesk.engineBridges().containsAll(
        List.of("laplace:receipts:read", "laplace:capsules:read", "basanos:findings:read")));

    // Verify all 8 sibling engine bridges are registered as first_party bridge plugins
    for (String bridgeId : List.of(
        "platform.bridge_noesis",
        "platform.bridge_chora",
        "platform.bridge_praxis",
        "platform.bridge_metron",
        "platform.bridge_basanos",
        "platform.bridge_morphe",
        "platform.bridge_logos",
        "platform.bridge_laplace")) {
      PluginTaxonomyManifest bridge = loaded.get(bridgeId);
      assertNotNull(bridge, "Missing bridge manifest: " + bridgeId);
      assertEquals("bridge", bridge.archetype());
      assertEquals("platform", bridge.hub());
      assertEquals("stateless_projector", bridge.storage());
      assertTrue(bridge.hasCapability("mtls.engine_rpc"));
    }

    // Verify non-bridge plugins never hold mtls.engine_rpc
    for (PluginTaxonomyManifest manifest : loaded.values()) {
      if (!"bridge".equals(manifest.archetype())) {
        assertFalse(
            manifest.hasCapability("mtls.engine_rpc"),
            "Non-bridge plugin must not hold mtls.engine_rpc: " + manifest.id());
      }
    }
  }
}
