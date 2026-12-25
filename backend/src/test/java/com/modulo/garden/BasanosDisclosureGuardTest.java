package com.modulo.garden;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.audit.AuditEventService;
import com.modulo.garden.BasanosDisclosureGuard.BasanosFinding;
import com.modulo.garden.BasanosDisclosureGuard.DisclosureExportRequest;
import com.modulo.garden.BasanosDisclosureGuard.TlpDisclosureException;
import com.modulo.garden.GardenCompiler.Source;
import com.modulo.inbox.AuditCoreCards;
import com.modulo.inbox.BasanosDecisionVerifier;
import com.modulo.inbox.InboxController;
import com.modulo.inbox.InboxService;
import com.modulo.inbox.LocalReviews;
import com.modulo.plugin.manifest.PluginTaxonomyValidator;
import com.modulo.security.AuthenticatedUserService;
import java.util.List;
import java.util.Optional;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;

/**
 * ADR-0015 (`BASANOS-250`) TLP-capped disclosure sabotage-gate tests proving {@code TLP:RED}
 * findings are strictly blocked from {@code TLP:GREEN}, {@code TLP:CLEAR}, and all outbound feed
 * exports.
 */
class BasanosDisclosureGuardTest {

  private final ObjectMapper json = new ObjectMapper();
  private final BasanosDisclosureGuard guard = new BasanosDisclosureGuard();
  private MockMvc mvc;

