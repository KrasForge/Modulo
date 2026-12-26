package com.modulo.plugin.manifest;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/**
 * ADR-0020 unit and sabotage tests for {@link ClosedWorldRegistryValidator}:
 * verifies exact 200 canonical plugins across all 16 packs, Closure Gate against Plugin #201,
 * stateless projector read-only invariant, WASM zero-ambient-authority, and SAB-LIFE-03 direct
 * DB/FS bypass refusal.
 */
class ClosedWorldRegistryValidatorTest {

  private final ClosedWorldRegistryValidator validator = new ClosedWorldRegistryValidator();
  private final ObjectMapper json = new ObjectMapper();

  @Test
  void loadsAndValidatesExact200CanonicalPluginsAcross16Packs() throws Exception {
    ClosedWorldRegistryValidator.RegistrySnapshot snapshot = validator.loadDefaultRegistry();
    assertEquals(200, snapshot.pluginCount());
    assertEquals(ClosedWorldRegistryValidator.PACK_QUOTAS, snapshot.packCounts());

    // Verify exact contiguous #001..#200 slots & boundary canonical plugins
    assertEquals("notes.markdown_editor", snapshot.numberToId().get(1));
    assertEquals("inbox.mev_alpha_promoter", snapshot.numberToId().get(46));
    assertEquals("inbox.morphe_layout_reviewer", snapshot.numberToId().get(50));
    assertEquals("engineering.praxis_graph_monitor", snapshot.numberToId().get(55));
    assertEquals("workflows.wasm_polyglot_runner", snapshot.numberToId().get(84));
    assertEquals("physical.home_iot_energy_bridge", snapshot.numberToId().get(173));
    assertEquals("physical.weather_environmental_feed", snapshot.numberToId().get(180));
    assertEquals("lab_bench.parts_bom_fab_manager", snapshot.numberToId().get(181));
    assertEquals("lab_bench.mechatronics_fab_notebook", snapshot.numberToId().get(186));
    assertEquals("core_ops.tlp_custody_firewall", snapshot.numberToId().get(187));
    assertEquals("core_ops.custom_entity_builder", snapshot.numberToId().get(190));
    assertEquals("core_ops.self_audit_telemetry", snapshot.numberToId().get(200));

    // Legacy alias lookup resolves to canonical ADR-0020 slot
    var resolved = validator.findCanonicalPlugin(snapshot, "inbox.domain_iv_signoff");
    assertTrue(resolved.isPresent());
    assertEquals("inbox.morphe_layout_reviewer", resolved.get().path("id").asText());

    // ADR-0017 (MODULO-230) plugins resolve inside the exact 200-plugin closed-world registry
    assertEquals(
        "knowledge.chora_graph_explorer",
        validator.findCanonicalPlugin(snapshot, "knowledge.chora_graph_explorer").orElseThrow().path("id").asText());
    assertEquals(
        "engineering.chora_sweep_dashboard",
        validator.findCanonicalPlugin(snapshot, "engineering.sim_envelope_block").orElseThrow().path("id").asText());
    assertEquals(
        "inbox.unified_triage_queue",
        validator.findCanonicalPlugin(snapshot, "inbox.chora_missing_params").orElseThrow().path("id").asText());

    // ADR-0021 (LOGOS-223, 226, 227, 238) canonical slots preserve exact 200-plugin closure & 0 SQL writes
    assertEquals("execution.clingo_cycle_planner", snapshot.numberToId().get(33));
    assertEquals("inbox.unified_triage_queue", snapshot.numberToId().get(43));
    assertEquals("engineering.logos_proof_workbench", snapshot.numberToId().get(59));
    assertEquals("engineering.glossa_lowering_diff", snapshot.numberToId().get(60));
    assertEquals("data_science.optimization_solver_desk", snapshot.numberToId().get(100));
    for (String projectorId : List.of("engineering.logos_proof_workbench", "engineering.glossa_lowering_diff")) {
      JsonNode node = snapshot.pluginsById().get(projectorId);
      assertEquals("stateless_projector", node.path("custody").path("role").asText());
      assertEquals(0, node.path("custody").path("sql_write_permissions").size());
    }

    // ADR-0022 (LAPLACE-313) canonical slots (#045, #062, #070) preserve exact 200-plugin closure & #062 0 SQL writes
    assertEquals("inbox.basanos_severity_judge", snapshot.numberToId().get(45));
    assertEquals("engineering.laplace_trace_viewer", snapshot.numberToId().get(62));
    assertEquals("engineering.incident_postmortem_desk", snapshot.numberToId().get(70));
    JsonNode laplaceViewer = snapshot.pluginsById().get("engineering.laplace_trace_viewer");
    assertEquals("stateless_projector", laplaceViewer.path("custody").path("role").asText());
    assertEquals(0, laplaceViewer.path("custody").path("sql_write_permissions").size());
    assertEquals(
        "inbox.basanos_severity_judge",
        validator.findCanonicalPlugin(snapshot, "inbox.basanos_finding_triage").orElseThrow().path("id").asText());
  }

