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
 * ADR-0015 (`BASANOS-235` & `BASANOS-249`) integration and sabotage-gate tests:
 * <ul>
 *   <li>`BASANOS-235`: {@code p4} {@code --leads-only} clustered {@code exploit-candidates.json}
 *       prioritization cards import, prioritize/defer lead binding, and stale checkpoint withdrawal.</li>
 *   <li>`BASANOS-249`: Ed25519 {@code modulo.approval.decision.v1} signature emission & verification
 *       and fail-closed HTTP {@code 409 ArtifactDrift} on tampered/drifted {@code artifact_sha256}.</li>
 * </ul>
 */
@Testcontainers
class BasanosFindingTriageTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(
          DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));

  private static final String LEADS_SHA = "1".repeat(64);
  private static final String FINDING_SHA = "2".repeat(64);
  private static final String TAMPERED_SHA = "9".repeat(64);

  private static DriverManagerDataSource source;
  @TempDir static Path keys;
  private static KeyPair pair;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private InboxService inbox;
  private AuditCoreCards audits;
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
    audits = new AuditCoreCards(cards, jdbc);
    verifier = new BasanosDecisionVerifier(json);
    inbox = new InboxService(jdbc, json, manager, signing, cards, mock(InboxDeliveries.class), List.of());

    var user = new User();
    user.setId(1L);
    user.setUsername("reviewer");
    user.setOidcSubject("sub-reviewer-1");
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
            new BasanosDisclosureGuard());
    mvc = MockMvcBuilders.standaloneSetup(controller).build();
  }

  @Test
  void basanos235ImportsP4LeadsOnlyCheckpointAndBindsPrioritizedAndDeferredLeadsIntoSignedDecision()
      throws Exception {
    String checkpointJson =
        """
        {
          "schema": "basanos.leads-checkpoint/v1",
          "engagement": "modulo-dogfood",
          "phase": "p4_manual_review",
          "tlp": "TLP:AMBER",
          "substrates": ["app_service", "systems_native"],
          "title": "Prioritize clustered p4 exploit candidates before p5/p6 compute burn",
          "estimatedCompute": {"p5Minutes": 35, "p6Minutes": 80},
          "artifact": {
            "path": "p4_manual_review/exploit-candidates.json",
            "sha256": "sha256:%s"
          },
          "clusters": [
            {
              "id": "CL-01",
              "title": "Missing tenant RLS filter on batch export",
              "substrate": "app_service",
              "severityHint": "high",
              "laneConvergence": 3,
              "candidates": [
                {"id": "EC-101", "file": "backend/ExportRepo.java", "line": 84, "symbol": "listAll"}
              ]
            },
            {
              "id": "CL-02",
              "title": "Non-critical log formatting edge case",
              "substrate": "systems_native",
              "severityHint": "low",
              "laneConvergence": 1,
              "candidates": [
                {"id": "EC-102", "file": "src/log.rs", "line": 42, "symbol": "fmt_line"}
              ]
            }
          ]
        }
        """
            .formatted(LEADS_SHA);

    mvc.perform(
            post("/api/inbox/basanos/leads")
                .contentType(MediaType.APPLICATION_JSON)
                .content(checkpointJson))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.cards").value(1));

    var open = inbox.list(1L, "OPEN", null, 10);
    assertEquals(1, open.size());
    InboxCard card = open.getFirst();
    assertEquals("audit-core", card.source());
    assertEquals("security_finding_triage", card.kind());
    assertTrue(card.title().startsWith("[p4 --leads-only]"), card.title());
    assertEquals("p4_manual_review/exploit-candidates.json", card.artifactRef());
    assertEquals(LEADS_SHA, card.artifactSha256());
    assertTrue(AuditCoreCards.isLeadsOnlyCard(card.payload()));

    // Unknown or overlapping lead IDs fail closed with 400
    assertEquals(
        "UnknownLeadId",
        assertThrows(
                InboxException.class,
                () ->
                    inbox.resolve(
                        1L,
                        "https://id.example.test|sub-reviewer-1",
                        card.id(),
                        new Resolution("APPROVED", LEADS_SHA, "Proceed", List.of("CL-99"), List.of())))
            .getReason());
    assertEquals(
        "InvalidLeadSelection",
        assertThrows(
                InboxException.class,
                () ->
                    inbox.resolve(
                        1L,
                        "https://id.example.test|sub-reviewer-1",
                        card.id(),
                        new Resolution("APPROVED", LEADS_SHA, "Proceed", List.of("CL-01"), List.of("CL-01"))))
            .getReason());

    // Prioritize CL-01 for p5/p6 and defer CL-02
    var receipt =
        inbox.resolve(
            1L,
            "https://id.example.test|sub-reviewer-1",
            card.id(),
            new Resolution("APPROVED", LEADS_SHA, "Burn p5/p6 compute on RLS cluster only", List.of("CL-01"), List.of("CL-02")));

    assertTrue(receipt.rationale().contains("[leads: prioritize=CL-01; defer=CL-02]"), receipt.rationale());
    JsonNode approvalDecision = receipt.envelope().path("approvalDecision");
    assertTrue(approvalDecision.isObject(), "security_finding_triage must emit modulo.approval.decision.v1");

    var verified = verifier.verifyBasanosReceipt(receipt.envelope(), LEADS_SHA, approvalDecision.path("keyId").asText());
    assertEquals(DecisionStatement.FORMAT, verified.format());
    assertEquals(LEADS_SHA, verified.artifactSha256());
    assertEquals("basanos_p4_leads_only", verified.checkpoint());
    assertTrue(verified.rationale().contains("[leads: prioritize=CL-01; defer=CL-02]"));

    // Both outer modulo.signoff-v1 and inner modulo.approval.decision.v1 verify via scripts/verify-approval.mjs
    verifyWithNodeScript(receipt.envelope());
    verifyWithNodeScript(approvalDecision);
  }

  @Test
  void basanos249TamperedArtifactSha256FailsClosedWithHttp409ArtifactDriftOnResolutionAndVerification()
      throws Exception {
    String findingFile =
        """
        {
          "schema": "audit-core.inbox-card/v1",
          "engagement": "vault-v2",
          "cards": [
            {
              "schema": "audit-core.inbox-card/v1",
              "kind": "security_finding_triage",
              "id": "vault-v2:F-7",
              "engagement": "vault-v2",
              "findingId": "F-7",
              "title": "Unchecked cross-chain replay nonce",
              "summary": "Replayable bridge message across L2 rollups",
              "severity": "critical",
              "tlp": "TLP:AMBER+STRICT",
              "openPoints": ["CVSS 4.0 score 9.4"],
              "actions": ["APPROVED", "REJECTED", "WAIVED"],
              "artifact": {
                "path": "p7_severity_triage/triaged-findings.json",
                "sha256": "sha256:%s"
              }
            }
          ]
        }
        """
            .formatted(FINDING_SHA);

    assertEquals(1, audits.take(1L, json.readTree(findingFile)));
    InboxCard card = inbox.list(1L, "OPEN", null, 10).getFirst();

    // Sabotage Gate 1: submitting a tampered artifact_sha256 to POST /api/inbox/cards/{id}/resolution -> 409 ArtifactDrift
    mvc.perform(
            post("/api/inbox/cards/" + card.id() + "/resolution")
                .contentType(MediaType.APPLICATION_JSON)
                .content(
                    """
                    {
                      "outcome": "APPROVED",
                      "artifact_sha256": "%s",
                      "rationale": "Confirmed critical finding"
                    }
                    """
                        .formatted(TAMPERED_SHA)))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ArtifactDrift"));

    assertEquals(0, jdbc.queryForObject("select count(*) from inbox_receipts", Integer.class));
    assertEquals("OPEN", inbox.get(1L, card.id()).state());

    // Legitimate resolution with exact artifact_sha256 succeeds and emits Ed25519 modulo.approval.decision.v1
    var receipt =
        inbox.resolve(
            1L,
            "https://id.example.test|sub-reviewer-1",
            card.id(),
            new Resolution("APPROVED", FINDING_SHA, "Confirmed critical finding"));

    JsonNode approvalDecision = receipt.envelope().path("approvalDecision");
    assertEquals("SERVER_SIGNED", approvalDecision.path("signatureState").asText());
    assertEquals("Ed25519", approvalDecision.path("algorithm").asText());
    assertTrue(
        approvalDecision.path("statement").asText().startsWith("[\"modulo.approval.decision.v1\","),
        approvalDecision.path("statement").asText());

    // Valid receipt verifies over HTTP 200
    ObjectNode verifyOk = json.createObjectNode();
    verifyOk.set("envelope", approvalDecision);
    verifyOk.put("artifact_sha256", FINDING_SHA);
    verifyOk.put("trusted_key_id", approvalDecision.path("keyId").asText());
    mvc.perform(
            post("/api/inbox/basanos/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyOk.toString()))
        .andExpect(status().isOk())
        .andExpect(jsonPath("$.format").value("modulo.approval.decision.v1"))
        .andExpect(jsonPath("$.artifactSha256").value(FINDING_SHA))
        .andExpect(jsonPath("$.outcome").value("APPROVED"));

    // Sabotage Gate 2: verifying receipt against drifted target artifact_sha256 -> HTTP 409 ArtifactDrift
    ObjectNode verifyDrift = json.createObjectNode();
    verifyDrift.set("envelope", approvalDecision);
    verifyDrift.put("artifact_sha256", TAMPERED_SHA);
    mvc.perform(
            post("/api/inbox/basanos/verify-receipt")
                .contentType(MediaType.APPLICATION_JSON)
                .content(verifyDrift.toString()))
        .andExpect(status().isConflict())
        .andExpect(jsonPath("$.code").value("ArtifactDrift"));

    // Sabotage Gate 3: tampering evidenceDigest (artifact_sha256) inside statement -> HTTP 409 ArtifactDrift
    ObjectNode tamperedEnvelope = (ObjectNode) approvalDecision.deepCopy();
    ArrayNode stmtArray = (ArrayNode) json.readTree(tamperedEnvelope.path("statement").asText());
    int evidenceIdx = DecisionStatement.FIELDS.indexOf("evidenceDigest");
    stmtArray.set(evidenceIdx, TAMPERED_SHA);
    tamperedEnvelope.put("statement", stmtArray.toString());
    InboxException driftEx =
        assertThrows(
            InboxException.class,
            () -> verifier.verifyApprovalDecisionV1(tamperedEnvelope, FINDING_SHA, null));
    assertEquals(HttpStatus.CONFLICT, driftEx.getStatusCode());
    assertEquals("ArtifactDrift", driftEx.getReason());

    // Sabotage Gate 4: tampering outcome without re-signing -> HTTP 409 SignatureTampered
    ObjectNode forgedOutcome = (ObjectNode) approvalDecision.deepCopy();
    ArrayNode forgedStmt = (ArrayNode) json.readTree(forgedOutcome.path("statement").asText());
    int outcomeIdx = DecisionStatement.FIELDS.indexOf("outcome");
    forgedStmt.set(outcomeIdx, "WAIVED");
    forgedOutcome.put("statement", forgedStmt.toString());
    InboxException sigEx =
        assertThrows(
            InboxException.class,
            () -> verifier.verifyApprovalDecisionV1(forgedOutcome, FINDING_SHA, null));
    assertEquals(HttpStatus.CONFLICT, sigEx.getStatusCode());
    assertEquals("SignatureTampered", sigEx.getReason());
  }

  private static void verifyWithNodeScript(JsonNode envelope) throws Exception {
    Path file = Files.writeString(keys.resolve("basanos-receipt.json"), envelope.toString());
    var verifier =
        new ProcessBuilder(
                "node", "../scripts/verify-approval.mjs", file.toString(), envelope.path("keyId").asText())
            .redirectErrorStream(true)
            .start();
    String output = new String(verifier.getInputStream().readAllBytes(), StandardCharsets.UTF_8);
    assertEquals(0, verifier.waitFor(), output);
    assertTrue(output.contains("TRUSTED_KEY"), output);
  }
}
