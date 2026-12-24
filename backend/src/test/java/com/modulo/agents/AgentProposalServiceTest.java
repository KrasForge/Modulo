package com.modulo.agents;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyLong;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.note.Note;
import com.modulo.note.NoteController;
import com.modulo.note.NoteService;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateStore;
import java.util.Optional;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/** MODULO-03: agent writes are proposals; applying one never overwrites a target that changed. */
@Testcontainers
class AgentProposalServiceTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static DriverManagerDataSource ds;
  final ObjectMapper json = new ObjectMapper();
  final ThreadLocal<Long> owner = ThreadLocal.withInitial(() -> 1L);
  JdbcTemplate jdbc;
  PluginStateStore store;
  NoteService notes;
  NoteController noteApi;
  AgentProposalService proposals;

  @BeforeAll
  static void schema() throws Exception {
    ds = new DriverManagerDataSource(DB.getJdbcUrl(), DB.getUsername(), DB.getPassword());
    try (var c = ds.getConnection()) {
      c.createStatement().execute("CREATE TABLE users(id BIGINT PRIMARY KEY)");
      ScriptUtils.executeSqlScript(c, new ClassPathResource("db/postgresql/V3__Versioned_plugin_state.sql"));
      ScriptUtils.executeSqlScript(c, new ClassPathResource("db/postgresql/V5__Plugin_state_grants_and_delivery.sql"));
    }
  }

  @BeforeEach
  void setUp() {
    jdbc = new JdbcTemplate(ds);
    jdbc.execute("TRUNCATE plugin_state_events,plugin_state,users RESTART IDENTITY CASCADE");
    jdbc.update("INSERT INTO users(id) VALUES (1),(2)");
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUserId()).thenAnswer(i -> owner.get());
    store = new PluginStateStore(jdbc, new DataSourceTransactionManager(ds), users, json, PluginStateStore.Limits.defaults());
    notes = mock(NoteService.class);
    noteApi = mock(NoteController.class);
    proposals = new AgentProposalService(store, notes, noteApi, json);
    store.put("personal", "reading-list", "records", 0, "modulo.workspace.reading", 1,
        "{\"version\":1,\"data\":{\"records\":[{\"title\":\"A\"}]}}");
    store.put("personal", "workspace-para", "data", 0, "modulo.workspace.para", 1,
        "{\"version\":1,\"tasks\":[{\"id\":\"t-1\",\"status\":\"Next\"}],\"projects\":[]}");
  }

  JsonNode propose(String body) throws Exception {
    return proposals.propose(json.readTree(body));
  }

  JsonNode apply(String id) {
    return proposals.carryOut(proposals.claim(id, true, "ok"));
  }

  JsonNode reading() {
    return store.get("personal", "reading-list", "records").value();
  }

  @Test
  void anAppendIsOnlyAProposalUntilTheOwnerAppliesIt() throws Exception {
    JsonNode proposal = propose("{\"kind\":\"record_append\",\"target\":{\"namespace\":\"reading-list\",\"key\":\"records\"},"
        + "\"payload\":{\"arrayPath\":\"/data/records\",\"entry\":{\"title\":\"B\"}},\"summary\":\"Add B\",\"agent\":\"claude\"}");
    assertThat(proposal.path("status").asText()).isEqualTo("pending");
    assertThat(proposal.path("baseVersion").asLong()).isEqualTo(1);
    assertThat(reading().path("data").path("records")).hasSize(1);            // nothing written yet
    // The proposal itself reaches clients through the plugin-state outbox (/user/queue/state).
    assertThat(jdbc.queryForObject("SELECT count(*) FROM plugin_state_events WHERE namespace='agent-proposals'", Long.class))
        .isEqualTo(1L);

    JsonNode applied = apply(proposal.path("id").asText());
    assertThat(applied.path("status").asText()).isEqualTo("applied");
    assertThat(reading().path("data").path("records")).hasSize(2);
    assertThat(proposals.list("pending")).isEmpty();
    assertThatThrownBy(() -> apply(proposal.path("id").asText()))
        .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getReason()).isEqualTo("PROPOSAL_DECIDED"));
  }

  @Test
  void aTargetChangedAfterTheProposalIsAConflictAndIsNotOverwritten() throws Exception {
    JsonNode proposal = propose("{\"kind\":\"record_put\",\"target\":{\"namespace\":\"reading-list\",\"key\":\"records\"},"
        + "\"payload\":{\"value\":{\"version\":1,\"data\":{\"records\":[]}}},\"summary\":\"Clear the list\"}");
    store.put("personal", "reading-list", "records", 1, "modulo.workspace.reading", 1,
        "{\"version\":1,\"data\":{\"records\":[{\"title\":\"A\"},{\"title\":\"by hand\"}]}}");
    JsonNode result = apply(proposal.path("id").asText());
    assertThat(result.path("status").asText()).isEqualTo("conflict");
    assertThat(result.path("outcome").path("reason").asText()).isEqualTo("record_changed_since_proposal");
    assertThat(reading().path("data").path("records")).hasSize(2);            // the user's edit survives
  }

  @Test
  void taskStatusIsAppliedToExactlyOneTaskAtTheProposedVersion() throws Exception {
    JsonNode proposal = propose("{\"kind\":\"task_status\",\"target\":{\"taskId\":\"t-1\"},\"payload\":{\"status\":\"Done\"},"
        + "\"summary\":\"Mark t-1 done\"}");
    apply(proposal.path("id").asText());
    JsonNode para = store.get("personal", "workspace-para", "data").value();
    assertThat(para.path("tasks").get(0).path("status").asText()).isEqualTo("Done");
    assertThat(para.path("projects").isArray()).isTrue();                    // the rest is preserved
  }

  @Test
  void notesAreCreatedThroughTheNotesApiAndAnEditedNoteIsNeverClobbered() throws Exception {
    Note created = new Note("Weekly review", "", "");
    created.setId(41L);
    when(noteApi.createNote(any(), any())).thenReturn(ResponseEntity.status(HttpStatus.CREATED).body(created));
    JsonNode create = propose("{\"kind\":\"note_create\",\"payload\":{\"title\":\"Weekly review\",\"content\":\"# Wins\",\"tags\":[\"inbox\"]},"
        + "\"summary\":\"Draft the weekly review\"}");
    verifyNoInteractions(noteApi);
    assertThat(apply(create.path("id").asText()).path("outcome").path("noteId").asLong()).isEqualTo(41);

    Note note = mock(Note.class);
    when(note.getVersion()).thenReturn(3L, 4L);                               // edited between proposal and apply
    when(notes.findById(7L)).thenReturn(Optional.of(note));
    JsonNode update = propose("{\"kind\":\"note_update\",\"target\":{\"noteId\":7},\"payload\":{\"content\":\"rewritten\"},"
        + "\"summary\":\"Tighten the intro\"}");
    assertThat(update.path("baseVersion").asLong()).isEqualTo(3);
    JsonNode result = apply(update.path("id").asText());
    assertThat(result.path("status").asText()).isEqualTo("conflict");
    verify(noteApi, never()).updateNote(anyLong(), any());
  }

  @Test
  void anotherOwnerCannotSeeApplyOrRejectAProposal() throws Exception {
    JsonNode proposal = propose("{\"kind\":\"task_status\",\"target\":{\"taskId\":\"t-1\"},\"payload\":{\"status\":\"Done\"},"
        + "\"summary\":\"Mark done\"}");
    owner.set(2L);
    try {
      assertThat(proposals.list(null)).isEmpty();
      assertThatThrownBy(() -> apply(proposal.path("id").asText()))
          .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
      assertThatThrownBy(() -> proposals.claim(proposal.path("id").asText(), false, "no"))
          .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getStatusCode().value()).isEqualTo(404));
    } finally {
      owner.set(1L);
    }
    assertThat(proposals.claim(proposal.path("id").asText(), false, "not now").value().path("status").asText()).isEqualTo("rejected");
  }

  @Test
  void proposalsCannotTargetProposalsOrUnknownKinds() {
    assertThatThrownBy(() -> propose("{\"kind\":\"record_put\",\"target\":{\"namespace\":\"agent-proposals\",\"key\":\"x\"},"
        + "\"payload\":{\"value\":{}},\"summary\":\"sneaky\"}"))
        .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getReason()).isEqualTo("PROPOSAL_TARGET_FORBIDDEN"));
    assertThatThrownBy(() -> propose("{\"kind\":\"delete_everything\",\"summary\":\"no\"}"))
        .isInstanceOfSatisfying(ResponseStatusException.class, e -> assertThat(e.getReason()).isEqualTo("PROPOSAL_INVALID_KIND"));
  }
}
