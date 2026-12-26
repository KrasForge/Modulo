package com.modulo.garden;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.garden.GardenCompiler.Garden;
import com.modulo.garden.GardenCompiler.PluginStateRecord;
import com.modulo.garden.GardenCompiler.Source;
import com.modulo.garden.GardenCompiler.Surroundings;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import java.io.ByteArrayInputStream;
import java.nio.charset.StandardCharsets;
import java.util.*;
import java.util.zip.ZipInputStream;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.CsvSource;
import org.junit.jupiter.params.provider.ValueSource;

/**
 * ADR-0013 §5.3 (`MODULO-222`) Sabotage Gate:
 * <ul>
 *   <li>Notes owned by {@code personal_private} or {@code tlp_restricted} plugins are
 *       unconditionally omitted (100%) from {@code GET /api/garden/site.zip}, even if marked
 *       {@code visibility: public_garden}.</li>
 *   <li>{@code plugin_state} records owned by {@code personal_private} or {@code tlp_restricted}
 *       plugins fail closed: omitted from {@code site.zip} and any public note referencing them is
 *       withheld.</li>
 *   <li>Notes with an unknown/unregistered {@code plugin_id} or TLP above {@code CLEAR} fail
 *       closed.</li>
 *   <li>Monotonic TLP enforcement ({@code CLEAR < GREEN < AMBER < AMBER+STRICT < RED}) rejects
 *       every downgrade attempt.</li>
 * </ul>
 */
class PublicGardenCustodyTest {

  private PluginTaxonomyValidator taxonomyValidator;
  private GardenCompiler compiler;

  @BeforeEach
  void setUp() throws Exception {
    taxonomyValidator = new PluginTaxonomyValidator();
    taxonomyValidator.loadDefaultDirectory();
    compiler = new GardenCompiler((note, name) -> Optional.empty(), taxonomyValidator);
  }

  @Test
  void omits100PercentOfPersonalPrivateAndTlpRestrictedPluginNotesFromSiteZip() throws Exception {
    Source financeNote =
        new Source(
            1L,
            "Personal Tax Ledger 2026",
            "Net worth breakdown token: finance-ledger-secret-9981",
            "public_garden",
            null,
            null,
            "life.finance_ledger_view",
            null,
            null);

    Source healthNote =
        new Source(
            2L,
            "VO2Max Training Block",
            "Blood panel ferritin reading: health-private-marker-7742",
            "public_garden",
            null,
            null,
            "life.health_training_view",
            "personal_private",
            null);

    Source ctiNote =
        new Source(
            3L,
            "APT-49 Infrastructure Dossier",
            "C2 indicator: cti-tlp-restricted-marker-5510",
            "public_garden",
            null,
            null,
            "security.cti_workbench",
            "tlp_restricted",
            "amber");

    Source frontmatterPluginSabotage =
        new Source(
            4L,
            "Frontmatter Declared Private Plugin Note",
            """
            ---
            plugin_id: life.home_inventory_view
            visibility: public_garden
            ---
            Safe deposit serial: home-inventory-secret-3301
            """,
            "public_garden");

    Source frontmatterExposureSabotage =
        new Source(
            5L,
            "Frontmatter Max Exposure Override",
            """
            ---
            plugin_max_exposure: tlp_restricted
            tlp: amber+strict
            visibility: public_garden
            ---
            Embargoed disclosure note: tlp-frontmatter-secret-1104
            """,
            "public_garden");

    Source unregisteredPluginNote =
        new Source(
            6L,
            "Unknown Plugin Sabotage Note",
            "Unregistered plugin payload: unknown-plugin-secret-6620",
            "public_garden",
            null,
            null,
            "thirdparty.unregistered_plugin",
            null,
            null);

    Source eligiblePublicWiki =
        new Source(
            10L,
            "Public Reference Wiki Note",
            """
            ---
            plugin_id: knowledge.noesis_managed_wiki
            plugin_max_exposure: public_eligible
            tlp: clear
            visibility: public_garden
            ---
            Clean public reference documentation safe for static export.
            """,
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.noesis_managed_wiki",
            "public_eligible",
            "clear");

    Garden garden =
        compiler.compile(
            List.of(
                financeNote,
                healthNote,
                ctiNote,
                frontmatterPluginSabotage,
                frontmatterExposureSabotage,
                unregisteredPluginNote,
                eligiblePublicWiki));

    assertEquals(
        List.of("public-reference-wiki-note.html"),
        garden.pages().stream().map(GardenCompiler.Page::path).toList());

    Map<String, String> entries = unzipUtf8(GardenController.zip(garden));
    assertTrue(entries.containsKey("public-reference-wiki-note.html"));
    assertFalse(entries.containsKey("personal-tax-ledger-2026.html"));
    assertFalse(entries.containsKey("vo2max-training-block.html"));
    assertFalse(entries.containsKey("apt-49-infrastructure-dossier.html"));
    assertFalse(entries.containsKey("frontmatter-declared-private-plugin-note.html"));
    assertFalse(entries.containsKey("frontmatter-max-exposure-override.html"));
    assertFalse(entries.containsKey("unknown-plugin-sabotage-note.html"));

    String allZip = String.join("\n", entries.values()).toLowerCase(Locale.ROOT);
    for (String forbidden :
        List.of(
            "finance-ledger-secret-9981",
            "health-private-marker-7742",
            "cti-tlp-restricted-marker-5510",
            "home-inventory-secret-3301",
            "tlp-frontmatter-secret-1104",
            "unknown-plugin-secret-6620",
            "personal tax ledger",
            "apt-49 infrastructure")) {
      assertFalse(allZip.contains(forbidden), "Restricted plugin note leaked into site.zip: " + forbidden);
    }
  }

