package com.modulo.harness;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.agents.AgentProposalService;
import com.modulo.blueprint.BlueprintNodeExecutionContext;
import com.modulo.blueprint.BlueprintNodeRegistry;
import com.modulo.blueprint.interpreter.BlueprintIRGraph;
import com.modulo.steps.NoteTagFilter;
import com.modulo.note.Note;
import com.modulo.note.NoteController;
import com.modulo.note.NoteService;
import com.modulo.research.NoesisGateway;
import com.modulo.security.AuthenticatedUserService;
import com.modulo.state.PluginStateStore;
import com.modulo.tag.Tag;
import com.modulo.tag.TagService;
import java.util.HashMap;
import java.util.Map;
import java.util.concurrent.atomic.AtomicLong;
import org.junit.jupiter.api.*;
import org.springframework.core.io.ClassPathResource;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.datasource.DataSourceTransactionManager;
import org.springframework.jdbc.datasource.DriverManagerDataSource;
import org.springframework.jdbc.datasource.init.ScriptUtils;
import org.springframework.web.server.ResponseStatusException;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Container;
import org.testcontainers.junit.jupiter.Testcontainers;

/**
 * MODULO-04 journey: a capture tagged #inbox → Noesis triage → cited brief, capture tagged
 * #triaged → follow-ups pending in the Approvals inbox, with no loop and nothing created unasked.
 */
