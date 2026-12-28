package com.modulo.career;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.approval.ApprovalSigningService;
import com.modulo.files.WorkspaceFileStore;
import com.modulo.inbox.*;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.inboxhub.InboxHubDtos.CreateItemRequest;
import com.modulo.inboxhub.InboxHubService;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisInbox;
import com.modulo.integrations.praxis.PraxisTriggerRuns;
import com.modulo.remote.RemoteCredentialStore;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateStore;
import com.modulo.user.User;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.security.KeyPairGenerator;
import java.util.Base64;
import java.util.List;
import java.util.Map;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.*;
import org.junit.jupiter.api.io.TempDir;
import org.mockito.ArgumentCaptor;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

/** ADR-0023 with real tables and keys. The bundle is the one that Noesis signed for the tests of Praxis. */
@Testcontainers
class CareerServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB =
      new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));

  /** What Python makes of the same bundle; also in the receipt of Noesis. */
  private static final String BUNDLE_SHA = "e7dd8418335d97a2367232b5d63ad426cbbfeabbf8082b0784662da0da2593dd";
  private static DriverManagerDataSource source;
  @TempDir static Path keys;

  private final ObjectMapper json = new ObjectMapper();
  private final JdbcTemplate jdbc = new JdbcTemplate(source);
  private final AuthenticatedUserService users = mock(AuthenticatedUserService.class);
  private final InboxHubService hub = mock(InboxHubService.class);
  private final User user = new User();
  private WorkspaceFileStore files;
  private PluginStateStore state;
  private RemoteCredentialStore secrets;
  private InboxService inbox;
  private CareerService career;
  private CareerRuns runs;
  private final PraxisClient client = mock(PraxisClient.class);

  @BeforeAll
  static void migrate() throws Exception {
    source = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    Flyway.configure().dataSource(source).locations("classpath:db/postgresql").load().migrate();
    new JdbcTemplate(source).update("insert into users(id, username) values (1, 'one'), (2, 'two')");
    var pair = KeyPairGenerator.getInstance("Ed25519").generateKeyPair();
    Files.write(keys.resolve("private.der"), pair.getPrivate().getEncoded());
    Files.write(keys.resolve("public.der"), pair.getPublic().getEncoded());
  }

  @BeforeEach
  void setUp() {
    for (String table : List.of("inbox_cards", "career_accounts", "career_runs", "career_takeovers", "praxis_trigger_runs", "workspace_files", "plugin_state")) jdbc.update("delete from " + table);
    user.setId(1L);
    user.setUsername("one");
    user.setOidcSubject("sub-1");
    user.setJwtIssuer("https://id.example.test");
    when(users.requireUserId()).thenReturn(1L);
    when(users.requireUser()).thenReturn(user);
    var manager = new DataSourceTransactionManager(source);
    files = new WorkspaceFileStore(jdbc, users);
    state = new PluginStateStore(jdbc, manager, users, json);
    secrets = new RemoteCredentialStore(jdbc, users, Base64.getEncoder().encodeToString(new byte[32]));
    var signing = new ApprovalSigningService(jdbc, json, keys.resolve("private.der").toString(), keys.resolve("public.der").toString(), true);
    // The real connector of Praxis, which has no server here: a decision must not need one.
    var praxis = new PraxisInbox(given(client), null, null, json, null) {
      @Override public String cause(InboxCard card) { return null; }
      @Override public void deliver(InboxCard card, InboxService.Receipt receipt) { runs.send(card, receipt); }
    };
    var cards = new InboxCards(jdbc);
    // As the application context does it: the inbox and its deliveries know each other.
    var known = new InboxService[1];
    var later = mock(InboxService.class, call -> {
      call.getMethod().setAccessible(true);
      return call.getMethod().invoke(known[0], call.getArguments());
    });
    inbox = new InboxService(jdbc, json, manager, signing, cards, new InboxDeliveries(jdbc, manager, later, List.of(praxis)), List.of(praxis));
    known[0] = inbox;
    career = service("jobs@career.example");
    var followed = new PraxisTriggerRuns(jdbc, manager, given(client), null, null, cards, json);
    runs = new CareerRuns(career, inbox, cards, given(client), followed, files, jdbc, manager, json);
    when(client.installWorkflow(anyString(), anyString())).thenAnswer(call -> json.createObjectNode().put("version", "1.0.0")
        .put("name", ((String) call.getArgument(0)).lines().filter(line -> line.startsWith("name = ")).findFirst().orElseThrow().replaceAll("name = |\"", "")).put("digest", "d".repeat(64)));
    when(client.runWorkflow(anyString(), anyString(), anyString(), any(), anyString(), anyString()))
        .thenAnswer(call -> json.createObjectNode().put("graph_id", "graph-" + call.getArgument(4)));
  }

  private static <T> org.springframework.beans.factory.ObjectProvider<T> given(T bean) {
    var factory = new org.springframework.beans.factory.support.DefaultListableBeanFactory();
    factory.registerSingleton("it", bean);
    @SuppressWarnings("unchecked") var type = (Class<T>) (bean instanceof PraxisClient ? PraxisClient.class : bean.getClass());
    return factory.getBeanProvider(type);
  }

  private CareerService service(String mailbox) {
    return new CareerService(inbox, hub, files, state, secrets, jdbc, json, mailbox);
  }

  private JsonNode bundle() throws Exception {
    return json.readTree(new ClassPathResource("career/grounded.bundle.json").getInputStream());
  }

  private String upload(String id, String type, String content) {
    files.put("personal", id, id, type, content.getBytes(StandardCharsets.UTF_8));
    return "artifact://sha256:" + CareerService.sha256(content.getBytes(StandardCharsets.UTF_8));
  }

  private CareerService.Staged staged(String... open) throws Exception {
    ObjectNode staged = json.createObjectNode().put("schema", JobApplicationCards.STAGED_SCHEMA).put("run_id", "run-1").put("bundle_sha256", BUNDLE_SHA)
        .put("cv_pdf_artifact", upload("cv", "application/pdf", "%PDF cv")).put("cover_pdf_artifact", upload("cover", "application/pdf", "%PDF cover"))
        .put("presubmit_screenshot_artifact", upload("shot", "image/webp", "RIFF"))
        .put("form_fields_artifact", upload("fields", "application/json", "[{\"label\":\"E-mail\",\"question\":\"\",\"required\":true,\"source\":\"$pii.email\",\"value\":\"$pii.email\"}]"))
        .put("encrypted_storage_state_artifact", "artifact://sha256:" + "a".repeat(64)).put("ats_driver", "ashby_v1")
        .put("apply_url_sha256", bundle().path("vacancy").path("apply_url_sha256").asText()).put("staged_form_state_sha256", "b".repeat(64))
        .put("wizard_steps", 1).put("submit_interceptor_locked", true);
    staged.set("unresolved_human_questions", json.valueToTree(List.of(open)));
    return new CareerService.Staged(staged, bundle(), "Example Labs", Map.of("cv", "cv", "cover-letter", "cover", "screenshot", "shot", "form-fields", "fields"));
  }

  private JsonNode board() {
    return state.get("personal", CareerService.NAMESPACE, CareerService.KEY).value().path("applications");
  }

  private static String refusal(org.junit.jupiter.api.function.Executable work) {
    return assertThrows(InboxException.class, work).getReason();
  }

  @Test
  void writesJsonAsPraxisDoes() throws Exception {
    assertEquals(BUNDLE_SHA, CareerService.sha256(CareerService.canonical(bundle())));
    // json.dumps(..., sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    var value = json.readTree("{\"b\":[0.0005,0.00001,1.5e20,2.0,0.91,3,true,null,{},[]],\"a\":\"\\u001f\\u007fé\\\"\\\\\\n/\"}");
    assertEquals("{\"a\":\"\\u001f\u007fé\\\"\\\\\\n/\",\"b\":[0.0005,1e-05,1.5e+20,2.0,0.91,3,true,null,{},[]]}",
        new String(CareerService.canonical(value), StandardCharsets.UTF_8));
  }

  @Test
  void signsExactlyTheStagedApplicationAndPlansTheFollowUps() throws Exception {
    var given = staged();
    InboxCard card = career.stage(1, given);
    String digest = CareerService.sha256(CareerService.canonical(given.staged()));
    assertEquals(digest, card.artifactSha256());
    assertEquals(4, card.payload().path("claims").size());
    assertEquals("$pii.email", card.payload().path("fields").path(0).path("value").asText());
    assertEquals("Preparing", board().path(0).path("status").asText());
    assertEquals("Staged", board().path(0).path("pipeline").path("stage").asText());

    ObjectNode proof = json.createObjectNode().put("schema", CareerService.SUBMISSION_SCHEMA).put("run_id", "run-1").put("staged_sha256", digest)
        .put("receipt_id", card.id().toString()).put("submitted_at", "2026-12-28T10:00:00.123456+00:00");
    proof.set("follow_ups", json.valueToTree(List.of("2027-01-04", "2027-01-18")));
    assertEquals("ApplicationNotSigned", refusal(() -> career.submitted(1, proof)));

    assertEquals("ApplicationNotSigned", refusal(() -> career.dispatch(1, card.id())));
    var receipt = inbox.resolve(1, "sub-1", card.id(), new Resolution("APPROVED", digest, "Send it"));
    String statement = receipt.envelope().path("statement").asText();
    assertTrue(statement.contains(digest) && statement.contains("job_application_preview") && statement.contains("run-1"));
    assertEquals("ApplicationNotSigned", refusal(() -> career.submitted(1, proof)));

    JsonNode inputs = career.dispatch(1, card.id());
    assertEquals(given.staged(), inputs.path("staged"));
    assertEquals(BUNDLE_SHA, CareerService.sha256(CareerService.canonical(inputs.path("bundle"))));
    assertEquals(receipt.envelope(), inputs.path("signoff"));
    assertThrows(InboxException.class, () -> career.dispatch(2, card.id()));
    // For the check in Praxis and in the browser.
    if (System.getenv("CAREER_DISPATCH_OUT") != null) {
      Files.writeString(Path.of(System.getenv("CAREER_DISPATCH_OUT")), json.createObjectNode()
          .put("signer", Base64.getEncoder().encodeToString(Files.readAllBytes(keys.resolve("public.der")))).set("inputs", inputs).toString());
    }

    proof.put("receipt_id", receipt.id().toString());
    career.submitted(1, proof);
    career.submitted(1, proof);
    JsonNode item = board().path(0);
    assertEquals("Applied", item.path("status").asText());
    assertEquals("2026-12-28", item.path("appliedOn").asText());
    assertEquals("2027-01-04", item.path("nextActionOn").asText());
    assertEquals(1, item.path("events").size());
    assertEquals(2, item.path("documents").size());
    var asked = ArgumentCaptor.forClass(CreateItemRequest.class);
    verify(hub, atLeast(2)).createItem(eq(1L), asked.capture());
    assertEquals(2, asked.getAllValues().stream().map(CreateItemRequest::itemId).distinct().count());
    assertTrue(asked.getAllValues().stream().allMatch(item1 -> item1.streamKind().equals("waiting_clock") && item1.slaDueAt() != null));
  }

  @Test
  void refusesWhatDiffersFromTheStagedApplication() throws Exception {
    var given = staged();
    upload("cv", "application/pdf", "%PDF another");
    assertEquals("ArtifactDrift", refusal(() -> career.stage(1, given)));

    var again = staged();
    ((ObjectNode) again.bundle().path("vacancy")).put("role_title", "Other");
    assertEquals("ArtifactDrift", refusal(() -> career.stage(1, again)));

    var unlocked = staged();
    ((ObjectNode) unlocked.staged()).put("submit_interceptor_locked", false);
    assertEquals("InvalidStagedApplication", refusal(() -> career.stage(1, unlocked)));

    InboxCard card = career.stage(1, staged());
    assertArrayEquals("%PDF cv".getBytes(StandardCharsets.UTF_8), career.file(1, card.id(), "cv"));
    upload("cv", "application/pdf", "%PDF another");
    assertEquals("ArtifactDrift", refusal(() -> career.file(1, card.id(), "cv")));
    assertThrows(InboxException.class, () -> career.file(2, card.id(), "cv"));
  }

  @Test
  void anOpenQuestionCannotBeApproved() throws Exception {
    InboxCard card = career.stage(1, staged("Do you need a visa?"));
    assertThrows(InboxException.class, () -> inbox.resolve(1, "sub-1", card.id(), new Resolution("APPROVED", card.artifactSha256(), "yes")));
    assertEquals("REJECTED", inbox.resolve(1, "sub-1", card.id(), new Resolution("REJECTED", card.artifactSha256(), "Visa first")).outcome());
  }

  /** What the worker sends after job-stage. */
  private ObjectNode message(String run, String... open) throws Exception {
    ObjectNode staged = (ObjectNode) staged(open).staged();
    staged.put("run_id", run);
    ObjectNode event = json.createObjectNode().put("event", "staged").put("run_id", run);
    event.set("staged", staged);
    for (var file : Map.of("cv", "cv", "cover-letter", "cover", "screenshot", "shot", "form-fields", "fields").entrySet()) {
      event.withObject("/files").put(file.getKey(), Base64.getEncoder().encodeToString(files.get("personal", file.getValue()).orElseThrow().content()));
    }
    return event;
  }

  private InboxCard card(String external) {
    return inbox.get(1, jdbc.queryForObject("select id from inbox_cards where owner_id = 1 and external_id = ?", java.util.UUID.class, external));
  }

  private String submitKey() {
    var key = ArgumentCaptor.forClass(String.class);
    verify(client, atLeast(0)).runWorkflow(eq("job-submit"), any(), any(), any(), key.capture(), any());
    return String.join(",", key.getAllValues());
  }

  private ObjectNode sent(String run, String receipt) {
    ObjectNode proof = json.createObjectNode().put("schema", CareerService.SUBMISSION_SCHEMA).put("run_id", run)
        .put("staged_sha256", card(run).artifactSha256()).put("receipt_id", receipt).put("submitted_at", "2026-12-28T10:00:00.123456+00:00");
    proof.set("follow_ups", json.valueToTree(List.of("2027-01-04", "2027-01-18")));
    ObjectNode event = json.createObjectNode().put("event", "submitted").put("run_id", run);
    event.set("receipt", proof);
    return event;
  }

  @Test
  void aBundleGoesThroughBothWorkflowsAndOnlyTheSignatureStartsTheSecond() throws Exception {
    var started = runs.stage(1, new CareerRuns.Start(bundle(), json.createObjectNode().put("ok", true), "Example Labs"));
    String run = started.runId();
    var inputs = ArgumentCaptor.forClass(JsonNode.class);
    verify(client).runWorkflow(eq("job-stage"), eq("1.0.0"), any(), inputs.capture(), eq("career-stage-" + run), eq(com.modulo.integrations.praxis.PraxisIdentity.of(1).onBehalfOf()));
    assertEquals(run, inputs.getValue().path("run_id").asText());

    ObjectNode message = message(run);
    ObjectNode changed = message.deepCopy();
    changed.withObject("/files").put("cv", Base64.getEncoder().encodeToString("%PDF other".getBytes(StandardCharsets.UTF_8)));
    assertEquals("ArtifactDrift", refusal(() -> runs.event(changed)));
    assertEquals("CareerRunNotFound", refusal(() -> runs.event(message.deepCopy().put("run_id", "somebody-else"))));
    // The worker has no session. Whose run it is comes from the table.
    when(users.requireUserId()).thenThrow(new IllegalStateException("nobody is signed in"));
    runs.event(message);
    runs.event(message);
    InboxCard card = card(run);
    assertEquals("OPEN", card.state());
    assertEquals("Example Labs", card.payload().path("vacancy").path("employer").asText());
    assertEquals("", submitKey());

    var receipt = inbox.resolve(1, "sub-1", card.id(), new Resolution("APPROVED", card.artifactSha256(), "Send it"));
    assertEquals("DELIVERED", receipt.delivery().state());
    assertEquals("career-submit-" + receipt.id(), submitKey());
    assertEquals(2, jdbc.queryForObject("select count(*) from praxis_trigger_runs where owner_id = 1", Integer.class));

    runs.event(sent(run, receipt.id().toString()));
    runs.event(sent(run, receipt.id().toString()));
    doReturn(1L).when(users).requireUserId();
    assertEquals("Submitted", board().path(0).path("pipeline").path("stage").asText());
    // Late or repeated, the staged message does not ask for a second signature.
    runs.event(message);
    assertEquals("RESOLVED", card(run).state());
  }

  @Test
  void aSavedVacancyIsTailoredAndComesBackToItsOwnRecord() throws Exception {
    var saved = bundle().path("vacancy");
    var board = state.forServer((workspace, namespace, write) -> new PluginStateStore.Access(1L, namespace));
    ObjectNode mine = json.createObjectNode().put("id", saved.path("vacancy_id").asText()).put("company", "Example Labs").put("role", "My words")
        .put("status", "Saved").put("vacancyUrl", saved.path("apply_url").asText()).put("vacancyText", "We look for Python.");
    ObjectNode data = json.createObjectNode().put("version", 1);
    data.putArray("applications").add(mine).add(json.createObjectNode().put("id", "empty").put("status", "Saved"))
        .add(json.createObjectNode().put("id", "gone").put("status", "Applied"));
    long version = 0;
    try { version = board.get(CareerService.WORKSPACE, CareerService.NAMESPACE, CareerService.KEY).version(); } catch (org.springframework.web.server.ResponseStatusException none) { }
    board.put(CareerService.WORKSPACE, CareerService.NAMESPACE, CareerService.KEY, version, CareerService.SCHEMA, 1, data.toString());

    ObjectNode cv = json.createObjectNode().put("language", "de").put("focus", "Security").put("email", "not@for.the.model");
    cv.putArray("entries").add("unk");
    for (String wrong : java.util.List.of("{}", "{\"language\":\"fr\",\"focus\":\"\",\"entries\":[]}", "{\"language\":\"de\",\"focus\":\"\",\"entries\":[7]}")) {
      JsonNode bad = json.readTree(wrong);
      assertEquals("InvalidCvChoice", refusal(() -> runs.tailor(1, new CareerRuns.Tailor(mine.path("id").asText(), bad))));
    }
    assertEquals("VacancyIncomplete", refusal(() -> runs.tailor(1, new CareerRuns.Tailor("empty", null))));
    assertEquals("ApplicationAlreadySent", refusal(() -> runs.tailor(1, new CareerRuns.Tailor("gone", null))));
    assertEquals("ApplicationNotFound", refusal(() -> runs.tailor(2, new CareerRuns.Tailor(mine.path("id").asText(), cv))));
    String run = runs.tailor(1, new CareerRuns.Tailor(mine.path("id").asText(), cv)).runId();
    assertEquals("ApplicationInPreparation", refusal(() -> runs.tailor(1, new CareerRuns.Tailor(mine.path("id").asText(), cv))));
    var inputs = ArgumentCaptor.forClass(JsonNode.class);
    verify(client).runWorkflow(eq("job-tailor"), any(), any(), inputs.capture(), eq("career-stage-" + run), any());
    assertEquals("We look for Python.", inputs.getValue().path("vacancy").path("description").asText());
    assertEquals(json.readTree("{\"language\":\"de\",\"focus\":\"Security\",\"entries\":[\"unk\"]}"), inputs.getValue().path("vacancy").path("cv"));

    ObjectNode message = message(run);
    assertThrows(RuntimeException.class, () -> runs.event(message), "without its bundle");
    ObjectNode other = (ObjectNode) bundle();
    other.withObject("/vacancy").put("vacancy_id", "another");
    assertEquals("ArtifactDrift", refusal(() -> runs.event(message.deepCopy().set("bundle", other))));
    message.set("bundle", bundle());
    runs.event(message);
    runs.event(message);
    assertEquals("OPEN", card(run).state());
    JsonNode after = board.get(CareerService.WORKSPACE, CareerService.NAMESPACE, CareerService.KEY).value().path("applications");
    assertEquals(3, after.size());
    assertEquals("My words", after.get(0).path("role").asText());
    assertEquals("Staged", after.get(0).path("pipeline").path("stage").asText());
    assertEquals(2, after.get(0).path("documents").size());
  }

  @Test
  void aSignatureWaitsForPraxisAndARejectionStartsNothing() throws Exception {
    String run = runs.stage(1, new CareerRuns.Start(bundle(), json.createObjectNode(), null)).runId();
    runs.event(message(run));
    when(client.runWorkflow(eq("job-submit"), any(), any(), any(), any(), any())).thenThrow(new com.modulo.integrations.praxis.PraxisException(503, "down"));
    InboxCard card = card(run);
    assertEquals("PENDING", inbox.resolve(1, "sub-1", card.id(), new Resolution("APPROVED", card.artifactSha256(), "Send it")).delivery().state());

    String other = runs.stage(1, new CareerRuns.Start(bundle(), json.createObjectNode(), null)).runId();
    runs.event(message(other));
    clearInvocations(client);
    InboxCard second = card(other);
    assertNull(inbox.resolve(1, "sub-1", second.id(), new Resolution("REJECTED", second.artifactSha256(), "No")).delivery());
    assertEquals("", submitKey());
  }

  @Test
  void aStandingPermissionSendsWithinItsLimitsUntilItIsRevoked() throws Exception {
    assertEquals("InvalidStandingPermission", refusal(() -> runs.ask(1, new CareerRuns.PermissionRequest(List.of("generic"), 1, 30))));
    assertEquals("InvalidStandingPermission", refusal(() -> runs.ask(1, new CareerRuns.PermissionRequest(List.of("driver_ashby_v1"), 11, 30))));
    InboxCard policy = runs.ask(1, new CareerRuns.PermissionRequest(List.of("driver_ashby_v1"), 1, 30));
    java.util.function.BiFunction<String, String[], String> arrive = (driver, open) -> {
      try {
        String run = runs.stage(1, new CareerRuns.Start(bundle(), json.createObjectNode(), "Example")).runId();
        ObjectNode message = message(run, open);
        ((ObjectNode) message.path("staged")).put("ats_driver", driver);
        runs.event(message);
        return run;
      } catch (Exception failed) {
        throw new IllegalStateException(failed);
      }
    };
    arrive.apply("driver_ashby_v1", new String[0]);
    assertEquals("", submitKey(), "not signed yet");
    var signed = inbox.resolve(1, "sub-1", policy.id(), new Resolution("APPROVED", policy.artifactSha256(), "Yes"));
    assertNull(signed.delivery());
    arrive.apply("driver_lever_v1", new String[0]);
    arrive.apply("driver_ashby_v1", new String[] {"Do you need a visa?"});
    assertEquals("", submitKey(), "another site, or an open question");

    String run = arrive.apply("driver_ashby_v1", new String[0]);
    assertEquals("career-submit-" + run, submitKey());
    var inputs = ArgumentCaptor.forClass(JsonNode.class);
    verify(client).runWorkflow(eq("job-submit"), any(), any(), inputs.capture(), any(), any());
    assertEquals(policy.payload().path("policy"), inputs.getValue().path("signoff").path("policy"));
    assertEquals(signed.envelope(), inputs.getValue().path("signoff").path("signoff"));
    assertEquals(policy.artifactSha256(), CareerService.sha256(CareerService.canonical(inputs.getValue().path("signoff").path("policy"))));
    InboxCard card = card(run);
    assertThrows(InboxException.class, () -> inbox.resolve(1, "sub-1", card.id(), new Resolution("APPROVED", card.artifactSha256(), "Twice")));
    if (System.getenv("CAREER_STANDING_OUT") != null) {
      Files.writeString(Path.of(System.getenv("CAREER_STANDING_OUT")), json.createObjectNode()
          .put("signer", Base64.getEncoder().encodeToString(Files.readAllBytes(keys.resolve("public.der")))).set("inputs", inputs.getValue()).toString());
    }
    assertEquals("ApplicationNotSigned", refusal(() -> runs.event(sent(run, signed.id() + ":another"))));
    runs.event(sent(run, signed.id() + ":" + run));
    assertEquals("WITHDRAWN", card(run).state());
    assertEquals(1, runs.permissions(1).getFirst().usedToday());

    arrive.apply("driver_ashby_v1", new String[0]);
    assertEquals("career-submit-" + run, submitKey(), "the limit of the day");
    jdbc.update("update career_runs set started_at = started_at - interval '2 days'");
    assertEquals("StandingPermissionNotFound", refusal(() -> runs.revoke(2, policy.externalId())));
    runs.revoke(1, policy.externalId());
    assertEquals("revoked", runs.permissions(1).getFirst().state());
    arrive.apply("driver_ashby_v1", new String[0]);
    assertEquals("career-submit-" + run, submitKey(), "revoked");
  }

  @Test
  void theOwnerUsesTheBrowserOfTheWorkerThroughModulo() throws Exception {
    String run = runs.stage(1, new CareerRuns.Start(bundle(), json.createObjectNode(), null)).runId();
    var typed = new java.util.concurrent.atomic.AtomicReference<String>();
    var server = com.sun.net.httpserver.HttpServer.create(new java.net.InetSocketAddress("127.0.0.1", 0), 0);
    String token = "t".repeat(43);
    server.createContext("/" + token + "/", exchange -> {
      typed.set(new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
      exchange.sendResponseHeaders(200, 3);
      exchange.getResponseBody().write("jpg".getBytes(StandardCharsets.UTF_8));
      exchange.close();
    });
    server.start();
    String link = "http://127.0.0.1:" + server.getAddress().getPort() + "/" + token + "/";
    java.util.function.Function<String, ObjectNode> event = where -> json.createObjectNode().put("event", "takeover").put("run_id", run).put("link", where);
    for (String wrong : List.of("http://127.0.0.1:80@evil.example/" + token + "/", "https://evil.example/" + token + "/", link + "../x", "http://10.0.0.1:80/" + token + "/")) {
      assertEquals("InvalidTakeoverLink", refusal(() -> runs.event(event.apply(wrong))));
    }
    runs.event(event.apply(link));
    InboxCard card = card("takeover:" + run);
    assertFalse(card.payload().toString().contains(token));
    assertArrayEquals("jpg".getBytes(StandardCharsets.UTF_8), runs.frame(1, run));
    runs.input(1, run, json.createObjectNode().put("kind", "done"));
    assertEquals("{\"kind\":\"done\"}", typed.get());
    assertEquals("TakeoverNotFound", refusal(() -> runs.frame(2, run)));
    server.stop(0);
    assertEquals("TakeoverEnded", refusal(() -> runs.frame(1, run)));
    assertEquals("WITHDRAWN", card("takeover:" + run).state());
  }

  @Test
  void onlyTheWorkerCanReport(@TempDir Path directory) throws Exception {
    var body = "{\"event\":\"takeover_done\",\"run_id\":\"x\"}".getBytes(StandardCharsets.UTF_8);
    assertEquals("NotFound", refusal(() -> new CareerWorkerController(runs, "").event("Bearer x", body)));
    Path token = directory.resolve("token");
    Files.writeString(token, "short");
    var controller = new CareerWorkerController(runs, token.toString());
    assertEquals("NotFound", refusal(() -> controller.event("Bearer short", body)));
    Files.writeString(token, "k".repeat(40) + "\n");
    assertEquals("Forbidden", refusal(() -> controller.event(null, body)));
    assertEquals("Forbidden", refusal(() -> controller.event("Bearer " + "j".repeat(40), body)));
    assertEquals("CareerRunNotFound", refusal(() -> controller.event("Bearer " + "k".repeat(40), body)));
  }

  @Test
  void showsADocumentAsPictures() throws Exception {
    var out = new java.io.ByteArrayOutputStream();
    try (var pdf = new org.apache.pdfbox.pdmodel.PDDocument()) {
      pdf.addPage(new org.apache.pdfbox.pdmodel.PDPage());
      pdf.addPage(new org.apache.pdfbox.pdmodel.PDPage());
      pdf.save(out);
    }
    var given = staged();
    files.put("personal", "cv", "cv", "application/pdf", out.toByteArray());
    ((ObjectNode) given.staged()).put("cv_pdf_artifact", "artifact://sha256:" + CareerService.sha256(out.toByteArray()));
    InboxCard card = career.stage(1, given);
    var page = career.page(1, card.id(), "cv", 2);
    assertEquals(2, page.of());
    assertEquals(1224, javax.imageio.ImageIO.read(new java.io.ByteArrayInputStream(page.png())).getWidth());
    assertEquals("FileNotFound", refusal(() -> career.page(1, card.id(), "cv", 3)));
    assertEquals("FileNotFound", refusal(() -> career.page(1, card.id(), "form-fields", 1)));
    assertThrows(InboxException.class, () -> career.page(2, card.id(), "cv", 1));
  }

  @Test
  void leadsKeepWhatAPersonWrote() {
    var lead = new CareerService.Lead("ashby:x:1", "Example", "Engineer", "https://jobs.ashbyhq.com/x/1", null, null, 0.91, 0.8, 0.5, true);
    career.leads(1, List.of(lead));
    var record = state.get("personal", CareerService.NAMESPACE, CareerService.KEY);
    ObjectNode mine = record.value().deepCopy();
    ((ObjectNode) mine.path("applications").path(0)).put("role", "My words").put("status", "Interviewing");
    state.put("personal", CareerService.NAMESPACE, CareerService.KEY, record.version(), CareerService.SCHEMA, 1, mine.toString());
    career.leads(1, List.of(lead));
    assertEquals(1, board().size());
    assertEquals("My words", board().path(0).path("role").asText());
    assertEquals("Interviewing", board().path(0).path("status").asText());
    assertEquals("Matched", board().path(0).path("pipeline").path("stage").asText());
    assertEquals("InvalidVacancyLead", refusal(() -> career.leads(1, List.of(
        new CareerService.Lead("x", "E", "R", "javascript:alert(1)", null, null, null, null, null, null)))));
  }

  @Test
  void oneAliasAndOneSealedPasswordForEachEmployer() {
    var first = career.account(1, "Example.com");
    assertTrue(first.created());
    assertTrue(first.alias().matches("jobs\\+[0-9a-f]{12}@career\\.example"));
    assertEquals(first.alias(), career.account(1, "example.com").alias());
    assertNotEquals(first.alias(), career.account(1, "example.org").alias());
    assertNotEquals(first.alias(), career.account(2, "example.com").alias());
    String password = career.password(1, "example.com").orElseThrow();
    assertEquals(24, password.length());
    assertFalse(new String(jdbc.queryForObject("select password from career_accounts where owner_id = 1 and employer_domain = 'example.com'", byte[].class),
        StandardCharsets.ISO_8859_1).contains(password));
    // Moved to another row, it does not open.
    jdbc.update("update career_accounts set password = (select password from career_accounts where owner_id = 1 and employer_domain = 'example.com') where owner_id = 2");
    assertTrue(career.password(2, "example.com").isEmpty());
    assertEquals("InvalidEmployerDomain", refusal(() -> career.account(1, "../x")));
    assertEquals("CareerMailboxNotConfigured", refusal(() -> service("").account(1, "new.example")));
  }

  @Test
  void theTypesForFrontmatterAreValidSchemas() throws Exception {
    var controller = new CareerController(career, runs, state, users, mock(com.modulo.audit.AuditEventService.class), json);
    assertEquals(6, controller.entities().get("registered"));
    controller.entities();
    state.put("personal", CareerController.ENTITIES, "kernel", 0, "career.project", 1, "{\"name\":\"Kernel\",\"skills\":[\"Lean 4\"]}");
    assertThrows(Exception.class, () -> state.put("personal", CareerController.ENTITIES, "bad", 0, "career.project", 1, "{\"role\":\"x\"}"));
    assertArrayEquals(new ClassPathResource("career/career-entities-v1.json").getInputStream().readAllBytes(),
        Files.readAllBytes(Path.of("..", "shared", "career", "career-entities-v1.json")));
  }
}