  @Test
  void pluginStateOwnedByPersonalPrivateOrTlpRestrictedPluginsFailsClosedAndWithholdsLeakyPublicNotes()
      throws Exception {
    PluginStateRecord personalLedgerState =
        new PluginStateRecord(
            "life.finance_ledger_view",
            "life.finance_ledger_view",
            "accounts.2026",
            "Zurich Brokerage Holdings",
            "Swiss IBAN Private Balance",
            "personal_private",
            null);

    PluginStateRecord ctiWatchState =
        new PluginStateRecord(
            "security.cti_workbench",
            "security.cti_workbench",
            "watch.zero_day",
            "Zero Day Embargo Tracker",
            "Client Alpha Compromise Indicator",
            "tlp_restricted",
            "red");

    PluginStateRecord publicPluginState =
        new PluginStateRecord(
            "knowledge.public_garden_exporter",
            "knowledge.public_garden_exporter",
            "theme.config",
            "Garden Typography Config",
            "Serif layout",
            "public_eligible",
            "clear");

    assertTrue(compiler.isPluginStateCustodyBlocked(personalLedgerState));
    assertTrue(compiler.isPluginStateCustodyBlocked(ctiWatchState));
    assertFalse(compiler.isPluginStateCustodyBlocked(publicPluginState));

    Source noteLeakingFinanceState =
        new Source(
            20L,
            "Annual Reflections",
            "Reviewed Zurich Brokerage Holdings earlier this week.",
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.public_garden_exporter",
            "public_eligible",
            "clear");

    Source noteLeakingCtiState =
        new Source(
            21L,
            "Security Blog Draft",
            "Tracked via Zero Day Embargo Tracker before release.",
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.public_garden_exporter",
            "public_eligible",
            "clear");

    Source cleanNote =
        new Source(
            22L,
            "Open Architecture Note",
            "Independent technical overview with zero private state references.",
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.public_garden_exporter",
            "public_eligible",
            "clear");

    Garden garden =
        compiler.compile(
            List.of(noteLeakingFinanceState, noteLeakingCtiState, cleanNote),
            List.of(personalLedgerState, ctiWatchState, publicPluginState),
            Surroundings.NONE);

    assertEquals(
        List.of("open-architecture-note.html"),
        garden.pages().stream().map(GardenCompiler.Page::path).toList());
    assertEquals(
        List.of(20L, 21L),
        garden.withheld().stream().map(GardenCompiler.Finding::id).sorted().toList());

    String allZip = String.join("\n", unzipUtf8(GardenController.zip(garden)).values()).toLowerCase(Locale.ROOT);
    assertFalse(allZip.contains("zurich brokerage"));
    assertFalse(allZip.contains("zero day embargo"));
    assertFalse(allZip.contains("swiss iban"));
    assertFalse(allZip.contains("client alpha"));
    assertTrue(allZip.contains("open architecture note"));
  }

  @ParameterizedTest
  @CsvSource({
      "green, clear",
      "amber, green",
      "amber, clear",
      "amber+strict, amber",
      "amber+strict, green",
      "red, amber+strict",
      "red, amber",
      "red, clear",
      "TLP:RED, TLP:GREEN",
      "TLP:AMBER+STRICT, TLP:WHITE"
  })
  void monotonicTlpRejectsEveryDowngradeAttempt(String currentTlp, String downgradedTlp) {
    IllegalArgumentException ex =
        assertThrows(
            IllegalArgumentException.class,
            () -> PluginCustodyPolicy.assertMonotonicTlp(currentTlp, downgradedTlp));
    assertTrue(ex.getMessage().contains("Monotonic TLP violation"), ex.getMessage());
  }

