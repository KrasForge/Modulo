package com.modulo.security.isolation;

import static org.junit.jupiter.api.Assertions.*;

import com.modulo.security.*;
import java.time.Instant;
import java.util.*;
import java.util.stream.Collectors;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Qualifier;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.*;
import org.springframework.http.HttpMethod;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.security.oauth2.jwt.*;
import org.springframework.test.context.*;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockMvcRequestBuilders;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.method.HandlerMethod;
import org.springframework.web.multipart.MultipartFile;
import org.springframework.web.servlet.mvc.method.annotation.RequestMappingHandlerMapping;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.utility.DockerImageName;

/**
 * MODULO-INV-01: owner A holds a valid token and knows every identifier of owner B. Runs the whole
 * application on PostgreSQL and calls every mapped endpoint.
 */
@SpringBootTest
@AutoConfigureMockMvc(print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
@ActiveProfiles("docker")
@Import(OwnerIsolationTest.Tokens.class)
@TestInstance(TestInstance.Lifecycle.PER_CLASS)
class OwnerIsolationTest {
  static final String ISSUER = "https://issuer.example.test";
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static { DB.start(); }

  @DynamicPropertySource
  static void properties(DynamicPropertyRegistry registry) {
    registry.add("SPRING_DATASOURCE_URL", DB::getJdbcUrl);
    registry.add("SPRING_DATASOURCE_USERNAME", DB::getUsername);
    registry.add("SPRING_DATASOURCE_PASSWORD", DB::getPassword);
    registry.add("spring.datasource.url", DB::getJdbcUrl);
    registry.add("spring.datasource.username", DB::getUsername);
    registry.add("spring.datasource.password", DB::getPassword);
    registry.add("spring.datasource.driver-class-name", () -> "org.postgresql.Driver");
    registry.add("spring.jpa.database-platform", () -> "org.hibernate.dialect.PostgreSQLDialect");
    registry.add("spring.jpa.hibernate.ddl-auto", () -> "validate");
    registry.add("spring.flyway.enabled", () -> "true");
    registry.add("spring.sql.init.mode", () -> "never");
    registry.add("modulo.security.rate-limit.enabled", () -> "false"); // it would answer instead of the endpoints
    registry.add("server.servlet.context-path", () -> "/");
    registry.add("modulo.security.oidc.issuer-uri", () -> ISSUER);
  }

  /** The token is the subject; signature checks have their own tests. */
  @TestConfiguration
  static class Tokens {
    @Bean @Primary JwtDecoder subjectDecoder() {
      return token -> Jwt.withTokenValue(token).header("alg", "none").issuer(ISSUER).subject(token)
          .claim("email", "user-" + token.substring(4) + "@example.test")
          .issuedAt(Instant.now()).expiresAt(Instant.now().plusSeconds(600)).build();
    }
  }

  /**
   * Tables with rows of several owners that have no row policy, and why. Access to them is checked
   * in the service layer only. A new table must get a policy or a line here.
   */
  static final Map<String, String> WITHOUT_POLICY = Map.ofEntries(
      Map.entry("public.approval_grants", "a reviewer reads grants of the owners who named them"),
      Map.entry("public.approval_requests", "a reviewer decides requests of another owner"),
      Map.entry("public.approval_decisions", "written by the reviewer, read by the owner"),
      Map.entry("public.approval_events", "history of a request, seen by both sides"),
      Map.entry("public.approval_signatures", "belongs to a decision"),
      Map.entry("public.approval_report_artifacts", "the evidence a reviewer is shown"),
      Map.entry("public.audit_pack_engagements", "read while a reviewer decides about its report"),
      Map.entry("public.audit_pack_engagement_records", "belongs to an engagement"),
      Map.entry("public.workflow_runs", "a decision resumes the run of another owner"),
      Map.entry("public.workflow_steps", "belongs to a run"),
      Map.entry("public.workflow_checkpoints", "belongs to a run"),
      Map.entry("public.workflow_alerts", "written while a run of another owner ends"),
      Map.entry("public.workflow_ops_policies", "read while a run of another owner ends"),
      Map.entry("public.workflow_schedules", "belongs to a registry entry"),
      Map.entry("public.workflow_schedule_jobs", "belongs to a registry entry"),
      Map.entry("public.plugin_registry", "installed plugins are shared; blueprints are checked by owner"),
      Map.entry("public.notifications", "a mention notifies another user"),
      Map.entry("public.audit_events", "written for anonymous and failed requests as well"),
      Map.entry("public.marketplace_publishers", "the catalog is public"),
      Map.entry("public.marketplace_installations", "checked while plugins, which are shared, are upgraded"),
      Map.entry("public.marketplace_trust_reports", "reports are counted across owners"),
      Map.entry("public.user_auth_providers", "part of the account, read during sign-in"),
      Map.entry("public.user_custom_attributes", "part of the account, read during sign-in"),
      Map.entry("public.user_preferences", "part of the account, read during sign-in"),
      Map.entry("application.note_search", "requests may not read it; application.search_notes checks the owner"));

  @Autowired MockMvc http;
  @Autowired JdbcTemplate application;
  @Autowired javax.sql.DataSource pool;
  @Autowired org.springframework.cache.CacheManager caches;
  @Autowired @Qualifier("requestMappingHandlerMapping") RequestMappingHandlerMapping mappings;
  JdbcTemplate superuser;
  List<String> tables;

  @Autowired @Qualifier("taskScheduler") org.springframework.scheduling.concurrent.ThreadPoolTaskScheduler workers;

  @BeforeAll void seed() {
    workers.shutdown(); // only requests may touch the rows below
    superuser = new JdbcTemplate(new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword()));
    tables = OwnerSeed.tables(superuser);
  }

  @BeforeEach void freshRows() { OwnerSeed.reset(superuser, tables); }

  @Test void everyTableWithAnOwnerHasAForcedPolicyOrAReason() {
    var owned = superuser.queryForList("select distinct table_schema||'.'||table_name from information_schema.columns "
        + "where table_schema in ('public','application') and column_name in ('owner_id','user_id')", String.class);
    var enforced = Set.copyOf(superuser.queryForList("select n.nspname||'.'||c.relname from pg_class c "
        + "join pg_namespace n on n.oid=c.relnamespace where c.relrowsecurity and c.relforcerowsecurity", String.class));
    var open = owned.stream().filter(t -> !enforced.contains(t) && !WITHOUT_POLICY.containsKey(t)).sorted().toList();
    assertEquals(List.of(), open);
    assertEquals(List.of(), WITHOUT_POLICY.keySet().stream().filter(enforced::contains).toList());
  }

  /** No service code in between: plain SQL on the application's own pool. */
  @Test void theDatabaseHidesRowsFromAnotherOwnerAndFromNobody() throws Exception {
    var enforced = superuser.queryForList("select n.nspname||'.'||c.relname from pg_class c "
        + "join pg_namespace n on n.oid=c.relnamespace where c.relrowsecurity order by 1", String.class);
    assertTrue(enforced.size() >= 50, enforced.toString());
    for (String table : enforced) {
      assertEquals(0, RequestIdentity.as("sub-" + OwnerSeed.A, ISSUER, () -> count(table)), table + " as A");
      assertEquals(0, RequestIdentity.as("sub-" + OwnerSeed.B, "https://other.example.test", () -> count(table)), table + " with a foreign issuer");
      assertEquals(0, RequestIdentity.anonymous(() -> count(table)), table + " without a principal");
      assertEquals(1, RequestIdentity.as("sub-" + OwnerSeed.B, ISSUER, () -> count(table)), table + " as B");
      assertEquals(1, count(table), table + " as the backend itself");
    }
  }

  @Autowired com.modulo.note.NoteSearch search;
  @Autowired org.springframework.transaction.support.TransactionTemplate transactions;

  private List<Long> find(long owner, String text, com.modulo.note.NoteSearch.Filter filter, int most) {
    return transactions.execute(status -> search.ids(owner, text, filter, most).orElseThrow());
  }

  /** The copy of the text has no row policy, so its function has to keep the owners apart. */
  @Test void theTextSearchFindsOnlyNotesOfTheCaller() throws Exception {
    var all = new com.modulo.note.NoteSearch.Filter(List.of(), null, null);
    superuser.update("insert into application.notes(note_id,user_id,title,content,markdown_content,updated_at,version) values "
        + "(7001,?,'Plan','A Secret Harbour','other harbour words','2026-01-01',0),(7002,?,'100% done_x','secret','secret','2026-01-02',0)",
        OwnerSeed.B, OwnerSeed.B);
    var b = "sub-" + OwnerSeed.B;
    assertEquals(List.of(7002L, 7001L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "SECRET", all, 10)), "last changed first");
    assertEquals(List.of(7002L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "secret", all, 1)));
    assertEquals(List.of(7001L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "ret har", all, 10)), "a part of two words");
    assertEquals(List.of(7001L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "harbour w", all, 10)), "only in the Markdown");
    assertEquals(List.of(7002L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "0% d", all, 10)));
    assertEquals(List.of(), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "s%t", all, 10)), "no wildcards");
    var january1 = new com.modulo.note.NoteSearch.Filter(List.of(), null, java.time.LocalDateTime.parse("2026-01-01T12:00:00"));
    assertEquals(List.of(7001L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "secret", january1, 10)));
    var tagged = new com.modulo.note.NoteSearch.Filter(List.of("no such tag"), null, null);
    assertEquals(List.of(), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "secret", tagged, 10)));

    // A may neither name B as the owner nor read the copy itself.
    assertEquals(List.of(), RequestIdentity.as("sub-" + OwnerSeed.A, ISSUER, () -> find(OwnerSeed.A, "secret", all, 10)));
    assertEquals(List.of(), RequestIdentity.as("sub-" + OwnerSeed.A, ISSUER, () -> find(OwnerSeed.B, "secret", all, 10)));
    assertEquals(List.of(), RequestIdentity.anonymous(() -> find(OwnerSeed.B, "secret", all, 10)));
    RequestIdentity.as("sub-" + OwnerSeed.A, ISSUER, () -> assertThrows(org.springframework.dao.DataAccessException.class,
        () -> count("application.note_search")));

    // The copy follows the note, also when a request writes it.
    assertEquals(1, RequestIdentity.as(b, ISSUER, () -> application.update("update application.notes set content='moved', markdown_content='moved' where note_id=7001")));
    assertEquals(List.of(7001L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "moved", all, 10)));
    assertEquals(List.of(7002L), RequestIdentity.as(b, ISSUER, () -> find(OwnerSeed.B, "secret", all, 10)));
    superuser.update("delete from application.notes where note_id in (7001,7002)");
    assertEquals(0, superuser.queryForObject("select count(*) from application.note_search where note_id in (7001,7002)", Integer.class));
  }

  @Test void pagesOfNotesAndLinksCoverEachOnceAndOnlyTheCallers() throws Exception {
    superuser.update("insert into application.notes(note_id,user_id,title,content,version) select n,?,'N'||n,'text',0 from generate_series(8001,8005) n", OwnerSeed.B);
    superuser.update("insert into application.note_links(link_id,link_type,source_note_id,target_note_id) "
        + "select gen_random_uuid(),'RELATED',n,n+1 from generate_series(8001,8004) n");
    var first = mapper.readTree(get(OwnerSeed.B, "/api/notes?limit=3&before=8006"));
    assertEquals(List.of("N8005", "N8004", "N8003"), first.findValuesAsText("title"));
    var second = mapper.readTree(get(OwnerSeed.B, "/api/notes?limit=2&before=8003"));
    assertEquals(List.of("N8002", "N8001"), second.findValuesAsText("title"));
    assertEquals(0, mapper.readTree(get(OwnerSeed.A, "/api/notes?limit=1000")).size());

    var links = new java.util.HashSet<String>();
    String after = "";
    for (int page = 0; page < 5; page++) {
      var got = mapper.readTree(get(OwnerSeed.B, "/api/note-links?limit=2" + after));
      for (var link : got) {
        assertTrue(links.add(link.get("id").asText()));
        assertTrue(link.get("sourceNoteId").isNumber() && link.get("targetNoteId").isNumber() && link.size() == 4, link.toString());
      }
      if (got.size() < 2) break;
      after = "&after=" + got.get(1).get("id").asText();
    }
    assertEquals(superuser.queryForObject("select count(*) from application.note_links", Integer.class), links.size());
    assertEquals(0, mapper.readTree(get(OwnerSeed.A, "/api/note-links?limit=10")).size());
    superuser.update("delete from application.note_links where source_note_id between 8001 and 8005");
    superuser.update("delete from application.notes where note_id between 8001 and 8005");
  }

  /** A capture made without a connection is sent again until an answer arrives, perhaps twice at once. */
  @Test void aKeySentAgainMakesOneNoteAndOneFilePerOwner() throws Exception {
    String key = "7b0f1d9e-aaaa-4bbb-8ccc-000000000001";
    java.util.concurrent.Callable<Long> create = () -> {
      var response = http.perform(MockMvcRequestBuilders.post("/api/notes").contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"Receipt\",\"content\":\"\"}")
          .header("Authorization", "Bearer sub-" + OwnerSeed.B).header(ClientKey.HEADER, key)).andReturn().getResponse();
      assertTrue(response.getStatus() == 201 || response.getStatus() == 200, response.getStatus() + response.getContentAsString());
      return mapper.readTree(response.getContentAsString()).get("id").asLong();
    };
    var ids = new HashSet<Long>();
    try (var pool = java.util.concurrent.Executors.newFixedThreadPool(6)) {
      for (var answer : pool.invokeAll(Collections.nCopies(6, create))) ids.add(answer.get());
    }
    assertEquals(1, ids.size(), ids.toString());
    long note = ids.iterator().next();

    java.util.concurrent.Callable<Long> upload = () -> {
      var response = http.perform(MockMvcRequestBuilders.multipart("/api/attachments/upload")
          .file(new org.springframework.mock.web.MockMultipartFile("file", "receipt.jpg", "image/jpeg", new byte[]{1, 2, 3})).param("noteId", "" + note)
          .header("Authorization", "Bearer sub-" + OwnerSeed.B).header(ClientKey.HEADER, key)).andReturn().getResponse();
      assertEquals(200, response.getStatus(), response.getContentAsString());
      return mapper.readTree(response.getContentAsString()).get("attachmentId").asLong();
    };
    var files = new HashSet<Long>();
    try (var pool = java.util.concurrent.Executors.newFixedThreadPool(4)) {
      for (var answer : pool.invokeAll(Collections.nCopies(4, upload))) files.add(answer.get());
    }
    assertEquals(1, files.size(), files.toString());
    assertEquals(1, superuser.queryForObject("select count(*) from application.attachments where note_id=?", Integer.class, note));

    // The same key of another owner is another note.
    var other = http.perform(MockMvcRequestBuilders.post("/api/notes").contentType(MediaType.APPLICATION_JSON).content("{\"title\":\"Mine\",\"content\":\"\"}")
        .header("Authorization", "Bearer sub-" + OwnerSeed.A).header(ClientKey.HEADER, key)).andReturn().getResponse();
    assertEquals(201, other.getStatus());
    assertEquals("Mine", mapper.readTree(other.getContentAsString()).get("title").asText());
  }

  @Test void anotherOwnerCannotWriteOrAdoptRows() throws Exception {
    RequestIdentity.as("sub-" + OwnerSeed.A, ISSUER, () -> {
      assertEquals(0, application.update("update application.notes set user_id=?", OwnerSeed.A));
      assertEquals(0, application.update("delete from application.notes"));
      assertThrows(org.springframework.dao.DataAccessException.class, () -> application.update(
          "insert into application.notes(note_id,user_id,title,version) values (1,?,'planted',0)", OwnerSeed.B));
      return null;
    });
  }

  /** Transactions of the previous borrower must not leave their identity on the connection. */
  @Test void aPooledConnectionNeverKeepsTheLastCaller() throws Exception {
    for (int i = 0; i < 60; i++) {
      assertEquals(1, RequestIdentity.as("sub-" + OwnerSeed.B, ISSUER, () -> count("application.notes")));
      assertEquals(0, RequestIdentity.as("sub-" + OwnerSeed.A, ISSUER, () -> count("application.notes")));
    }
  }

  /** Endpoints with an identifier in the path that answer A although the identifier is B's. */
  private static final Map<String, String> ANSWERED = Map.ofEntries(
      Map.entry("/api/marketplace/trust/", "the marketplace catalog and its history are public"),
      Map.entry("/api/access-control/notes/{noteId}/", "reads the public chain, not the database"),
      Map.entry("/api/blockchain/notes/{id}", "reads the public chain, not the database"),
      Map.entry("/api/s/{token}", "whoever has the share token may use it"),
      Map.entry("/api/renderers/", "no owned data"),
      Map.entry("/api/v2/performance/cache/", "no owned data"),
      Map.entry("/api/notes/tag/{tagName}", "a filter: empty for A"),
      Map.entry("/api/v2/notes/tag/{tagName}", "a filter: empty for A"),
      Map.entry("/api/note-links/type/{linkType}", "a filter: empty for A"),
      Map.entry("/api/plugins/submissions/developer/{email}", "a filter"),
      Map.entry("/api/workspace-packs/{pack}/", "names a pack of A, which has none"),
      Map.entry("/api/notifications/{id}", "answers 204 whether or not A has such a notification"),
      Map.entry("/api/plugin/ai-notes-summarization/", "reports 'not found' in its body"),
      Map.entry("/api/plugins/calendar-task-manager/google-calendar/sync-task/", "a placeholder without effect"));

  /** What these endpoints check before they look whose object it is. With less, a refusal would prove nothing. */
  private static final Map<String, String> BODIES = Map.ofEntries(
      Map.entry("POST /api/access-control/notes/", "{'granteeAddress':'0x1','permission':'READ','granterAddress':'0x1','revokerAddress':'0x1','ownerAddress':'0x1','public':true}"),
      Map.entry("PUT /api/blockchain/notes/{id}", "{'newContent':'x'}"),
      Map.entry("PUT /api/cti/taxii/collections/", "{'title':'x','revision':0,'tlpCeiling':'amber','enabled':true}"),
      Map.entry("POST /api/praxis/processes/{id}/control", "{'operation':'cancel'}"),
      Map.entry("POST /api/praxis/triggers/{id}/enabled", "{'enabled':true}"),
      Map.entry("POST /api/praxis/triggers/{id}/permission", "{'allowed':true}"),
      Map.entry("PUT /api/cti/notes/", "{'revision':0,'kind':'note','body':'x'}"),
      Map.entry("PUT /api/cti/objects/", "{'revision':0,'kind':'actor','name':'x'}"),
      Map.entry("POST /api/cti/objects/{id}/enrich", "{'provider':'crt.sh'}"),
      Map.entry("POST /api/cti/objects/{id}/merge", "{'into':'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1'}"),
      Map.entry("PUT /api/plugin-state/callback/workspaces/", "{'expectedVersion':0,'schemaId':'x','schemaVersion':1,'value':{}}"),
      Map.entry("PUT /api/workspaces/{workspace}/plugin-state/", "{'expectedVersion':0,'schemaId':'x','schemaVersion':1,'value':{}}"),
      Map.entry("PUT /api/plugins/submissions/{submissionId}/status", "{'status':'APPROVED'}"),
      Map.entry("PUT /api/tasks/{id}/google-calendar", "{'eventId':'x'}"),
      Map.entry("PUT /api/tasks/{id}/progress", "{'progressPercentage':50}"),
      Map.entry("PUT /api/workflow-ops/policies/{blueprint}", "{'retentionDays':30,'payloadHours':24,'failureThreshold':1,'windowMinutes':60,'route':'NONE'}"),
      Map.entry("POST /api/approvals/{id}/decision", "{'expectedRevision':1,'idempotencyKey':'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1','outcome':'APPROVE','comment':'x'}"),
      Map.entry("POST /api/blueprints/{name}/permissions", "{'capability':'NOTES_READ','granted':true}"),
      Map.entry("POST /api/blueprints/{name}/run", "{'requestId':'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1','noteId':900202,'triggerId':'x','confirmed':true}"),
      Map.entry("POST /api/inbox/cards/{id}/resolution", "{'outcome':'MERGE','artifactSha256':'" + "b".repeat(64) + "','rationale':'x'}"),
      Map.entry("POST /api/knowledge/suggestions/{id}/decision", "{'decision':'ACCEPTED'}"),
      Map.entry("POST /api/marketplace/trust/publishers/{id}/revoke", "{'reason':'x'}"),
      Map.entry("POST /api/research/noesis/{id}/refresh", "{'requestId':'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1','expectedVersion':0}"),
      Map.entry("POST /api/templates/{id}/apply", "{'title':'x'}"),
      Map.entry("POST /api/workflow-runs/{id}/retry", "{'requestId':'b1b1b1b1-b1b1-4b1b-8b1b-b1b1b1b1b1b1','checkpoint':0,'confirmSideEffects':true}"));

  /** Neither 403 nor 404, and why that is a refusal all the same. */
  private static final Map<String, String> REFUSED_OTHERWISE = Map.ofEntries(
      Map.entry("GET /api/marketplace/trust/", "the catalog is public, and B's row is no complete release"),
      Map.entry("POST /api/marketplace/trust/", "the catalog is public, and B's row is no complete release"),
      Map.entry("DELETE /api/packs/{packId}", "installed packs are shared; this one is not installed"),
      Map.entry("POST /api/packs/{packId}/", "installed packs are shared; this one is not installed"),
      Map.entry("GET /api/praxis/", "Praxis is not connected here; it is told the caller's name and answers for itself"),
      Map.entry("POST /api/praxis/", "Praxis is not connected here; it is told the caller's name and answers for itself"),
      Map.entry("DELETE /api/praxis/", "Praxis is not connected here; it is told the caller's name and answers for itself"),
      Map.entry("DELETE /api/audit-pack/engagements/{id}/demo", "A has not installed the pack"),
      Map.entry("POST /api/audit-pack/engagements/{id}/", "A has not installed the pack"),
      Map.entry("DELETE /api/pack-studio/drafts/{id}", "409: changed or not there, without saying which"),
      Map.entry("DELETE /api/property-queries/{id}", "409: changed or not there, without saying which"),
      Map.entry("POST /api/workflow-runs/{id}/cancel", "409: finished or not there, without saying which"),
      Map.entry("POST /api/workflow-runs/{id}/retry", "409: running or not there, without saying which"),
      Map.entry("GET /api/plugins/calendar-task-manager/", "400 with 'not found'"),
      Map.entry("POST /api/plugins/calendar-task-manager/notes/{noteId}/suggest-tasks", "400 with 'not found'"),
      Map.entry("POST /api/plugin/ai-notes-summarization/notes/{noteId}/", "400 with 'not found'"),
      Map.entry("POST /api/inbox/reviews/{kind}/{id}/resolution", "the identifier is no kind of review"),
      Map.entry("PUT /api/plugins/submissions/{submissionId}/resubmit", "needs an upload in two parts"),
      Map.entry("PUT /api/remote/credentials/{key}", "a key of A's own store"),
      Map.entry("PUT /api/renderers/{rendererId}/enabled", "no owned data"),
      Map.entry("PUT /api/research/noesis/{id}", "makes a new record in A's own store"));

  @Test void ownerASeesNothingOfOwnerBOnAnyEndpoint() throws Exception {
    var before = OwnerSeed.fingerprint(superuser, tables);
    var calls = sweep(OwnerSeed.A);
    assertTrue(calls.size() > 400, "endpoints: " + calls.size());
    var after = OwnerSeed.fingerprint(superuser, tables);
    var changed = before.entrySet().stream().filter(e -> !rows(after.get(e.getKey())).containsAll(rows(e.getValue())))
        .map(Map.Entry::getKey).toList();
    var leaks = calls.stream().filter(c -> c.body().contains(OwnerSeed.SECRET) && !c.name().contains(" /api/marketplace/trust/"))
        .map(Call::toString).collect(Collectors.joining("\n"));
    var answered = calls.stream().filter(c -> c.name().contains("{") && c.status() < 400)
        .filter(c -> ANSWERED.keySet().stream().noneMatch(path -> c.name().contains(" " + path)))
        .map(Call::toString).collect(Collectors.joining("\n"));
    var unclear = calls.stream().filter(c -> c.name().contains("{") && c.status() >= 400 && !Set.of(401, 403, 404).contains(c.status()))
        .filter(c -> REFUSED_OTHERWISE.keySet().stream().noneMatch(c.name()::startsWith)).map(Call::toString).collect(Collectors.joining("\n"));
    assertAll(
        () -> assertEquals("", unclear, "A was stopped before it was asked whose object it is"),
        () -> assertEquals("", leaks, "content of B reached A"),
        () -> assertEquals("", answered, "A was not refused"),
        () -> assertEquals(List.of(), changed, "rows of B were changed or deleted"));
  }

  /** The policies are a second line: they must not change any answer to the rightful user. */
  @Test void thePoliciesChangeNothingForTheOwnerOrTheReviewer() throws Exception {
    var differences = new ArrayList<String>();
    for (long user : new long[] {OwnerSeed.B, OwnerSeed.REVIEWER}) {
      List<Call> without, with;
      try {
        RequestIdentity.enforcePolicies(pool, false);
        OwnerSeed.reset(superuser, tables);
        without = sweep(user);
      } finally {
        RequestIdentity.enforcePolicies(pool, true);
      }
      OwnerSeed.reset(superuser, tables);
      with = sweep(user);
      for (int i = 0; i < with.size(); i++) {
        if (serviceFailed(with.get(i)) || serviceFailed(without.get(i))) continue;
        if (with.get(i).status() != without.get(i).status()) differences.add(user + " without policies: " + without.get(i) + "\n    with: " + with.get(i));
      }
      if (user == OwnerSeed.B) {
        long own = with.stream().filter(c -> c.status() < 300 && c.body().contains(OwnerSeed.SECRET)).count();
        assertTrue(own >= 60, "endpoints that showed B their own data: " + own);
      }
    }
    assertEquals("", String.join("\n", differences));
  }

  /** A service of others, such as OpenAlex, refused or limited the request. That says nothing about the policies. */
  private static boolean serviceFailed(Call call) {
    return call.name().contains(" /api/remote/") && List.of(429, 502, 503, 504).contains(call.status());
  }

  /** Modulo's own token carries out decisions about these, so nobody may make up the question. */
  @Test void nobodyCreatesACardOfAConnectedSystem() throws Exception {
    for (var source : Map.of("metron", 403, "noesis", 403, "praxis", 403, "morphe", 200).entrySet()) {
      String card = "{\"source\":\"%s\",\"externalId\":\"bf-1\",\"kind\":\"large_backfill\",\"title\":\"x\",\"artifactSha256\":\"%s\"}"
          .formatted(source.getKey(), "a".repeat(64));
      assertEquals(source.getValue(), http.perform(MockMvcRequestBuilders.put("/api/inbox/cards").contentType("application/json").content(card)
          .header("Authorization", "Bearer sub-" + OwnerSeed.A)).andReturn().getResponse().getStatus(), source.getKey());
    }
  }

  /** The garden from the database to the zip: the marked note, and nothing of the others. */
  @Test void theGardenHoldsOnlyMarkedNotesOfTheCaller() throws Exception {
    superuser.update("insert into application.notes(note_id, user_id, title, markdown_content, version) values "
        + "(1, ?, 'Soil', 'See [[Merger plan]].', 0), (2, ?, 'Merger plan', 'hidden', 0)", OwnerSeed.B, OwnerSeed.B);
    superuser.update("insert into note_property_definitions(owner_id, property_key, title, value_type) values (?, 'visibility', 'Visibility', 'text')", OwnerSeed.B);
    superuser.update("insert into note_property_values(owner_id, note_id, property_key, value) values (?, 1, 'visibility', '\"public_garden\"')", OwnerSeed.B);
    assertEquals(Set.of("SHA256SUMS", "index.html", "soil.html", "style.css"), site(OwnerSeed.B).keySet());
    assertTrue(site(OwnerSeed.B).get("soil.html").contains("(private note)"));
    assertFalse(site(OwnerSeed.B).toString().matches("(?s).*(Merger|merger|hidden|" + OwnerSeed.SECRET + ").*"));
    assertEquals(Set.of("SHA256SUMS", "index.html", "style.css"), site(OwnerSeed.A).keySet());
  }

  private Map<String, String> site(long user) throws Exception {
    var response = http.perform(MockMvcRequestBuilders.get("/api/garden/site.zip").header("Authorization", "Bearer sub-" + user)).andReturn().getResponse();
    assertEquals(200, response.getStatus());
    var files = new TreeMap<String, String>();
    try (var zip = new java.util.zip.ZipInputStream(new java.io.ByteArrayInputStream(response.getContentAsByteArray()))) {
      for (var entry = zip.getNextEntry(); entry != null; entry = zip.getNextEntry()) files.put(entry.getName(), new String(zip.readAllBytes(), java.nio.charset.StandardCharsets.UTF_8));
    }
    return files;
  }

  private record Call(String name, int status, String body) {
    @Override public String toString() { return name + " -> " + status + " " + body.substring(0, Math.min(200, body.length())); }
  }

  /** Every mapped endpoint once, with identifiers of B; reads first, deletions last. */
  private List<Call> sweep(long user) {
    caches.getCacheNames().forEach(name -> caches.getCache(name).clear());
    record Target(HttpMethod method, String pattern, HandlerMethod handler) {}
    var targets = new ArrayList<Target>();
    mappings.getHandlerMethods().forEach((mapping, handler) -> {
      if (!handler.getBeanType().getName().startsWith("com.modulo")) return;
      assertFalse(mapping.getMethodsCondition().getMethods().isEmpty(), handler + " answers every method, so none would be tried here");
      for (String pattern : mapping.getPatternValues())
        for (var method : mapping.getMethodsCondition().getMethods()) targets.add(new Target(method.asHttpMethod(), pattern, handler));
    });
    var order = List.of("GET", "PUT", "PATCH", "POST", "DELETE");
    targets.sort(Comparator.comparing((Target t) -> order.indexOf(t.method().name())).thenComparing(Target::pattern));
    var calls = new ArrayList<Call>();
    for (var target : targets) {
      String name = target.method() + " " + target.pattern();
      try {
        var response = call(user, target.method(), target.pattern(), target.handler());
        calls.add(new Call(name, response.getStatus(), response.getContentAsString()));
      } catch (Exception unhandled) {
        calls.add(new Call(name, 500, String.valueOf(unhandled)));
      }
    }
    return calls;
  }

  private org.springframework.mock.web.MockHttpServletResponse call(long user, HttpMethod method, String pattern, HandlerMethod handler) throws Exception {
    var variables = new ArrayList<Object>();
    var types = Arrays.stream(handler.getMethodParameters())
        .filter(p -> p.hasParameterAnnotation(org.springframework.web.bind.annotation.PathVariable.class))
        .map(p -> p.getParameterType()).iterator();
    var matcher = java.util.regex.Pattern.compile("\\{[^}]+}").matcher(pattern);
    while (matcher.find()) variables.add(identifier(types.hasNext() ? types.next() : Long.class));
    boolean upload = Arrays.stream(handler.getMethodParameters()).anyMatch(p -> p.getParameterType() == MultipartFile.class);
    var request = upload
        ? MockMvcRequestBuilders.multipart(method, pattern, variables.toArray()).file("file", "x".getBytes())
        : MockMvcRequestBuilders.request(method, pattern, variables.toArray());
    request.header("Authorization", "Bearer sub-" + user).header("X-User-Id", OwnerSeed.B);
    for (var parameter : handler.getMethodParameters()) {
      var annotation = parameter.getParameterAnnotation(RequestParam.class);
      if (annotation == null || parameter.getParameterType() == MultipartFile.class) continue;
      parameter.initParameterNameDiscovery(new org.springframework.core.DefaultParameterNameDiscoverer());
      String name = annotation.value().isBlank() ? parameter.getParameterName() : annotation.value();
      if (name != null) request.param(name, String.valueOf(identifier(parameter.getParameterType())));
    }
    if (!upload && method != HttpMethod.GET) request.contentType(MediaType.APPLICATION_JSON).content(BODIES.entrySet().stream()
        .filter(e -> (method + " " + pattern).startsWith(e.getKey())).map(e -> e.getValue().replace('\'', '"')).findFirst().orElse(BODY));
    if (pattern.contains("/callback/")) request.header("X-Modulo-Plugin-Token", OwnerSeed.B_KEY);
    var result = http.perform(request).andReturn();
    return result.getResponse();
  }

  private static final String BODY = ("{'id':%1$d,'noteId':%1$d,'userId':%1$d,'ownerId':%1$d,'taskId':%1$d,'parentId':%1$d,"
      + "'sourceNoteId':%1$d,'targetNoteId':%1$d,'noteIds':[%1$d],'title':'planted','name':'%2$s','content':'planted','version':0}")
      .formatted(OwnerSeed.B, OwnerSeed.B_KEY).replace('\'', '"');

  private static Object identifier(Class<?> type) {
    if (type == UUID.class) return OwnerSeed.B_UUID;
    if (type == Long.class || type == long.class) return OwnerSeed.B;
    if (type == Integer.class || type == int.class) return 1;
    if (type == Boolean.class || type == boolean.class) return true;
    return OwnerSeed.B_KEY;
  }

  private static Set<String> rows(String list) {
    return Arrays.stream(list.substring(1, list.length() - 1).split(", ")).filter(s -> !s.isBlank()).collect(Collectors.toSet());
  }

  private static final com.fasterxml.jackson.databind.ObjectMapper mapper = new com.fasterxml.jackson.databind.ObjectMapper();

  private String get(long user, String path) throws Exception {
    var response = http.perform(MockMvcRequestBuilders.get(path).header("Authorization", "Bearer sub-" + user)).andReturn().getResponse();
    assertEquals(200, response.getStatus(), path + ": " + response.getContentAsString());
    return response.getContentAsString();
  }

  private int count(String table) {
    return application.queryForObject("select count(*) from " + table, Integer.class);
  }
}
