package com.modulo.integrations.techne;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.praxis.*;
import com.modulo.migration.SchemaMigrationTool;
import com.modulo.note.Note;
import com.modulo.note.NoteRepository;
import java.util.Optional;
import java.util.concurrent.atomic.AtomicInteger;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;
import org.testcontainers.utility.DockerImageName;

@Testcontainers
class NoteSummaryControllerTest {
  @Container static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  private static final PraxisIdentity.Principal USER = new PraxisIdentity.Principal(7, "user-7");
  private final ObjectMapper json = new ObjectMapper();
  private final Missions missions = mock(Missions.class);
  private final PraxisClient praxis = mock(PraxisClient.class);
  private final NoteRepository notes = mock(NoteRepository.class);
  private final AtomicInteger started = new AtomicInteger();
  private JdbcTemplate jdbc;
  private Note note;
  private NoteSummaryController summaries;

  @BeforeAll static void migrate() { SchemaMigrationTool.flyway(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword()).migrate(); }

  @BeforeEach void setUp() throws Exception {
    jdbc = new JdbcTemplate(new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword()));
    jdbc.execute("TRUNCATE users, praxis_submissions, application.knowledge_preferences CASCADE");
    jdbc.update("INSERT INTO users(id, username) VALUES (7, 'seven')");
    note = new Note("Plan", "Move on Friday");
    note.setId(1L);
    note.setUserId(7L);
    when(notes.findById(1L)).thenReturn(Optional.of(note));
    when(missions.configured()).thenReturn(true);
    when(missions.start(any(), anyString(), eq("note-summary"), any(), eq(""))).thenAnswer(call -> {
      String process = "p-" + started.incrementAndGet();
      jdbc.update("INSERT INTO praxis_submissions(owner_id, process_id, idempotency_key, objective, executor, publish_requested, created_at) VALUES (7, ?, ?, 'o', 'harness', false, clock_timestamp())",
          process, call.getArgument(1));
      return json.createObjectNode().put("process_id", process);
    });
    state("running", "");
    @SuppressWarnings("unchecked") ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
    when(clients.getObject()).thenReturn(praxis);
    var identity = mock(PraxisIdentity.class);
    when(identity.current()).thenReturn(USER);
    summaries = new NoteSummaryController(missions, clients, identity, notes, jdbc, json, 2);
  }

  private void state(String state, String output) {
    var view = json.createObjectNode().put("state", state);
    view.putObject("result").putObject("outcome").put("stdout", output);
    when(praxis.inspect(anyString(), eq("user-7"))).thenReturn(view);
  }

  private void refused(String code) {
    assertEquals(code, assertThrows(PraxisException.class, () -> summaries.ask(1, new NoteSummaryController.Ask(true))).code());
  }

  @Test void techneWritesItAndTheSameTextIsSentOnce() {
    assertEquals("none", summaries.read(1).get("state"));
    assertEquals("running", summaries.ask(1, new NoteSummaryController.Ask(true)).get("state"));
    state("completed", "{\"summary\":\"They move on Friday.\",\"key_points\":[\"Friday\"]}");
    var ready = summaries.ask(1, new NoteSummaryController.Ask(true));
    assertEquals("They move on Friday.", ready.get("summary"));
    assertEquals("Friday", ((JsonNode) ready.get("key_points")).get(0).asText());
    assertEquals(true, ready.get("current"));
    assertEquals(1, started.get());
    note.setContent("Move on Monday");
    note.setMarkdownContent("Move on Monday");
    assertEquals(false, summaries.read(1).get("current"));
  }

  @Test void whatFailedCanBeAskedAgainWithinTheLimitOfTheDay() {
    summaries.ask(1, new NoteSummaryController.Ask(true));
    state("failed", "");
    assertEquals("failed", summaries.read(1).get("state"));
    summaries.ask(1, new NoteSummaryController.Ask(true));
    assertEquals(2, started.get());
    refused("summary_limit");
  }

  @Test void nothingIsSentWithoutConsentWithAiOffOrForAnotherOwner() {
    assertEquals("consent_required", assertThrows(PraxisException.class, () -> summaries.ask(1, new NoteSummaryController.Ask(false))).code());
    jdbc.update("INSERT INTO application.knowledge_preferences(owner_id, provider_mode) VALUES (7, 'OFF')");
    refused("ai_disabled");
    note.setUserId(8L);
    refused("note_not_found");
    note.setUserId(7L);
    when(missions.configured()).thenReturn(false);
    refused("techne_not_configured");
    assertEquals(0, started.get());
  }
}