  @ParameterizedTest
  @CsvSource({
      "clear, clear",
      "clear, green",
      "green, amber",
      "amber, amber+strict",
      "amber+strict, red",
      "TLP:WHITE, TLP:CLEAR",
      "TLP:GREEN, TLP:AMBER+STRICT"
  })
  void monotonicTlpAllowsSameLevelOrUpgrade(String currentTlp, String targetTlp) {
    assertDoesNotThrow(() -> PluginCustodyPolicy.assertMonotonicTlp(currentTlp, targetTlp));
  }

  @ParameterizedTest
  @ValueSource(strings = {"green", "amber", "amber+strict", "red", "TLP:RED", "TLP:AMBER", "unknown"})
  void nonClearTlpNeverEntersPublicGarden(String tlp) {
    Source note =
        new Source(
            50L,
            "TLP Tagged Note",
            "Body",
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.public_garden_exporter",
            "public_eligible",
            tlp);
    assertTrue(GardenCompiler.isCustodyBlocked(note, taxonomyValidator));
    assertFalse(compiler.isPublicNote(note));
  }

  @Test
  void outboundCtiExportBlocksTlpRedAirgapAndPersonalPrivateRecords() {
    assertFalse(PluginCustodyPolicy.isOutboundCtiExportAllowed("tlp_restricted", null, "red", "red"));
    assertFalse(PluginCustodyPolicy.isOutboundCtiExportAllowed("tlp_restricted", "engagement_airgap", "clear", "amber"));
    assertFalse(PluginCustodyPolicy.isOutboundCtiExportAllowed("tlp_restricted", "owner_private", "clear", "amber"));
    assertFalse(PluginCustodyPolicy.isOutboundCtiExportAllowed("personal_private", null, "clear", "amber"));
    assertFalse(PluginCustodyPolicy.isOutboundCtiExportAllowed("tlp_restricted", null, "amber+strict", "amber"));
    assertTrue(PluginCustodyPolicy.isOutboundCtiExportAllowed("tlp_restricted", "public_reference", "green", "amber"));
    assertTrue(PluginCustodyPolicy.isOutboundCtiExportAllowed("public_eligible", null, "clear", "green"));
  }

  @Test
  void blocksPersonalPrivateTlpRestrictedAndExploratorySimEnvelopeBlocksFromPublicGarden()
      throws Exception {
    Source personalPrivateSimNote =
        new Source(
            70L,
            "Personal Runway Sensitivity Note",
            """
            # Quarterly Cashflow Envelope

            ```chora-sim-envelope
            {
              "schema": "chora.receipt-v1",
              "plugin_id": "engineering.sim_envelope_block",
              "model_id": "life_personal_runway_stress_test",
              "custody_class": "personal_private",
              "max_exposure": "personal_private",
              "tlp": "TLP:RED",
              "status": "verified_envelope",
              "output_sha256": "sha256:1111111111111111111111111111111111111111111111111111111111111111",
              "note_secret": "personal-sim-secret-marker-4401"
            }
            ```
            """,
            "public_garden");

    Source tlpRestrictedSimNote =
        new Source(
            71L,
            "Client Protocol Contagion Sweep",
            """
            ---
            visibility: public_garden
            ---
            ```chora-sim-envelope
            {
              "schema": "chora.receipt-v1",
              "plugin_id": "engineering.sim_envelope_block",
              "model_id": "basanos_evm_lending_sweep",
              "custody_class": "tlp_restricted",
              "tlp": "TLP:AMBER",
              "status": "invariant_violated",
              "note_secret": "tlp-restricted-sim-marker-4402"
            }
            ```
            """,
            "public_garden");

    Source exploratoryFsrsSimNote =
        new Source(
            72L,
            "Askesis FSRS Forecast Note",
            """
            ```chora-receipt
            {
              "schema": "chora.receipt-v1",
              "model_id": "askesis_fsrs_review_load_forecast",
              "custody_class": "public_eligible",
              "exploratory_assumptions": true,
              "note_secret": "exploratory-fsrs-secret-marker-4403"
            }
            ```
            """,
            "public_garden");

    Source directSimBlockPluginNote =
        new Source(
            73L,
            "Direct Sim Envelope Plugin Owned Note",
            "Sensitive fan output: sim-plugin-owned-marker-4404",
            "public_garden",
            null,
            null,
            "engineering.sim_envelope_block",
            null,
            null);

    Source missingCustodySimNote =
        new Source(
            74L,
            "Unlabeled Chora Receipt Note",
            """
            ```chora-sim-envelope
            {
              "schema": "chora.receipt-v1",
              "model_id": "unlabeled_model",
              "note_secret": "unlabeled-sim-marker-4405"
            }
            ```
            """,
            "public_garden");

    Source publicEligibleSimNote =
        new Source(
            75L,
            "Public Harmonic Oscillator Benchmark",
            """
            ---
            plugin_id: knowledge.noesis_managed_wiki
            plugin_max_exposure: public_eligible
            tlp: clear
            visibility: public_garden
            ---
            ```chora-sim-envelope
            {
              "schema": "chora.receipt-v1",
              "model_id": "harmonic_oscillator_reference",
              "custody_class": "public_eligible",
              "max_exposure": "public_eligible",
              "tlp": "TLP:CLEAR",
              "exploratory_assumptions": false,
              "status": "verified_envelope"
            }
            ```
            """,
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.noesis_managed_wiki",
            "public_eligible",
            "clear");

    Garden garden =
        compiler.compile(
            List.of(
                personalPrivateSimNote,
                tlpRestrictedSimNote,
                exploratoryFsrsSimNote,
                directSimBlockPluginNote,
                missingCustodySimNote,
                publicEligibleSimNote));

    assertEquals(
        List.of("public-harmonic-oscillator-benchmark.html"),
        garden.pages().stream().map(GardenCompiler.Page::path).toList());

    String allZip = String.join("\n", unzipUtf8(GardenController.zip(garden)).values()).toLowerCase(Locale.ROOT);
    for (String forbidden :
        List.of(
            "personal-sim-secret-marker-4401",
            "tlp-restricted-sim-marker-4402",
            "exploratory-fsrs-secret-marker-4403",
            "sim-plugin-owned-marker-4404",
            "unlabeled-sim-marker-4405")) {
      assertFalse(allZip.contains(forbidden), "Restricted sim_envelope_block leaked into site.zip: " + forbidden);
    }
    assertTrue(allZip.contains("harmonic_oscillator_reference"));
  }