  @BeforeEach
  void setUp() {
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUserId()).thenReturn(1L);
    var controller =
        new InboxController(
            mock(InboxService.class),
            mock(AuditCoreCards.class),
            mock(LocalReviews.class),
            users,
            mock(AuditEventService.class),
            new BasanosDecisionVerifier(json),
            guard);
    mvc = MockMvcBuilders.standaloneSetup(controller).build();
  }

  @ParameterizedTest
  @ValueSource(strings = {"TLP:GREEN", "green", "TLP:CLEAR", "clear", "TLP:WHITE", "TLP:AMBER", "TLP:AMBER+STRICT", "TLP:RED"})
  void tlpRedFindingIsUnconditionallyBlockedFromEveryFeedCeiling(String feedCeiling) {
    BasanosFinding redFinding =
        new BasanosFinding(
            "F-RED-01",
            "Zero-day consensus exploit",
            "critical",
            "TLP:RED",
            null,
            "tlp_restricted",
            "a".repeat(64),
            null);
    assertFalse(
        BasanosDisclosureGuard.isFindingAllowedForFeed(redFinding, feedCeiling),
        "TLP:RED finding must be blocked for feed ceiling " + feedCeiling);
  }

  @Test
  void sabotageGateRejectsTlpRedFindingOnTlpGreenAndTlpClearFeedsWithHttp403() throws Exception {
    String greenSabotagePayload =
        """
        {
          "engagement": "oikos-audit",
          "feed_tlp_ceiling": "TLP:GREEN",
          "format": "stix-2.1",
          "findings": [
            {
              "finding_id": "F-10",
              "title": "Publicly patched dependency warning",
              "severity": "low",
              "tlp": "TLP:GREEN",
              "artifact_sha256": "%s"
            },
            {
              "finding_id": "F-99",
              "title": "Embargoed zero-day RCE in production cluster",
              "severity": "critical",
              "tlp": "TLP:RED",
              "artifact_sha256": "%s"
            }
          ]
        }
        """
            .formatted("a".repeat(64), "b".repeat(64));

    mvc.perform(
            post("/api/inbox/basanos/disclosures/export")
                .contentType(MediaType.APPLICATION_JSON)
                .content(greenSabotagePayload))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.code").value("TlpCeilingViolation"))
        .andExpect(jsonPath("$.blocked[0].findingId").value("F-99"))
        .andExpect(jsonPath("$.blocked[0].tlp").value("TLP:RED"))
        .andExpect(jsonPath("$.blocked[0].reason").value("tlp_red_strictly_blocked_from_feed_export"));

    // Same sabotage against TLP:CLEAR feed also fails closed with HTTP 403
    String clearSabotagePayload = greenSabotagePayload.replace("TLP:GREEN", "TLP:CLEAR");
    mvc.perform(
            post("/api/inbox/basanos/disclosures/export")
                .contentType(MediaType.APPLICATION_JSON)
                .content(clearSabotagePayload))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.code").value("TlpCeilingViolation"));
  }

  @Test
  void filteringModeStripsTlpRedAndAboveCeilingFindingsWithoutLeakingDetails() {
    var clearFinding =
        new BasanosFinding("F-CLEAR", "Public advisory", "low", "TLP:CLEAR", "public_reference", "public_eligible", "1".repeat(64), null);
    var greenFinding =
        new BasanosFinding("F-GREEN", "Partner indicator", "medium", "TLP:GREEN", null, "tlp_restricted", "2".repeat(64), null);
    var amberFinding =
        new BasanosFinding("F-AMBER", "Client-only flaw", "high", "TLP:AMBER", null, "tlp_restricted", "3".repeat(64), null);
    var redFinding =
        new BasanosFinding("F-RED", "SECRET_EXPLOIT_PAYLOAD_DO_NOT_LEAK", "critical", "TLP:RED", null, "tlp_restricted", "4".repeat(64), null);
    var airgapFinding =
        new BasanosFinding("F-AIRGAP", "Airgap finding", "high", "TLP:CLEAR", "engagement_airgap", "tlp_restricted", "5".repeat(64), null);
    var unmarkedFinding =
        new BasanosFinding("F-UNMARKED", "Missing TLP", "medium", "", null, "tlp_restricted", "6".repeat(64), null);

    var greenExport =
        guard.export(
            new DisclosureExportRequest(
                "audit-2026",
                "TLP:GREEN",
                "sarif-2.1.0",
                Boolean.FALSE,
                List.of(clearFinding, greenFinding, amberFinding, redFinding, airgapFinding, unmarkedFinding)));

    assertEquals("TLP:GREEN", greenExport.feedTlpCeiling());
    assertEquals(List.of("F-CLEAR", "F-GREEN"), greenExport.exported().stream().map(BasanosFinding::findingId).toList());
    assertEquals(
        List.of("F-AMBER", "F-RED", "F-AIRGAP", "F-UNMARKED"),
        greenExport.blocked().stream().map(BasanosDisclosureGuard.BlockedFinding::findingId).toList());

    String serialized = greenExport.toString();
    assertFalse(serialized.contains("SECRET_EXPLOIT_PAYLOAD_DO_NOT_LEAK"));

    // Under TLP:CLEAR feed ceiling, TLP:GREEN is also blocked
    var clearExport =
        guard.filterForFeedExport(
            new DisclosureExportRequest(
                "audit-2026", "TLP:CLEAR", "stix-2.1", Boolean.FALSE, List.of(clearFinding, greenFinding, redFinding)));
    assertEquals(List.of("F-CLEAR"), clearExport.exported().stream().map(BasanosFinding::findingId).toList());
    assertEquals(List.of("F-GREEN", "F-RED"), clearExport.blocked().stream().map(BasanosDisclosureGuard.BlockedFinding::findingId).toList());
  }

  @Test
  void rejectsTlpDowngradeAndTlpRedOutboundFeedCeiling() {
    TlpDisclosureException downgrade =
        assertThrows(
            TlpDisclosureException.class,
            () -> BasanosDisclosureGuard.assertNoTlpDowngrade("TLP:RED", "TLP:GREEN"));
    assertEquals(HttpStatus.FORBIDDEN, downgrade.getStatusCode());
    assertEquals("TlpDowngradeForbidden", downgrade.getReason());

    TlpDisclosureException clearDowngrade =
        assertThrows(
            TlpDisclosureException.class,
            () -> BasanosDisclosureGuard.assertNoTlpDowngrade("TLP:RED", "TLP:CLEAR"));
    assertEquals(HttpStatus.FORBIDDEN, clearDowngrade.getStatusCode());

    TlpDisclosureException redFeed =
        assertThrows(
            TlpDisclosureException.class,
            () ->
                guard.enforceFeedExport(
                    new DisclosureExportRequest("audit-2026", "TLP:RED", "stix-2.1", Boolean.TRUE, List.of())));
    assertEquals(HttpStatus.FORBIDDEN, redFeed.getStatusCode());
    assertEquals("TlpRedFeedForbidden", redFeed.getReason());
  }

  @Test
  void publicGardenStrictlyOmitsTlpRedBasanosFindingNotes() throws Exception {
    var taxonomy = new PluginTaxonomyValidator();
    taxonomy.loadDefaultDirectory();
    var compiler = new GardenCompiler((noteId, name) -> Optional.empty(), taxonomy);

    Source basanosRedFinding =
        new Source(
            101L,
            "Basanos Embargoed Finding",
            "Exploit PoC secret: basanos-tlp-red-poc-9901",
            "public_garden",
            "engagement_airgap",
            Boolean.FALSE,
            "inbox.basanos_finding_triage",
            "tlp_restricted",
            "TLP:RED");

    Source cleanPublicNote =
        new Source(
            102L,
            "Public Security Methodology",
            "High-level overview safe for TLP:CLEAR publication.",
            "public_garden",
            "public_reference",
            Boolean.FALSE,
            "knowledge.noesis_managed_wiki",
            "public_eligible",
            "TLP:CLEAR");

    var garden = compiler.compile(List.of(basanosRedFinding, cleanPublicNote));
    assertEquals(List.of("public-security-methodology.html"), garden.pages().stream().map(GardenCompiler.Page::path).toList());
    assertTrue(GardenCompiler.isCustodyBlocked(basanosRedFinding, taxonomy));
  }
}