@Testcontainers
class PersonalHarnessJourneyTest {
  @Container
  static final PostgreSQLContainer<?> DB = new PostgreSQLContainer<>(
      org.testcontainers.utility.DockerImageName.parse("pgvector/pgvector:pg16").asCompatibleSubstituteFor("postgres"));
  static DriverManagerDataSource ds;
  final ObjectMapper json = new ObjectMapper();
  NoesisGateway noesis;
  NoteService notes;
  AgentProposalService proposals;
  PersonalHarnessNodes nodes;
  final AtomicLong ids = new AtomicLong(100);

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
    var jdbc = new JdbcTemplate(ds);
    jdbc.execute("TRUNCATE plugin_state_events,plugin_state,users RESTART IDENTITY CASCADE");
    jdbc.update("INSERT INTO users(id) VALUES (1)");
    var users = mock(AuthenticatedUserService.class);
    when(users.requireUserId()).thenReturn(1L);
    var store = new PluginStateStore(jdbc, new DataSourceTransactionManager(ds), users, json, PluginStateStore.Limits.defaults());
    notes = mock(NoteService.class);
    when(notes.save(any())).thenAnswer(i -> {
      Note note = i.getArgument(0);
      if (note.getId() == null) note.setId(ids.incrementAndGet());
      return note;
    });
    TagService tags = mock(TagService.class);
    when(tags.createOrGetTag(anyString())).thenAnswer(i -> new Tag(i.getArgument(0)));
    noesis = mock(NoesisGateway.class);
    proposals = new AgentProposalService(store, notes, mock(NoteController.class), json);
    nodes = new PersonalHarnessNodes(null, new CaptureTriage(noesis, notes, tags, proposals, json), notes, tags, json);
  }

  static ObjectNode answer(ObjectMapper json) {
    ObjectNode root = json.createObjectNode();
    root.put("as_of_ms", 1);
    ObjectNode data = root.putObject("data");
    data.put("answer_contract", "noesis-answer-v1").put("answer_status", "answered");
    var statements = data.putArray("statements");
    for (int i = 1; i <= 2; i++) {
      ObjectNode s = statements.addObject();
      s.put("id", "f-" + i).put("text", "Finding " + i).put("verdict", "supported").put("citation_state", "single-source");
      ObjectNode e = s.putArray("supporting_evidence").addObject();
      e.put("cited", true).put("url", "https://source.test/" + i).put("document_id", "doc-" + i).put("title", "Source " + i)
          .put("visibility", "public");
      s.putArray("contradicting_evidence");
    }
    return root;
  }

  BlueprintNodeExecutionContext context(String type, Map<String, Object> config, Map<String, Object> inputs) {
    var node = new BlueprintIRGraph.IRNode();
    node.setId(type);
    node.setType(type);
    node.setNodeVersion(1);
    node.setConfig(config);
    return new BlueprintNodeExecutionContext(node, inputs, 9L, 1L, null);
  }

  Note capture() {
    Note note = new Note("Heat pumps in old buildings", "Do they work without new radiators?", "");
    note.setId(1L);
    note.getTags().add(new Tag("inbox"));
    return note;
  }

  @Test
  void aCaptureBecomesACitedBriefAndPendingFollowUpsWithoutLooping() {
    when(noesis.answer(eq("general"), anyString())).thenReturn(answer(json));
    Map<String, Object> trigger = Map.of("tag", "inbox", "skipTag", "triaged");
    Note capture = capture();
    assertThat(NoteTagFilter.matches(capture, trigger)).isTrue();

    var triaged = nodes.triage(context("action.harness.triage", Map.of("domain", "general"), Map.of("note", capture)));
    assertThat(triaged.outputs()).containsEntry("status", "answered").containsEntry("findings", 2);
    Note brief = (Note) triaged.outputs().get("brief");
    assertThat(brief.getTitle()).isEqualTo("Brief: Heat pumps in old buildings");
    assertThat(brief.getContent()).contains("- Finding 1 [1]", "- Finding 2 [2]", "## Sources",
        "[1] Source 1 https://source.test/1");
    // The capture now carries #triaged, so saving it again does not start the flow again.
    assertThat(NoteTagFilter.matches(capture, trigger)).isFalse();
    verify(noesis).answer("general", "Heat pumps in old buildings: Do they work without new radiators?");

    var followed = nodes.followUp(context("action.harness.followup", Map.of(), new HashMap<>(triaged.outputs())));
    assertThat(followed.outputs()).containsEntry("proposals", 2);
    var pending = proposals.list("pending");
    assertThat(pending).hasSize(2);
    JsonNode first = pending.get(pending.size() - 1);
    assertThat(first.path("kind").asText()).isEqualTo("note_create");
    assertThat(first.path("agent").asText()).isEqualTo("personal-harness");
    assertThat(first.path("payload").path("content").asText())
        .contains("Brief: Heat pumps in old buildings", "Sources:", "https://source.test/");
    verify(notes, times(2)).save(any());                     // the brief and the tag; no follow-up note yet
  }

  @Test
  void anUnavailableNoesisLeavesTheCaptureUntriagedAndProposesNothing() {
    when(noesis.answer(anyString(), anyString())).thenThrow(new ResponseStatusException(
        org.springframework.http.HttpStatus.SERVICE_UNAVAILABLE, "Noesis unavailable"));
    Note capture = capture();
    var triaged = nodes.triage(context("action.harness.triage", Map.of("domain", "general"), Map.of("note", capture)));
    assertThat(triaged.outputs()).containsEntry("status", "unavailable");
    assertThat(NoteTagFilter.matches(capture, Map.of("tag", "inbox", "skipTag", "triaged"))).isTrue();
    assertThat(nodes.followUp(context("action.harness.followup", Map.of(), new HashMap<>(triaged.outputs()))).outputs())
        .containsEntry("proposals", 0);
    assertThat(proposals.list(null)).isEmpty();
    verify(notes, never()).save(any());
  }

  @Test
  void theTriggerFilterIgnoresHashAndCase() {
    Note note = new Note("x", "", "");
    note.getTags().add(new Tag("#Inbox"));
    assertThat(NoteTagFilter.matches(note, Map.of("tag", "inbox"))).isTrue();
    assertThat(NoteTagFilter.matches(note, Map.of("tag", "work"))).isFalse();
    assertThat(NoteTagFilter.matches(note, null)).isTrue();
  }

  @Test
  void theHarnessNodesRegisterAsKnownForPackValidation() {
    var registry = new BlueprintNodeRegistry();
    nodes.register(registry);
    assertThat(registry.isKnown("trigger.note.saved", 1)).isTrue();
    assertThat(registry.capability("action.harness.triage", 1)).contains("network:noesis");
    assertThat(registry.handler("action.harness.followup", 1)).isPresent();
  }

  @Test
  @SuppressWarnings("unchecked")
  void praxisModeSubmitsOneTriageTaskPerCaptureVersionAsTheOwner() {
    var client = mock(com.modulo.integrations.praxis.PraxisClient.class);
    when(client.submit(any(), anyString(), anyString())).thenReturn(json.createObjectNode().put("process_id", "p-9"));
    var provider = mock(org.springframework.beans.factory.ObjectProvider.class);
    when(provider.getIfAvailable()).thenReturn(client);
    var submissions = mock(com.modulo.integrations.praxis.PraxisSubmissions.class);
    var streams = mock(com.modulo.integrations.praxis.PraxisStreamStore.class);
    nodes.usePraxis(provider, submissions, streams);
    Note capture = capture();
    capture.setVersion(3L);
    var result = nodes.triage(context("action.harness.triage", Map.of("mode", "praxis", "executor", "local"),
        Map.of("note", capture)));
    assertThat(result.outputs()).containsEntry("status", "submitted").containsEntry("processId", "p-9");
    var spec = org.mockito.ArgumentCaptor.forClass(ObjectNode.class);
    verify(client).submit(spec.capture(), eq("harness-1-3"), eq("user-1"));
    assertThat(spec.getValue().path("executor").asText()).isEqualTo("local");
    assertThat(spec.getValue().path("contract").toString()).isEqualTo("{\"required_outputs\":[\"triage.md\"]}");
    assertThat(spec.getValue().path("objective").asText()).contains("triage.md");
    assertThat(spec.getValue().path("inputs").path("capture").path("title").asText()).isEqualTo("Heat pumps in old buildings");
    verify(submissions).record(eq(1L), eq("p-9"), eq("harness-1-3"), anyString(), eq("local"), eq(false));
    verify(streams).subscribe(1L, "p-9", "user-1");
    assertThat(NoteTagFilter.matches(capture, Map.of("tag", "inbox", "skipTag", "triaged"))).isFalse();
    verifyNoInteractions(noesis);
  }

  @Test
  void praxisModeWithoutPraxisConfiguredLeavesTheCaptureUntriaged() {
    Note capture = capture();
    var result = nodes.triage(context("action.harness.triage", Map.of("mode", "praxis", "executor", "local"),
        Map.of("note", capture)));
    assertThat(result.outputs()).containsEntry("status", "unavailable");
    assertThat(NoteTagFilter.matches(capture, Map.of("tag", "inbox", "skipTag", "triaged"))).isTrue();
  }
}
