package com.modulo.inboxhub;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.time.Instant;
import java.time.temporal.ChronoUnit;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

@SpringBootTest
@AutoConfigureMockMvc(addFilters = false)
@ActiveProfiles("test")
class InboxHubControllerTest {

  private static final String CANARY_INBOX_AIRGAP = "CANARY_INBOX_AIRGAP";

  @Autowired private MockMvc mockMvc;
  @Autowired private ObjectMapper objectMapper;
  @Autowired private UserRepository userRepository;
  @Autowired private InboxBoundaryItemRepository itemRepository;
  @Autowired private InboxDecisionLedgerRepository ledgerRepository;

  @MockitoBean private AuthenticatedUserService authenticatedUserService;

  private Long ownerId;

  @BeforeEach
  void setUp() {
    ledgerRepository.deleteAll();
    itemRepository.deleteAll();

    User user =
        userRepository
            .findByUsername("inboxhub_tester")
            .orElseGet(
                () -> {
                  User u = new User();
                  u.setUsername("inboxhub_tester");
                  u.setEmail("inboxhub_tester@modulo.local");
                  return userRepository.save(u);
                });
    ownerId = user.getId();
    when(authenticatedUserService.requireUserId()).thenReturn(ownerId);
  }

  @Test
  void sabInbox02_foreignAirgapCanaryNeverLeaksInBootstrap() throws Exception {
    // Seed a reviewer gate with CANARY_INBOX_AIRGAP inside engagement_airgap
    var airgapGate =
        Map.of(
            "itemId", "GATE-AIRGAP-01",
            "custodyTier", "engagement_airgap",
            "tlp", "TLP:RED",
            "streamKind", "reviewer_gate",
            "sourcePluginId", "inbox.basanos_severity_judge",
            "title", "Client Exploit Gate " + CANARY_INBOX_AIRGAP,
            "summaryPreview", "Confidential PoC findings for " + CANARY_INBOX_AIRGAP,
            "slaDueAt", Instant.now().plus(6, ChronoUnit.HOURS).toString());

    mockMvc
        .perform(
            post("/api/inbox-hub/items")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(airgapGate)))
        .andExpect(status().isOk());

    // Seed an internal_eng gate
    var engGate =
        Map.of(
            "itemId", "GATE-ENG-01",
            "custodyTier", "internal_eng",
            "tlp", "TLP:AMBER",
            "streamKind", "reviewer_gate",
            "sourcePluginId", "inbox.oikos_rollout_gate",
            "title", "Oikos Rollout: Tetragon v1.8",
            "summaryPreview", "Unblocks host boot with 0 socket leaks",
            "praxisBlockerCount", 2,
            "clingoPriorityRank", 5);