  @Test
  void closureGateBlocksPlugin201UnlessExplicitAdrAmendmentIsProvided() throws Exception {
    ClosedWorldRegistryValidator.RegistrySnapshot snapshot = validator.loadDefaultRegistry();
    JsonNode plugin201 =
        json.readTree("""
            {
              "plugin_number": 201,
              "id": "notes.sprawl_201",
              "pack": "notes",
              "version": "2.0.0",
              "runtime": {
                "plugin_type": "INTERNAL",
                "wasm_fuel_limit": null,
                "external_nats_subject_prefix": null
              },
              "custody": {
                "role": "core_vault_entity",
                "default_tlp": "TLP:RED",
                "allowed_enclaves": ["personal_vault"],
                "forbidden_enclaves": ["public_publish"],
                "allow_cloud_llm": false,
                "allow_outbound_network": false,
                "requires_ed25519_signature": false
              },
              "surfaces": {
                "declared": ["view"],
                "views": ["sprawl_201_view"],
                "workflow_nodes": [],
                "mcp_tools": [],
                "widgets": []
              },
              "legacy_aliases": [],
              "telemetry": {
                "otlp_zero_content": true,
                "span_prefix": "aristoteles.modulo.notes.sprawl_201"
              }
            }
            """);

    // Without ADR amendment -> blocked with CLOSED_WORLD_PLUGIN_201_BLOCKED
    var blocked = validator.evaluatePluginAdmission(snapshot, plugin201, null);
    assertTrue(
        blocked.stream()
            .anyMatch(v -> ClosedWorldRegistryValidator.CODE_PLUGIN_201_BLOCKED.equals(v.code())),
        "Expected CLOSED_WORLD_PLUGIN_201_BLOCKED, got: " + blocked);

    // Partial/incomplete amendment still fails closed
    var weakAmendment =
        new ClosedWorldRegistryValidator.AdrAmendment(
            "ADR-0021", "Needs custom plugin", true, false, true);
    var stillBlocked = validator.evaluatePluginAdmission(snapshot, plugin201, weakAmendment);
    assertTrue(
        stillBlocked.stream()
            .anyMatch(v -> ClosedWorldRegistryValidator.CODE_PLUGIN_201_BLOCKED.equals(v.code())));

    // Valid full ADR amendment proving escape hatches (#190, #084, #092) cannot satisfy it passes
    var validAmendment =
        new ClosedWorldRegistryValidator.AdrAmendment(
            "ADR-0021",
            "Kernel-level capability proven irreducible to #190, #084, or #092.",
            true,
            true,
            true);
    var admitted = validator.evaluatePluginAdmission(snapshot, plugin201, validAmendment);
    assertEquals(List.of(), admitted, "Expected valid ADR amendment to unblock #201: " + admitted);

    // Also verify full-registry check rejects a 201-entry JSON array without amendment
    Path regPath =
        Files.exists(Path.of("shared/plugins/closed-world-registry-200.json"))
            ? Path.of("shared/plugins/closed-world-registry-200.json")
            : Path.of("../shared/plugins/closed-world-registry-200.json");
    ObjectNode mutated = (ObjectNode) json.readTree(Files.readString(regPath, StandardCharsets.UTF_8));
    ((ArrayNode) mutated.get("plugins")).add(plugin201);
    var regViolations = validator.validateRegistry(mutated, null);
    assertTrue(
        regViolations.stream()
            .anyMatch(v -> ClosedWorldRegistryValidator.CODE_PLUGIN_201_BLOCKED.equals(v.code())));
  }

