package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.approval.DecisionStatement;
import com.modulo.audit.AuditEventService;
import com.modulo.garden.BasanosDisclosureGuard;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.user.User;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPair;
import java.security.KeyPairGenerator;
import java.util.List;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.BeforeAll;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.io.TempDir;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/**
 * Domain I v3.0 ({@code MEV-112}) integration, MockMvc, Keyless Custody Guard, and Ed25519
 * air-gap export receipt verification tests.
 */
@Testcontainers
class DomainIAlphaReviewTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(
          DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));

  private static final String ALPHA_SPEC_SHA = "a".repeat(64);
  private static final String CHORA_WITNESS_SHA = "b".repeat(64);
  private static final String LOGOS_SAFETY_SHA = "c".repeat(64);
  private static final String TAMPERED_SHA = "9".repeat(64);

  private static DriverManagerDataSource source;
  @TempDir static Path keys;
  private static KeyPair pair;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private InboxService inbox;
  private DomainIAlphaReviewCards domainICards;
  private BasanosDecisionVerifier verifier;
  private MockMvc mvc;

  @BeforeAll
  static void migrate() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'reviewer')");
    pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), pair.getPublic().getEncoded());
  }

  @BeforeEach
  void setUp() {
    jdbc.update("delete from inbox_cards");
    var manager = new DataSourceTransactionManager(source);
    var signing =
        new ApprovalSigningService(
            jdbc,
            json,
            keys.resolve("private.der").toString(),
            keys.resolve("public.der").toString(),
            true);
    var cards = new InboxCards(jdbc);
    var audits = new AuditCoreCards(cards, jdbc);
    verifier = new BasanosDecisionVerifier(json);
    inbox = new InboxService(jdbc, json, manager, signing, cards, mock(InboxDeliveries.class), List.of());
    domainICards = new DomainIAlphaReviewCards(inbox);

    var user = new User();
    user.setId(1L);
    user.setUsername("reviewer");
    user.setOidcSubject("sub-mev-reviewer-1");
    user.setJwtIssuer("https://id.example.test");
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUserId()).thenReturn(1L);
    when(users.requireUser()).thenReturn(user);
    when(users.trustedIssuer()).thenReturn("https://id.example.test");

    var controller =
        new InboxController(
            inbox,
            audits,
            mock(LocalReviews.class),
            users,
            mock(AuditEventService.class),
            verifier,
            new BasanosDisclosureGuard(),
            domainICards);
    mvc = MockMvcBuilders.standaloneSetup(controller).build();
  }

  private ObjectNode validBundle(String specId) throws Exception {
    return (ObjectNode)
        json.readTree(
            """
            {
              "schema": "aristoteles.mev.alpha_review/v1",
              "promotion_sink": "modulo://inbox/domain_i_alpha_review",
              "spec_id": "%s",
              "source_target_id": "base:0x7f4c8b1029d02a14c891e4f0a83e2b1d45c091a2:0x3ccfd60b",
              "chain_id": 8453,
              "archetype": "LT-03",
              "alpha_spec_sha256": "sha256:%s",
              "chora_witness_ref": "sha256:%s",
              "logos_safety_receipt": "sha256:%s",
              "sim_scorecard": {
                "net_ev": 1.842,
                "revert_rate": 0.011,
                "bribe_haircut_quantile": 0.75,
                "bribe_haircut_verdict": "VIABLE_ALPHA",
                "numeraire": "WETH",
                "lookback_blocks": 100000,
                "opportunities_simulated": 412,
                "slip_modes": {
                  "exact_backrun": 2.410,
                  "plus_1_tx": 1.842,
                  "plus_1_block": 0.965
                }
              },
              "fork_delta": {
                "fork_base": "morpho-blue-liquidation-v1.1",
                "fork_delta_ratio": 0.14,
                "modified_functions": ["_computeDecayPrice", "settleEpochAuction"]
              },
              "artifact": {
                "path": "mev/%s/mev.alpha_spec-v1.json",
                "sha256": "sha256:%s"
              }
            }
            """
                .formatted(specId, ALPHA_SPEC_SHA, CHORA_WITNESS_SHA, LOGOS_SAFETY_SHA, specId, ALPHA_SPEC_SHA));
  }

  @Test
  void importsValidAlphaPromotionCardAndEmitsVerifiableEd25519AirGapExportReceipt() throws Exception {
    ObjectNode bundle = validBundle("alpha-base-lt03-20261225-01");

    mvc.perform(
            post("/api/inbox/domain-i/alpha-review")
                .contentType(MediaType.APPLICATION_JSON)
                .content(bundle.toString()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.kind").value("domain_i_alpha_review"))
        .andExpect(jsonPath("$.source").value("praxis"))
        .andExpect(jsonPath("$.artifactSha256").value(ALPHA_SPEC_SHA))
        .andExpect(jsonPath("$.payload.simScorecard.netEv").value(1.842))
        .andExpect(jsonPath("$.payload.simScorecard.revertRate").value(0.011))
        .andExpect(jsonPath("$.payload.simScorecard.slipModes.plus_1_tx").value(1.842))
        .andExpect(jsonPath("$.payload.forkDelta.forkBase").value("morpho-blue-liquidation-v1.1"))
        .andExpect(jsonPath("$.payload.forkDelta.forkDeltaRatio").value(0.14))
        .andExpect(jsonPath("$.payload.alphaSpecSha256").value(ALPHA_SPEC_SHA));

    List<InboxCard> open = inbox.list(1L, "OPEN", null, 10);
    assertEquals(1, open.size());
    InboxCard card = open.getFirst();

    // Tampered artifact_sha256 on resolution fails closed with 409 ArtifactDrift
    mvc.perform(
            post("/api/inbox/cards/" + card.id() + "/resolution")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    """
                    {
                      "outcome": "APPROVED",
                      "artifact_sha256": "%s",
                      "rationale": "Approve air-gap export"
                    }
                    """
                        .formatted(TAMPERED_SHA)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ArtifactDrift"));
    assertEquals("OPEN", inbox.get(1L, card.id()).state());

    // Legitimate human approval emits Ed25519 modulo.approval.decision.v1 + airGapExport receipt
    var receipt =
        inbox.resolve(
            1L,
            "https://id.example.test|sub-mev-reviewer-1",
            card.id(),
            new Resolution("APPROVED", ALPHA_SPEC_SHA, "Verified sim_scorecard P75 EV and Logos Z3 safety receipt"));

    JsonNode approvalDecision = receipt.envelope().path("approvalDecision");
    assertEquals("SERVER_SIGNED", approvalDecision.path("signatureState").asText());
    assertEquals("Ed25519", approvalDecision.path("algorithm").asText());
    assertTrue(
        approvalDecision.path("statement").asText().startsWith("[\"modulo.approval.decision.v1\","),
        approvalDecision.path("statement").asText());

    JsonNode airGapExport = receipt.envelope().path("airGapExport");
    assertTrue(airGapExport.isObject());
    assertEquals(DomainIAlphaReviewCards.AIRGAP_EXPORT_RECEIPT_SCHEMA, airGapExport.path("schema").asText());
    assertTrue(airGapExport.path("exportAuthorized").asBoolean());
    assertTrue(airGapExport.path("keylessResearchPlane").asBoolean());
    assertEquals(ALPHA_SPEC_SHA, airGapExport.path("artifactSha256").asText());
    assertEquals(ALPHA_SPEC_SHA, airGapExport.path("alphaSpecSha256").asText());

    // Verify receipt via HTTP 200 endpoint (both embedded approvalDecision and outer envelope)
    ObjectNode verifyOk = json.createObjectNode();
    verifyOk.set("envelope", approvalDecision);
    verifyOk.put("artifact_sha256", ALPHA_SPEC_SHA);
    verifyOk.put("card_id", card.id().toString());
    verifyOk.put("trusted_key_id", approvalDecision.path("keyId").asText());
    mvc.perform(
            post("/api/inbox/domain-i/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyOk.toString()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.format").value("modulo.approval.decision.v1"))
        .andExpect(jsonPath("$.artifactSha256").value(ALPHA_SPEC_SHA))
        .andExpect(jsonPath("$.checkpoint").value(DomainIAlphaReviewCards.AIRGAP_EXPORT_CHECKPOINT))
        .andExpect(jsonPath("$.outcome").value("APPROVED"))
        .andExpect(jsonPath("$.exportAuthorized").value(true));

    // Verify via standalone Node verifier script (scripts/verify-approval.mjs)
    verifyWithNodeScript(receipt.envelope());
    verifyWithNodeScript(approvalDecision);

    // Drifted target artifact_sha256 on verify-receipt fails closed with 409 ArtifactDrift
    ObjectNode verifyDrift = json.createObjectNode();
    verifyDrift.set("envelope", approvalDecision);
    verifyDrift.put("artifact_sha256", TAMPERED_SHA);
    mvc.perform(
            post("/api/inbox/domain-i/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyDrift.toString()))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ArtifactDrift"));

    // Tampered evidenceDigest inside signed statement fails with 409 ArtifactDrift
    ObjectNode tamperedEvidence = (ObjectNode) approvalDecision.deepCopy();
    ArrayNode stmtArr = (ArrayNode) json.readTree(tamperedEvidence.path("statement").asText());
    stmtArr.set(DecisionStatement.FIELDS.indexOf("evidenceDigest"), TAMPERED_SHA);
    tamperedEvidence.put("statement", stmtArr.toString());
    ObjectNode verifyTamperedDigest = json.createObjectNode();
    verifyTamperedDigest.set("envelope", tamperedEvidence);
    verifyTamperedDigest.put("artifact_sha256", ALPHA_SPEC_SHA);
    mvc.perform(
            post("/api/inbox/domain-i/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyTamperedDigest.toString()))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ArtifactDrift"));

    // Forged outcome without re-signing fails with 409 SignatureTampered
    ObjectNode forged = (ObjectNode) approvalDecision.deepCopy();
    ArrayNode forgedArr = (ArrayNode) json.readTree(forged.path("statement").asText());
    forgedArr.set(DecisionStatement.FIELDS.indexOf("outcome"), "REJECTED");
    forged.put("statement", forgedArr.toString());
    ObjectNode verifyForged = json.createObjectNode();
    verifyForged.set("envelope", forged);
    verifyForged.put("artifact_sha256", ALPHA_SPEC_SHA);
    mvc.perform(
            post("/api/inbox/domain-i/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyForged.toString()))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("SignatureTampered"));
  }

  @Test
  void rejectedAlphaCardDoesNotAuthorizeAirGapExport() throws Exception {
    InboxCard card = domainICards.take(1L, validBundle("alpha-base-lt01-reject-01"));
    var receipt =
        inbox.resolve(
            1L,
            "https://id.example.test|sub-mev-reviewer-1",
            card.id(),
            new Resolution("REJECTED", ALPHA_SPEC_SHA, "Bribe competition too volatile on Base"));

    assertTrue(receipt.envelope().path("airGapExport").isMissingNode());
    ObjectNode verifyRejected = json.createObjectNode();
    verifyRejected.set("envelope", receipt.envelope().path("approvalDecision"));
    verifyRejected.put("artifact_sha256", ALPHA_SPEC_SHA);
    mvc.perform(
            post("/api/inbox/domain-i/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyRejected.toString()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.outcome").value("REJECTED"))
        .andExpect(jsonPath("$.exportAuthorized").value(false));
  }

  @Test
  void keylessCustodyGuardRejectsPrivateKeysMnemonicsFundedEoaSecretsAndRelayCredentialsFailClosed()
      throws Exception {
    // 1. Explicit private_key field
    ObjectNode withPrivateKey = validBundle("alpha-leak-pk");
    withPrivateKey.put("private_key", "0x" + "1".repeat(64));
    assertCustodyRejected(withPrivateKey, "KeylessCustodyViolation");

    // 2. Disguised raw 32-byte 0x hex key in an arbitrary field
    ObjectNode withDisguisedHexKey = validBundle("alpha-leak-hex");
    withDisguisedHexKey.put("executor_credential", "0x" + "f".repeat(64));
    assertCustodyRejected(withDisguisedHexKey, "KeylessCustodyViolation");

    // 3. PEM private key embedded in summary
    ObjectNode withPem = validBundle("alpha-leak-pem");
    withPem.put("summary", "-----BEGIN PRIVATE KEY-----\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcw\n-----END PRIVATE KEY-----");
    assertCustodyRejected(withPem, "KeylessCustodyViolation");

    // 4. BIP-39 mnemonic in explicit field AND disguised inside summary
    ObjectNode withMnemonicField = validBundle("alpha-leak-mnemonic-field");
    withMnemonicField.put("mnemonic", "abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon abandon about");
    assertCustodyRejected(withMnemonicField, "KeylessCustodyViolation");

    ObjectNode withDisguisedMnemonic = validBundle("alpha-leak-mnemonic-str");
    withDisguisedMnemonic.put("notes", "legal winner thank year wave sausage worth useful legal winner thank yellow");
    assertCustodyRejected(withDisguisedMnemonic, "KeylessCustodyViolation");

    // 5. Funded EOA secret & Web3 encrypted keystore JSON
    ObjectNode withFundedEoa = validBundle("alpha-leak-eoa");
    withFundedEoa.put("funded_eoa_secret", "searcher-hot-wallet-01");
    assertCustodyRejected(withFundedEoa, "KeylessCustodyViolation");

    ObjectNode withKeystore = validBundle("alpha-leak-keystore");
    ObjectNode ks = withKeystore.putObject("wallet_blob");
    ObjectNode crypto = ks.putObject("crypto");
    crypto.put("cipher", "aes-128-ctr");
    crypto.put("ciphertext", "deadbeef");
    assertCustodyRejected(withKeystore, "KeylessCustodyViolation");

    // 6. Block-builder relay credentials & endpoints
    ObjectNode withRelayCreds = validBundle("alpha-leak-relay-creds");
    withRelayCreds.put("relay_credentials", "0xabc:0xdef");
    assertCustodyRejected(withRelayCreds, "KeylessCustodyViolation");

    ObjectNode withFlashbotsUrl = validBundle("alpha-leak-flashbots");
    withFlashbotsUrl.put("submission_target", "https://relay.flashbots.net");
    assertCustodyRejected(withFlashbotsUrl, "KeylessCustodyViolation");

    ObjectNode withAllowLiveKeys = validBundle("alpha-leak-flag");
    withAllowLiveKeys.put("allow_live_keys", true);
    assertCustodyRejected(withAllowLiveKeys, "KeylessCustodyViolation");

    ObjectNode withAllowRelay = validBundle("alpha-leak-relay-flag");
    withAllowRelay.put("allow_relay_submission", true);
    assertCustodyRejected(withAllowRelay, "KeylessCustodyViolation");

    // 7. Engagement air-gap audit scope contamination
    ObjectNode withAuditScopeLeak = validBundle("alpha-leak-airgap");
    withAuditScopeLeak.put("engagement_airgap_cleared", false);
    assertCustodyRejected(withAuditScopeLeak, "CustodyBlockedAuditScope");

    // 8. Defense in depth: InboxCards.validate also rejects custody violations directly
    ObjectNode directLeak = validBundle("alpha-direct-leak");
    directLeak.put("builder_secret", "titan-secret-token");
    InboxException directEx =
        assertThrows(
            InboxException.class,
            () ->
                InboxCards.validate(
                    new InboxCards.NewCard(
                        "praxis",
                        "alpha-direct-leak",
                        "domain_i_alpha_review",
                        "Leak test",
                        "summary",
                        "mev/leak.json",
                        ALPHA_SPEC_SHA,
                        directLeak)));
    assertEquals(HttpStatus.FORBIDDEN, directEx.getStatusCode());
    assertEquals("KeylessCustodyViolation", directEx.getReason());

    assertEquals(0, inbox.list(1L, "OPEN", null, 10).size(), "No contaminated bundle may be stored");
  }

  @Test
  void rejectsMalformedAlphaReviewPayloadsWithHttp400() throws Exception {
    // Wrong schema
    ObjectNode badSchema = validBundle("alpha-bad-schema");
    badSchema.put("schema", "unknown.schema/v1");
    assertBadRequest(badSchema);

    // Wrong promotion sink
    ObjectNode badSink = validBundle("alpha-bad-sink");
    badSink.put("promotion_sink", "modulo://inbox/other_sink");
    assertBadRequest(badSink);

    // Missing sim_scorecard.slip_modes.plus_1_tx
    ObjectNode missingSlip = validBundle("alpha-missing-slip");
    ((ObjectNode) missingSlip.path("sim_scorecard").path("slip_modes")).remove("plus_1_tx");
    assertBadRequest(missingSlip);

    // Out-of-range revert_rate (> 1.0)
    ObjectNode badRevert = validBundle("alpha-bad-revert");
    ((ObjectNode) badRevert.path("sim_scorecard")).put("revert_rate", 1.5);
    assertBadRequest(badRevert);

    // Missing fork_delta
    ObjectNode missingForkDelta = validBundle("alpha-missing-fork");
    missingForkDelta.remove("fork_delta");
    assertBadRequest(missingForkDelta);

    // Invalid logos_safety_receipt digest
    ObjectNode badLogos = validBundle("alpha-bad-logos");
    badLogos.put("logos_safety_receipt", "sha256:not-a-hex-digest");
    assertBadRequest(badLogos);
  }

  private void assertCustodyRejected(ObjectNode payload, String expectedCode) throws Exception {
    mvc.perform(
            post("/api/inbox/domain-i/alpha-review")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload.toString()))
        .andExpect(status().isForbidden())
        .andExpect(jsonPath("$.code").value(expectedCode));
  }

  private void assertBadRequest(ObjectNode payload) throws Exception {
    mvc.perform(
            post("/api/inbox/domain-i/alpha-review")
                .contentType(MediaType.APPLICATION_JSON)
                .content(payload.toString()))
        .andExpect(status().isBadRequest())
        .andExpect(jsonPath("$.code").value("InvalidDomainIAlphaReview"));
  }

  private static void verifyWithNodeScript(JsonNode envelope) throws Exception {
    Path file = Files.writeString(keys.resolve("domain-i-receipt.json"), envelope.toString());
    var process =
        new ProcessBuilder(
                "node", "../scripts/verify-approval.mjs", file.toString(), envelope.path("keyId").asText())
            .redirectErrorStream(true)
            .start();
    String output = new String(process.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, process.waitFor(), output);
    assertTrue(output.contains("TRUSTED_KEY"), output);
  }
}