    mockMvc
        .perform(
            post("/api/inbox-hub/items")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(engGate)))
        .andExpect(status().isOk());

    // Bootstrap under internal_eng must contain ZERO bytes of CANARY_INBOX_AIRGAP
    // and report opaqueForeignCounts with pendingGatesCount == 1 for engagement_airgap
    MvcResult result =
        mockMvc
            .perform(
                get("/api/inbox-hub/bootstrap")
                    .param("enclave", "internal_eng")
                    .param("quietMode", "false"))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.activeEnclave").value("internal_eng"))
            .andExpect(jsonPath("$.items.length()").value(1))
            .andExpect(jsonPath("$.items[0].itemId").value("GATE-ENG-01"))
            .andExpect(jsonPath("$.opaqueForeignCounts.length()").value(1))
            .andExpect(jsonPath("$.opaqueForeignCounts[0].custodyTier").value("engagement_airgap"))
            .andExpect(jsonPath("$.opaqueForeignCounts[0].pendingGatesCount").value(1))
            .andExpect(jsonPath("$.opaqueForeignCounts[0].urgentSlaCount").value(1))
            .andReturn();

    String rawJson = result.getResponse().getContentAsString();
    assertThat(rawJson).doesNotContain(CANARY_INBOX_AIRGAP);
    assertThat(rawJson).doesNotContain("GATE-AIRGAP-01");
    assertThat(rawJson).doesNotContain("Confidential PoC findings");
  }

  @Test
  void sabInbox03_outboundAirlockBlocksBloomHitAndExifLeak() throws Exception {
    // Stage an outbound advisory containing BOTH a Bloom filter token AND an unstripped EXIF GPS tag
    var dirtyOutbound =
        Map.of(
            "custodyTier", "internal_eng",
            "tlp", "TLP:AMBER",
            "title", "Outbound Advisory: CVD-2026-04",
            "recipient", "psirt@target-org.io",
            "body",
                "Advisory draft referencing client_secret_codename_77 and EXIF GPSLatitude=48.1351 "
                    + "captured at /home/operator/audit/poc.png",
            "bloomTokens", List.of("client_secret_codename_77"));

    MvcResult stagedResult =
        mockMvc
            .perform(
                post("/api/inbox-hub/outbound/stage")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(dirtyOutbound)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.streamKind").value("outbound_quarantine"))
            .andExpect(jsonPath("$.sourcePluginId").value("inbox.outbound_comms_gate"))
            .andExpect(jsonPath("$.opsecPreflight.tlpCeilingPass").value(true))
            .andExpect(jsonPath("$.opsecPreflight.bloomClean").value(false))
            .andExpect(jsonPath("$.opsecPreflight.bloomHitCount").value(1))
            .andExpect(jsonPath("$.opsecPreflight.metadataScrubbed").value(false))
            .andReturn();

    JsonNode dirtyNode = objectMapper.readTree(stagedResult.getResponse().getContentAsString());
    String dirtyId = dirtyNode.get("itemId").asText();
    String dirtySha = dirtyNode.get("artifactSha256").asText();

    // Attempting to sign & release while OPSEC pre-flight is red must return 422 Unprocessable Entity
    var decideDirty =
        Map.of(
            "verdict", "approved_signed",
            "expectedArtifactSha256", dirtySha,
            "signerKeyId", "ed25519:key-01",
            "ed25519Signature", "sig_deadbeef_001");

    mockMvc
        .perform(
            post("/api/inbox-hub/gates/{id}/decide", dirtyId)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(decideDirty)))
        .andExpect(status().isUnprocessableEntity())
        .andExpect(jsonPath("$.code").value("OpsecPreflightFailed"));

    // Scrub & re-stage clean outbound advisory -> pre-flight passes and decide succeeds 200
    var cleanOutbound =
        Map.of(
            "custodyTier", "internal_eng",
            "tlp", "TLP:AMBER",
            "title", "Outbound Advisory: CVD-2026-04 (Sanitized)",
            "recipient", "psirt@target-org.io",
            "body", "Sanitized vulnerability advisory with verified PoC reproduction steps.",
            "bloomTokens", List.of("client_secret_codename_77"));

    MvcResult cleanResult =
        mockMvc
            .perform(
                post("/api/inbox-hub/outbound/stage")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(cleanOutbound)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.opsecPreflight.tlpCeilingPass").value(true))
            .andExpect(jsonPath("$.opsecPreflight.bloomClean").value(true))
            .andExpect(jsonPath("$.opsecPreflight.bloomHitCount").value(0))
            .andExpect(jsonPath("$.opsecPreflight.metadataScrubbed").value(true))
            .andReturn();

    JsonNode cleanNode = objectMapper.readTree(cleanResult.getResponse().getContentAsString());
    String cleanId = cleanNode.get("itemId").asText();
    String cleanSha = cleanNode.get("artifactSha256").asText();

    var decideClean =
        Map.of(
            "verdict", "approved_signed",
            "expectedArtifactSha256", cleanSha,
            "signerKeyId", "ed25519:key-01",
            "ed25519Signature", "sig_clean_release_002");

    mockMvc
        .perform(
            post("/api/inbox-hub/gates/{id}/decide", cleanId)
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(decideClean)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.itemStatus").value("signed_released"))
        .andExpect(jsonPath("$.receipt.verdict").value("approved_signed"))
        .andExpect(jsonPath("$.receipt.entryMerkleRoot").isNotEmpty());
  }

  @Test
  void sabInbox04_artifactDriftReturns409AndLedgerTamperTriggersMerkleChainBroken() throws Exception {
    // Stage a reviewer gate
    var gateReq =
        Map.of(
            "itemId", "GATE-DRIFT-01",
            "custodyTier", "internal_eng",
            "tlp", "TLP:AMBER",
            "streamKind", "reviewer_gate",
            "sourcePluginId", "inbox.code_diff_arbitrator",
            "title", "Code Diff Arbitrator: PR #171",
            "summaryPreview", "6-stage anti-slop funnel passed");

    MvcResult created =
        mockMvc
            .perform(
                post("/api/inbox-hub/items")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(gateReq)))
            .andExpect(status().isOk())
            .andReturn();

    String realSha =
        objectMapper.readTree(created.getResponse().getContentAsString()).get("artifactSha256").asText();

    // Wrong expectedArtifactSha256 must return 409 Conflict (ArtifactDrift)
    var driftedDecide =
        Map.of(
            "verdict", "approved_signed",
            "expectedArtifactSha256", "f".repeat(64),
            "signerKeyId", "ed25519:key-01",
            "ed25519Signature", "sig_drift_test");

    mockMvc
        .perform(
            post("/api/inbox-hub/gates/{id}/decide", "GATE-DRIFT-01")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(driftedDecide)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ArtifactDrift"));

    // Valid sign appends immutable Merkle receipt
    var validDecide =
        Map.of(
            "verdict", "approved_signed",
            "expectedArtifactSha256", realSha,
            "signerKeyId", "ed25519:key-01",
            "ed25519Signature", "sig_valid_merkle_01");

    MvcResult decided =
        mockMvc
            .perform(
                post("/api/inbox-hub/gates/{id}/decide", "GATE-DRIFT-01")
                    .contentType(MediaType.APPLICATION_JSON)
                    .content(objectMapper.writeValueAsString(validDecide)))
            .andExpect(status().isOk())
            .andExpect(jsonPath("$.itemStatus").value("signed_released"))
            .andReturn();

    long seqNo =
        objectMapper
            .readTree(decided.getResponse().getContentAsString())
            .get("receipt")
            .get("seqNo")
            .asLong();

    // Verify ledger returns VERIFIED
    mockMvc
        .perform(get("/api/inbox-hub/ledger/verify").param("enclave", "internal_eng"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.valid").value(true))
        .andExpect(jsonPath("$.status").value("VERIFIED"))
        .andExpect(jsonPath("$.totalEntries").value(1))
        .andExpect(jsonPath("$.verifiedCount").value(1));

    // Tamper 1 historical row directly in DB -> ledger/verify must detect MERKLE_CHAIN_BROKEN
    InboxDecisionLedgerEntity row = ledgerRepository.findById(seqNo).orElseThrow();
    row.setVerdict("waived_signed");
    ledgerRepository.saveAndFlush(row);

    mockMvc
        .perform(get("/api/inbox-hub/ledger/verify").param("enclave", "internal_eng"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.valid").value(false))
        .andExpect(jsonPath("$.status").value("MERKLE_CHAIN_BROKEN"))
        .andExpect(jsonPath("$.brokenSeqNo").value(seqNo))
        .andExpect(jsonPath("$.brokenReason").isNotEmpty());
  }

  @Test
  void sabInbox05_quietModeBuffersNonCriticalItemsAndCaptureRoutingWorks() throws Exception {
    // Seed a comms message + a non-urgent reviewer gate + a raw capture in internal_eng
    var commsReq =
        Map.of(
            "itemId", "COMMS-01",
            "custodyTier", "internal_eng",
            "streamKind", "comms_message",
            "title", "Matrix thread: CI cache warm-up",
            "summaryPreview", "Non-urgent engineering chat message");
    mockMvc
        .perform(
            post("/api/inbox-hub/items")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(commsReq)))
        .andExpect(status().isOk());

    var nonUrgentGate =
        Map.of(
            "itemId", "GATE-NORMAL-01",
            "custodyTier", "internal_eng",
            "streamKind", "reviewer_gate",
            "sourcePluginId", "inbox.epistemic_publish_gate",
            "title", "Epistemic publish draft",
            "summaryPreview", "Routine publish review",
            "praxisBlockerCount", 0,
            "clingoPriorityRank", 500);
    mockMvc
        .perform(
            post("/api/inbox-hub/items")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(nonUrgentGate)))
        .andExpect(status().isOk());

    var captureReq =
        Map.of(
            "itemId", "CAP-01",
            "custodyTier", "internal_eng",
            "streamKind", "raw_capture",
            "title", "Whisper walk: CSR mux [[ADR-0018]] ~45m",
            "summaryPreview", "Invoice €184.20 due 2026-12-30 IBAN DE89370400440532013000",
            "captureKind", "voice",
            "audioDurationLabel", "01:42");
    mockMvc
        .perform(
            post("/api/inbox-hub/items")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(captureReq)))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.extractedEntities.wikilinks[0]").value("ADR-0018"))
        .andExpect(jsonPath("$.extractedEntities.durationMinutes").value(45))
        .andExpect(jsonPath("$.extractedEntities.isoDates[0]").value("2026-12-30"))
        .andExpect(jsonPath("$.extractedEntities.amounts[0]").value("€184.20"))
        .andExpect(jsonPath("$.extractedEntities.ibans[0]").value("DE89370400440532013000"));

    // With quietMode=true in internal_eng, non-critical items buffer into quietBufferedItems
    mockMvc
        .perform(
            get("/api/inbox-hub/bootstrap")
                .param("enclave", "internal_eng")
                .param("quietMode", "true"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.quietMode").value(true))
        .andExpect(jsonPath("$.items.length()").value(0))
        .andExpect(jsonPath("$.quietBufferedCount").value(3))
        .andExpect(jsonPath("$.quietBufferedItems.length()").value(3));

    // Route capture CAP-01 to task -> status becomes routed with undoSupported=true
    mockMvc
        .perform(
            post("/api/inbox-hub/captures/{id}/route", "CAP-01")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("target", "task"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.itemId").value("CAP-01"))
        .andExpect(jsonPath("$.target").value("task"))
        .andExpect(jsonPath("$.status").value("routed"))
        .andExpect(jsonPath("$.undoSupported").value(true));

    // Undo routing via PATCH back to triage
    mockMvc
        .perform(
            patch("/api/inbox-hub/items/{id}", "CAP-01")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("status", "triage"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("triage"));

    // Archive COMMS-01 via PATCH and verify triage count drops
    mockMvc
        .perform(
            patch("/api/inbox-hub/items/{id}", "COMMS-01")
                .contentType(MediaType.APPLICATION_JSON)
                .content(objectMapper.writeValueAsString(Map.of("status", "archived"))))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.status").value("archived"));

    mockMvc
        .perform(
            get("/api/inbox-hub/bootstrap")
                .param("enclave", "internal_eng")
                .param("quietMode", "false"))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.items.length()").value(2));
  }
}