  @Test
  void statelessProjectorReadOnlyInvariantRejectsSqlWritePermissions() throws Exception {
    JsonNode sabotage =
        json.readTree("""
            {
              "plugin_number": 15,
              "id": "knowledge.chora_graph_explorer",
              "pack": "knowledge",
              "version": "2.0.0",
              "runtime": {
                "plugin_type": "EXTERNAL",
                "wasm_fuel_limit": null,
                "external_nats_subject_prefix": "modulo.plugin.knowledge.chora_graph_explorer"
              },
              "custody": {
                "role": "stateless_projector",
                "default_tlp": "TLP:RED",
                "allowed_enclaves": ["personal_vault"],
                "forbidden_enclaves": ["public_publish"],
                "allow_cloud_llm": false,
                "allow_outbound_network": false,
                "requires_ed25519_signature": false,
                "sql_write_permissions": ["postgres:notes:write"]
              },
              "surfaces": { "declared": ["view"], "views": ["chora_view"], "workflow_nodes": [], "mcp_tools": [], "widgets": [] },
              "legacy_aliases": [],
              "telemetry": { "otlp_zero_content": true, "span_prefix": "aristoteles.modulo.knowledge.chora_graph_explorer" }
            }
            """);

    var violations = validator.validatePluginManifest(sabotage, null);
    assertTrue(
        violations.stream()
            .anyMatch(
                v -> ClosedWorldRegistryValidator.CODE_STATELESS_WRITE_FORBIDDEN.equals(v.code())),
        "Expected STATELESS_PROJECTOR_WRITE_FORBIDDEN, got: " + violations);
  }

  @Test
  void wasmZeroAmbientAuthorityRejectsMissingFuelOutboundNetAndWasiImports() throws Exception {
    JsonNode sabotage =
        json.readTree("""
            {
              "plugin_number": 84,
              "id": "workflows.wasm_polyglot_runner",
              "pack": "workflows",
              "version": "2.0.0",
              "runtime": {
                "plugin_type": "WASM",
                "wasm_fuel_limit": 0,
                "external_nats_subject_prefix": null,
                "wasi_imports": ["wasi_snapshot_preview1.fd_write", "wasi:sockets/tcp"]
              },
              "custody": {
                "role": "workflow_operator",
                "default_tlp": "TLP:RED",
                "allowed_enclaves": ["personal_vault"],
                "forbidden_enclaves": ["public_publish"],
                "allow_cloud_llm": false,
                "allow_outbound_network": true,
                "requires_ed25519_signature": false
              },
              "surfaces": { "declared": ["node"], "views": [], "workflow_nodes": ["action.wasm.execute"], "mcp_tools": [], "widgets": [] },
              "legacy_aliases": [],
              "telemetry": { "otlp_zero_content": true, "span_prefix": "aristoteles.modulo.workflows.wasm_polyglot_runner" }
            }
            """);

    var violations = validator.validatePluginManifest(sabotage, null);
    long wasmCount =
        violations.stream()
            .filter(v -> ClosedWorldRegistryValidator.CODE_WASM_AMBIENT_AUTHORITY.equals(v.code()))
            .count();
    assertTrue(wasmCount >= 3, "Expected fuel + outbound + WASI violations, got: " + violations);
  }

  @Test
  void sabLife03RejectsDirectDbAndFsImportsOutsideModuloCore() {
    var safe = validator.checkDirectDbFsBypass("notes.daily_journal", List.of("@modulo/core", "@modulo/core/vault"));
    assertEquals(List.of(), safe);

    var bypass =
        validator.checkDirectDbFsBypass(
            "notes.daily_journal", List.of("pg", "neo4j-driver", "std::fs", "node:fs"));
    assertEquals(4, bypass.size());
    assertTrue(
        bypass.stream()
            .allMatch(v -> ClosedWorldRegistryValidator.CODE_DIRECT_DB_FS_BYPASS.equals(v.code())));
  }
}
