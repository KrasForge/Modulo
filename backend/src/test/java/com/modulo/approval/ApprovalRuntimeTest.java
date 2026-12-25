package com.modulo.approval;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.note.Note;
import com.modulo.note.NoteService;
import com.modulo.runs.WorkflowRunService;
import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.util.*;
import java.util.concurrent.*;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.*;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.*;

@Testcontainers
class ApprovalRuntimeTest {
  @Container
  static final PostgreSQLContainer<?> database =
      new PostgreSQLContainer<>(
          org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16")
              .asCompatibleSubstituteFor("postgres"));

  static DriverManagerDataSource source;
  JdbcTemplate jdbc;
  WorkflowRunService runs;
  ApprovalService approvals;
  NoteService notes;
  long policyId;
  Map<String, Object> policyDefinition;
  ObjectMapper json = new ObjectMapper();

  @BeforeAll
  static void migrate() {
    source =
        new DriverManagerDataSource(
            database.getJdbcUrl(), database.getUsername(), database.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
  }

  @BeforeEach
  void setup() throws Exception {
    jdbc = new JdbcTemplate(source);
    jdbc.execute("TRUNCATE users,plugin_registry,approval_signing_keys CASCADE");
    jdbc.update("INSERT INTO users(id,username) VALUES(1,'owner'),(2,'reviewer'),(3,'other')");
    var users = mock(UserRepository.class);
    when(users.findById(anyLong()))
        .thenAnswer(
            call -> {
              var user = new User();
              user.setId(call.getArgument(0));
              user.setUsername("owner");
              return Optional.of(user);
            });
    var manager = new DataSourceTransactionManager(source);
    runs = new WorkflowRunService(jdbc, manager, users);
    notes = mock(NoteService.class);
    approvals =
        new ApprovalService(
            jdbc,
            manager,
            json,
            new TracePolicy(""),
            runs,
            notes,
            new ApprovalSigningService(jdbc, json, "", "", false));
    policyDefinition = graph();
    policyId =
        jdbc.queryForObject(
            "INSERT INTO plugin_registry(name,owner_id,blueprint_name,version,description,author,type,runtime,status,config)"
                + " VALUES (?,?,?,'1','Approval sample','1','INTERNAL','BLUEPRINT','ACTIVE',CAST(? AS jsonb))"
                + " RETURNING id",
            Long.class,
            "blueprint." + UUID.randomUUID(),
            1L,
            "Approval sample",
            json.writeValueAsString(policyDefinition));
    jdbc.update(
        "INSERT INTO plugin_permissions(plugin_id,permission,granted)"
            + " VALUES(?,'approval:request',true)",
        policyId);
    var note = new Note();
    note.setId(10L);
    note.setUserId(1L);
    note.setVersion(1L);
    note.setContent("PRIVATE_PAYLOAD");
    when(notes.save(any())).thenReturn(note);
    when(notes.findByIdForApproval(10L)).thenReturn(Optional.of(note));
  }

  Map<String, Object> graph() {
    return Map.of(
        "irVersion",
        1,
        "nodes",
        List.of(
            Map.of("id", "trigger", "type", "trigger.manual"),
            Map.of(
                "id",
                "request",
                "type",
                "action.approval.request",
                "config",
                Map.of("approverUserId", "2", "expirySeconds", 3600)),
            Map.of("id", "wait", "type", "logic.approval.wait"),
            Map.of("id", "result", "type", "logic.approval.result")),
        "edges",
        List.of(
            edge("exec", "trigger", "then", "request", "in"),
            edge("exec", "request", "then", "wait", "in"),
            edge("exec", "wait", "then", "result", "in"),
            edge("data", "trigger", "note", "request", "context"),
            edge("data", "request", "request", "wait", "request"),
            edge("data", "wait", "request", "result", "request")));
  }

  Map<String, String> edge(String kind, String from, String out, String to, String in) {
    return Map.of("kind", kind, "fromNode", from, "fromPin", out, "toNode", to, "toPin", in);
  }

  ReportReviews reviews() {
    return new ReportReviews(jdbc, runs, approvals, json);
  }

  UUID pending() {
    var report = new Note();
    report.setId(10L);
    report.setUserId(1L);
    report.setVersion(1L);
    report.setContent("PRIVATE_PAYLOAD");
    UUID runId =
        reviews()
            .start(
                new ReportReviews.Policy(policyId, 1L, "1", policyDefinition),
                report,
                UUID.randomUUID());
    assertEquals(
        "WAITING", jdbc.queryForObject("SELECT state FROM workflow_runs WHERE id=?", String.class, runId));
    return jdbc.queryForObject(
        "SELECT id FROM approval_requests WHERE run_id=?", UUID.class, runId);
  }

  ApprovalService.DecisionInput decision(String outcome) {
    return new ApprovalService.DecisionInput(1, UUID.randomUUID(), outcome, "Reviewed.");
  }

  UUID run() {
    return jdbc.queryForObject(
        "SELECT run_ref FROM approval_requests ORDER BY created_at LIMIT 1", UUID.class);
  }

  @org.junit.jupiter.api.io.TempDir java.nio.file.Path keyDirectory;

  private ApprovalSigningService configureSigning(String name) throws Exception {
    var pair = java.security.KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    var secret = keyDirectory.resolve(name + ".pk8");
    var visible = keyDirectory.resolve(name + ".spki");
    java.nio.file.Files.write(secret, pair.getPrivate().getEncoded());
    java.nio.file.Files.write(visible, pair.getPublic().getEncoded());
    var signing =
        new ApprovalSigningService(jdbc, json, secret.toString(), visible.toString(), true);
    approvals =
        new ApprovalService(
            jdbc,
            new DataSourceTransactionManager(source),
            json,
            new TracePolicy(""),
            runs,
            notes,
            signing);
    return signing;
  }

  @Test
  @SuppressWarnings("unchecked")
  void flagshipAuditEngagementReachesSignedReportAndVerifiedBundle() throws Exception {
    jdbc.execute("TRUNCATE application.notes CASCADE");
    jdbc.execute("SELECT setval('hibernate_sequence',1000)");
    var signing = configureSigning("audit-pack");
    when(notes.findById(anyLong())).thenAnswer(call -> loadAuditNote(call.getArgument(0)));
    when(notes.findByIdForApproval(anyLong()))
        .thenAnswer(call -> loadAuditNote(call.getArgument(0)));
    var manager = new DataSourceTransactionManager(source);
    var properties = new com.modulo.knowledge.NotePropertyService(jdbc, json, manager);
    var audit =
        new com.modulo.pack.AuditPackService(
            jdbc,
            json,
            manager,
            properties,
            new ReportReviews(jdbc, runs, approvals, json),
            notes,
            approvals,
            signing);
    var packs = new com.modulo.pack.WorkspacePackService(jdbc, json, manager);
    var manifest = audit.manifest(1, 2);
    var plan = packs.plan(1, manifest, false);
    packs.apply(
        (UUID) plan.get("id"),
        1,
        plan.get("manifest_digest").toString(),
        json.convertValue(
            ((com.fasterxml.jackson.databind.JsonNode) plan.get("plan"))
                .get("requiredCapabilities"),
            List.class));
    assertTrue((Boolean) audit.status(1).get("installed"));
    assertTrue(
        jdbc.queryForObject(
                "SELECT count(*) FROM saved_property_queries WHERE owner_id=1", Integer.class)
            >= 5);
    UUID engagement = UUID.randomUUID();
    audit.create(
        1,
        new com.modulo.pack.AuditPackService.Intake(
            engagement, "Sample access review", "Review vault access control."));
    audit.finding(
        1,
        engagement,
        new com.modulo.pack.AuditPackService.Finding(
            UUID.randomUUID(),
            "Missing role check",
            "high",
            "Withdraw lacks an authorization check.",
            "Require the withdrawal role.",
            "access-control"));
    var generated = audit.report(1, engagement);
    assertNotNull(generated.get("report_note"));
    assertThrows(ResponseStatusException.class, () -> audit.engagement(3, engagement));
    var submitted =
        audit.submit(
            1,
            engagement,
            UUID.randomUUID(),
            true,
            ((Number) generated.get("report_note")).longValue(),
            1L);
    UUID request = (UUID) submitted.get("requestId");
    UUID run = (UUID) submitted.get("runId");
    assertEquals(
        "WAITING",
        jdbc.queryForObject("SELECT state FROM workflow_runs WHERE id=?", String.class, run));
    assertTrue(
        audit.reviewedReport(2, request).get("markdown").toString().contains("Missing role check"));
    assertThrows(ResponseStatusException.class, () -> audit.reviewedReport(3, request));
    approvals.decide(request, 2, decision("APPROVE"));
    assertEquals(1, new ReportReviews(jdbc, runs, approvals, json).finish());
    assertEquals(
        "SUCCEEDED",
        jdbc.queryForObject("SELECT state FROM workflow_runs WHERE id=?", String.class, run));
    var receipt = keyDirectory.resolve("audit-report-receipt.json");
    json.writeValue(receipt.toFile(), audit.reviewedReport(1, request));
    var verifyReport =
        new ProcessBuilder("node", "../scripts/verify-audit-report.mjs", receipt.toString())
            .redirectErrorStream(true)
            .start();
    assertTrue(verifyReport.waitFor(30, TimeUnit.SECONDS));
    String reportOutput =
        new String(
            verifyReport.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
    assertEquals(0, verifyReport.exitValue(), reportOutput);
    assertEquals("APPROVE", json.readTree(reportOutput).path("outcome").asText());
    var bundles = new EvidenceBundleService(jdbc, json, signing);
    var bundle =
        bundles.export(run, 1, new EvidenceBundleService.Options(false, false, false));
    var archive = keyDirectory.resolve("audit-engagement.zip");
    java.nio.file.Files.write(archive, bundle.bytes());
    var verifyBundle =
        new ProcessBuilder(
                "python3",
                "../scripts/verify-evidence-bundle.py",
                archive.toString(),
                bundle.rootHash())
            .redirectErrorStream(true)
            .start();
    assertTrue(verifyBundle.waitFor(30, TimeUnit.SECONDS));
    String bundleOutput =
        new String(
            verifyBundle.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
    assertEquals(0, verifyBundle.exitValue(), bundleOutput);
    long count =
        jdbc.queryForObject("SELECT count(*) FROM application.notes WHERE user_id=1", Long.class);
    var uninstall = packs.planUninstall(1, manifest.getId());
    packs.apply(
        (UUID) uninstall.get("id"),
        1,
        uninstall.get("manifest_digest").toString(),
        json.convertValue(
            ((com.fasterxml.jackson.databind.JsonNode) uninstall.get("plan"))
                .get("requiredCapabilities"),
            List.class));
    assertEquals(
        count,
        jdbc.queryForObject("SELECT count(*) FROM application.notes WHERE user_id=1", Long.class));
  }

  private Optional<Note> loadAuditNote(Long id) {
    var rows =
        jdbc.queryForList("SELECT * FROM application.notes WHERE note_id=? AND user_id=1", id);
    if (rows.isEmpty()) return Optional.empty();
    var row = rows.get(0);
    var note = new Note();
    note.setId(id);
    note.setUserId(1L);
    note.setVersion(((Number) row.get("version")).longValue());
    note.setTitle((String) row.get("title"));
    note.setContent((String) row.get("content"));
    note.setMarkdownContent((String) row.get("markdown_content"));
    return Optional.of(note);
  }

  @Test
  void referenceReviewExportsDeterministicVerifiableBundle() throws Exception {
    var signing = configureSigning("bundle");
    UUID request = pending();
    var bundles = new EvidenceBundleService(jdbc, json, signing);
    var options = new EvidenceBundleService.Options(false, false, false);
    assertThrows(ResponseStatusException.class, () -> bundles.export(run(), 1, options));
    approvals.decide(request, 2, decision("APPROVE"));
    assertEquals(1, reviews().finish());
    var first = bundles.export(run(), 1, options);
    var second = bundles.export(run(), 1, options);
    assertEquals(first.rootHash(), second.rootHash());
    assertArrayEquals(first.bytes(), second.bytes());
    assertThrows(ResponseStatusException.class, () -> bundles.export(run(), 2, options));
    var archive = keyDirectory.resolve("audit.zip");
    java.nio.file.Files.write(archive, first.bytes());
    var process =
        new ProcessBuilder(
                "python3",
                "../scripts/verify-evidence-bundle.py",
                archive.toString(),
                first.rootHash())
            .redirectErrorStream(true)
            .start();
    assertTrue(process.waitFor(30, TimeUnit.SECONDS));
    String output =
        new String(
            process.getInputStream().readAllBytes(), java.nio.charset.StandardCharsets.UTF_8);
    assertEquals(0, process.exitValue(), output);
    var result = json.readTree(output);
    assertEquals("VALID", result.path("integrity").asText());
    assertEquals("INCOMPLETE_REDACTED", result.path("status").asText());
    assertEquals("VALID", result.path("signatures").get(0).path("status").asText());
    var redacted =
        bundles.export(run(), 1, new EvidenceBundleService.Options(true, true, true));
    assertNotEquals(first.rootHash(), redacted.rootHash());
    try (var zip =
        new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(redacted.bytes()))) {
      java.util.zip.ZipEntry file;
      while ((file = zip.getNextEntry()) != null) {
        assertFalse(file.getName().startsWith("signatures/"));
        assertFalse(
            new String(zip.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8)
                .contains("Reviewed."));
      }
    }
  }

  @Test
  void signingFailureRollsBackDecisionAndResume() {
    UUID request = pending();
    var failed = mock(ApprovalSigningService.class);
    when(failed.signDecision(any()))
        .thenThrow(
            new ApprovalFailure(
                org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE,
                "APPROVAL_SIGNING_FAILED"));
    approvals =
        new ApprovalService(
            jdbc,
            new DataSourceTransactionManager(source),
            json,
            new TracePolicy(""),
            runs,
            notes,
            failed);
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    assertEquals(0L, jdbc.queryForObject("SELECT count(*) FROM approval_decisions", Long.class));
    assertEquals(
        "PENDING", jdbc.queryForObject("SELECT state FROM approval_requests", String.class));
    assertNull(
        jdbc.queryForObject("SELECT resume_at FROM workflow_runs", java.sql.Timestamp.class));
  }

  @Test
  void signedDecisionsSurviveRotationAndDetectEveryCoveredFieldChange() throws Exception {
    var first = configureSigning("first");
    UUID request = pending();
    var input = decision("APPROVE");
    var receipt = approvals.decide(request, 2, input);
    assertEquals("SERVER_SIGNED", receipt.get("signatureState"));
    assertEquals(receipt, approvals.decide(request, 2, input));
    UUID decision = (UUID) receipt.get("id");
    var envelope = approvals.signature(request, decision, 2);
    String statement = envelope.get("statement").toString();
    byte[] signature = Base64.getDecoder().decode(envelope.get("signature").toString());
    var key =
        java.security.KeyFactory.getInstance("Ed25519")
            .generatePublic(
                new java.security.spec.X509EncodedKeySpec(
                    Base64.getDecoder().decode(envelope.get("publicKey").toString())));
    assertTrue(
        ApprovalSigningService.verify(
            key, statement.getBytes(java.nio.charset.StandardCharsets.UTF_8), signature));
    var fields = json.readValue(statement, String[].class);
    for (int i = 0; i < fields.length; i++) {
      var changed = fields.clone();
      changed[i] += "changed";
      assertFalse(ApprovalSigningService.verify(key, json.writeValueAsBytes(changed), signature));
    }
    assertThrows(ResponseStatusException.class, () -> approvals.signature(request, decision, 3));
    configureSigning("second");
    UUID secondRequest = pending();
    approvals.decide(secondRequest, 2, decision("REJECT"));
    assertEquals(2L, jdbc.queryForObject("SELECT count(*) FROM approval_signing_keys", Long.class));
    assertEquals(envelope, first.envelope(decision));
    assertThrows(
        org.springframework.dao.DataAccessException.class,
        () ->
            jdbc.update(
                "UPDATE approval_signatures SET signature='changed' WHERE decision_id=?",
                decision));
  }

  @Test
  void pauseApproveAndFinishContainsNoPrivatePayload() {
    UUID request = pending();
    assertThrows(ResponseStatusException.class, () -> approvals.view(request, 3));
    assertFalse(approvals.view(request, 2).toString().contains("PRIVATE_PAYLOAD"));
    var receipt = approvals.decide(request, 2, decision("APPROVE"));
    assertEquals("APPROVED", receipt.get("state"));
    assertEquals(1, reviews().finish());
    assertEquals(0, reviews().finish());
    assertEquals("SUCCEEDED", jdbc.queryForObject("SELECT state FROM workflow_runs", String.class));
  }

  @Test
  void duplicateStaleUnauthorizedAndSelfDecisionsCannotAddVotes() {
    UUID request = pending();
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 1, decision("APPROVE")));
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 3, decision("APPROVE")));
    var input = decision("REJECT");
    assertEquals(approvals.decide(request, 2, input), approvals.decide(request, 2, input));
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    assertThrows(
        ResponseStatusException.class,
        () ->
            approvals.decide(
                request,
                2,
                new ApprovalService.DecisionInput(
                    1, input.idempotencyKey(), "APPROVE", "Changed")));
    assertEquals(1L, jdbc.queryForObject("SELECT count(*) FROM approval_decisions", Long.class));
    assertThrows(
        org.springframework.dao.DataAccessException.class,
        () -> jdbc.update("UPDATE approval_decisions SET outcome='APPROVE'"));
  }

  @Test
  void grantRevocationAndPolicyChangesInvalidatePendingRequests() {
    UUID request = pending();
    approvals.grant(1, policyId, 2, false);
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    approvals.sweep();
    assertEquals(
        "SUPERSEDED", jdbc.queryForObject("SELECT state FROM approval_requests", String.class));
    assertEquals(
        "DEAD_LETTER", jdbc.queryForObject("SELECT state FROM workflow_runs", String.class));
  }

  @Test
  void changedPolicyCannotReceiveAStaleDecision() {
    UUID request = pending();
    jdbc.update(
        "UPDATE plugin_registry SET"
            + " config=jsonb_set(config,'{irVersion}','2'),updated_at=CURRENT_TIMESTAMP WHERE id=?",
        policyId);
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    approvals.sweep();
    assertEquals(
        "SUPERSEDED", jdbc.queryForObject("SELECT state FROM approval_requests", String.class));
  }

  @Test
  void expiryMarksRequestExpiredAndCannotApprove() {
    UUID request = pending();
    jdbc.update(
        "UPDATE approval_requests SET expires_at=clock_timestamp()-INTERVAL '1 second' WHERE id=?",
        request);
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    approvals.sweep();
    assertEquals(
        "EXPIRED", jdbc.queryForObject("SELECT state FROM approval_requests", String.class));
    assertEquals(1, reviews().finish());
    assertEquals("SUCCEEDED", jdbc.queryForObject("SELECT state FROM workflow_runs", String.class));
  }

  @Test
  void noteEvidenceIsRecheckedAndNeverDisclosed() throws Exception {
    var note = new Note();
    note.setId(10L);
    note.setUserId(1L);
    note.setVersion(1L);
    note.setContent("PRIVATE_ORIGINAL");
    when(notes.findByIdForApproval(10L)).thenReturn(Optional.of(note));
    String digest =
        ApprovalService.hash(
            json.copy()
                .enable(
                    com.fasterxml.jackson.databind.SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS)
                .writeValueAsString(policyDefinition));
    var lease =
        runs.create(policyId, 1, "1", digest, "trigger", "trigger.manual", "note-evidence");
    runs.begin(lease);
    var step = runs.startStep(lease, 1, "request", "action.approval.request", Map.of());
    UUID request =
        approvals.request(
            lease, step, "request", Map.of("approverUserId", "2"), Map.of("nested", List.of(note)));
    runs.finishStep(lease, step, "SUCCEEDED", Map.of(), null);
    jdbc.update(
        "INSERT INTO workflow_checkpoints(run_id,sequence,snapshot) VALUES (?,2,'{}'::jsonb)",
        lease.id());
    UUID wait = runs.startStep(lease, 2, "wait", "logic.approval.wait", Map.of());
    approvals.waitFor(lease, wait, request, 2, 0);
    assertFalse(approvals.view(request, 2).toString().contains("PRIVATE_ORIGINAL"));
    note.setContent("CHANGED");
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    assertEquals(0L, jdbc.queryForObject("SELECT count(*) FROM approval_decisions", Long.class));
    note.setContent("PRIVATE_ORIGINAL");
    approvals.decide(request, 2, decision("APPROVE"));
    verify(notes, times(2)).findByIdForApproval(10L);
  }

  @Test
  void approvalCapabilityRevocationBlocksCommit() {
    UUID request = pending();
    jdbc.update("UPDATE plugin_permissions SET granted=false WHERE plugin_id=?", policyId);
    assertThrows(
        ResponseStatusException.class, () -> approvals.decide(request, 2, decision("APPROVE")));
    approvals.sweep();
    assertEquals(
        "SUPERSEDED", jdbc.queryForObject("SELECT state FROM approval_requests", String.class));
  }

  @Test
  void competingDecisionsResolveOnce() throws Exception {
    UUID request = pending();
    var pool = Executors.newFixedThreadPool(2);
    try {
      var tasks =
          List.of(
              pool.submit(
                  () -> {
                    try {
                      approvals.decide(request, 2, decision("APPROVE"));
                      return true;
                    } catch (ResponseStatusException conflict) {
                      return false;
                    }
                  }),
              pool.submit(
                  () -> {
                    try {
                      approvals.decide(request, 2, decision("REJECT"));
                      return true;
                    } catch (ResponseStatusException conflict) {
                      return false;
                    }
                  }));
      assertEquals(1, (tasks.get(0).get() ? 1 : 0) + (tasks.get(1).get() ? 1 : 0));
      assertEquals(1L, jdbc.queryForObject("SELECT count(*) FROM approval_decisions", Long.class));
    } finally {
      pool.shutdownNow();
    }
  }

  /** The review of a report needs no Blueprint runner: request, decision, end of the run. */
  @Test
  void aReportIsReviewedWithoutRunningABlueprint() {
    var report = new Note();
    report.setId(10L);
    report.setUserId(1L);
    report.setContent("Report");
    when(notes.findByIdForApproval(10L)).thenReturn(Optional.of(report));
    var reviews = new ReportReviews(jdbc, runs, approvals, json);
    var policy = new ReportReviews.Policy(policyId, 1L, "1", policyDefinition);
    var asked = UUID.randomUUID();
    UUID run = reviews.start(policy, report, asked);
    assertEquals(run, reviews.start(policy, report, asked));
    var request =
        jdbc.queryForMap(
            "SELECT id,revision,state,node_id FROM approval_requests WHERE run_id=?", run);
    assertEquals("PENDING", request.get("state"));
    assertEquals("request", request.get("node_id"));
    assertEquals(0, reviews.finish());
    var decision =
        approvals.decide(
            (UUID) request.get("id"),
            2L,
            new ApprovalService.DecisionInput(
                ((Number) request.get("revision")).intValue(), UUID.randomUUID(), "APPROVE", null));
    assertEquals("APPROVED", decision.get("state"));
    assertEquals(1, reviews.finish());
    assertEquals(
        "SUCCEEDED",
        jdbc.queryForObject("SELECT state FROM workflow_runs WHERE id=?", String.class, run));
    assertEquals(
        0,
        jdbc.queryForObject(
            "SELECT count(*) FROM workflow_steps WHERE run_id=? AND state<>'SUCCEEDED'",
            Integer.class,
            run));
    assertEquals(0, approvals.sweep());

    report.setUserId(3L);
    assertThrows(ApprovalFailure.class, () -> reviews.start(policy, report, UUID.randomUUID()));
  }
}