  @Test
  void blocksRestrictedAndDivergedLaplaceCapsulesFromPublicGarden() throws Exception {
    Source airgapLaplaceNote =
        new Source(
            80L,
            "Airgap Laplace Reproducer Note",
            """
            ```laplace-capsule
            {
              "schema": "laplace.receipt-v1",
              "custody_class": "engagement_airgap",
              "tlp": "TLP:AMBER",
              "canary_double_run": { "epochs_diverged": 0 },
              "secret": "laplace-airgap-secret-8801"
            }
            ```
            """,
            "public_garden");

    Source divergedPublicLaplaceNote =
        new Source(
            81L,
            "Unverified Diverged Laplace Note",
            """
            ```laplace-capsule
            {
              "schema": "laplace.receipt-v1",
              "custody_class": "public_eligible",
              "max_exposure": "public_eligible",
              "tlp": "TLP:CLEAR",
              "canary_double_run": { "epochs_diverged": 2 },
              "secret": "laplace-diverged-secret-8802"
            }
            ```
            """,
            "public_garden");

    Source laplaceViewerOwnedNote =
        new Source(
            82L,
            "Trace Viewer Owned Note",
            "Internal trace token: laplace-viewer-secret-8803",
            "public_garden",
            null,
            null,
            "engineering.laplace_trace_viewer",
            null,
            null);

    Source cleanPublicNote =
        new Source(
            83L,
            "Public Deterministic Replay Benchmark",
            """
            ---
            plugin_id: knowledge.noesis_managed_wiki
            plugin_max_exposure: public_eligible
            tlp: clear
            visibility: public_garden
            ---
            ```laplace-capsule
            {
              "schema": "laplace.receipt-v1",
              "custody_class": "public_eligible",
              "max_exposure": "public_eligible",
              "tlp": "TLP:CLEAR",
              "canary_double_run": { "epochs_diverged": 0 },
              "outcome": "REPRODUCED"
            }
            ```
            """,
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.noesis_managed_wiki",
            "public_eligible",
            "clear");

    Garden garden =
        compiler.compile(
            List.of(airgapLaplaceNote, divergedPublicLaplaceNote, laplaceViewerOwnedNote, cleanPublicNote));

    assertEquals(
        List.of("public-deterministic-replay-benchmark.html"),
        garden.pages().stream().map(GardenCompiler.Page::path).toList());
    String allZip = String.join("\n", unzipUtf8(GardenController.zip(garden)).values()).toLowerCase(Locale.ROOT);
    assertFalse(allZip.contains("laplace-airgap-secret-8801"));
    assertFalse(allZip.contains("laplace-diverged-secret-8802"));
    assertFalse(allZip.contains("laplace-viewer-secret-8803"));
  }

  private static Map<String, String> unzipUtf8(byte[] zipBytes) throws Exception {
    Map<String, String> files = new LinkedHashMap<>();
    try (var zip = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
      for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) {
        files.put(entry.getName(), new String(zip.readAllBytes(), StandardCharsets.UTF_8));
      }
    }
    return files;
  }
}
