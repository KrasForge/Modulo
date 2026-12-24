package com.modulo.blueprint.interpreter;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.agents.AgentProposalService;
import com.modulo.blockchain.BlockchainService;
import com.modulo.blueprint.BlueprintCapabilityService;
import com.modulo.blueprint.BlueprintEntry;
import com.modulo.blueprint.BlueprintNodeRegistry;
import com.modulo.approval.ApprovalService;
import com.modulo.blueprint.execution.WorkflowCheckpointService;
import com.modulo.runs.WorkflowRunService;
import com.modulo.blueprint.sandbox.WasmScriptSandbox;
import com.modulo.events.DomainEvents;
import com.modulo.harness.CaptureTriage;
import com.modulo.harness.PersonalHarnessNodes;
import com.modulo.steps.ModuloSteps;
import com.modulo.blueprint.BlueprintNodeRegistration;
import com.modulo.blueprint.BlueprintNodeResult;
import com.modulo.integrations.noesis.NoesisBriefService;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisCommands;
import com.modulo.integrations.vies.ViesService;
import com.modulo.note.Note;
import com.modulo.note.NoteService;
import com.modulo.research.NoesisGateway;
import com.modulo.tag.Tag;
import com.modulo.tag.TagService;
import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.util.*;
import java.util.concurrent.CompletableFuture;
import java.util.function.Supplier;
import java.util.stream.Collectors;
import java.util.stream.Stream;
import org.junit.jupiter.api.DynamicTest;
import org.junit.jupiter.api.TestFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.PlatformTransactionManager;

/**
 * #63: a Blueprint and the draft made from it do the same. The file with the cases also holds the messages that
 * the nodes of each draft really sent; tests/blueprint_parity writes it and fails when it is out of date.
 */
class BlueprintParityTest {
  private final ObjectMapper json = new ObjectMapper();

  @TestFactory Stream<DynamicTest> theDraftHasTheEffectsOfTheBlueprint() throws Exception {
    List<JsonNode> cases = new ArrayList<>();
    json.readTree(getClass().getResourceAsStream("/blueprint-parity.json")).forEach(cases::add);
    assertTrue(cases.size() > 10);
    return cases.stream().map(given -> DynamicTest.dynamicTest(given.path("name").asText(), () -> {
      List<String> before = new World(given).original(), after = new World(given).migrated();
      assertEquals(before, after);
      // Only an approval alone, or the refusal of one, may leave no trace.
      if (!given.path("name").asText().equals("review")) assertFalse(before.isEmpty());
    }));
  }

  /** The services around the steps, new for each run, and what was done to them. */
  private final class World {
    final JsonNode given;
    final List<String> effects = new ArrayList<>();
    final Map<Long, Note> notes = new HashMap<>();
    final BlueprintInterpreterService interpreter = new BlueprintInterpreterService();
    final WorkflowRunService runs = mock(WorkflowRunService.class);
    final WorkflowCheckpointService checkpoints = mock(WorkflowCheckpointService.class);
    final NoteService noteService = mock(NoteService.class);
    WorkflowCheckpointService.Snapshot saved;
    boolean paused;
    final CaptureTriage captures;
    final ModuloSteps steps;

    World(JsonNode given) throws Exception {
      this.given = given;
      note(7, "heat pumps in old buildings", "Do they work <b>without</b> new \"radiators\"?\nÄ → 1", "inbox");
      note(8, "Radiators", "```finding\nid: F-1\nstatus: open\n```", "engagement/acme");
      note(9, "Invoice", "```invoice\nnumber: R-1\nclient: ACME\ndue: 2020-01-31\nstatus: sent\n```");
      when(noteService.findById(anyLong())).thenAnswer(call -> Optional.ofNullable(notes.get(call.<Long>getArgument(0))));
      when(noteService.findAll(anyInt(), anyInt())).thenAnswer(call -> List.copyOf(notes.values()));
      when(noteService.findByTag(anyString())).thenAnswer(call -> notes.values().stream()
          .filter(n -> n.getTags().stream().anyMatch(t -> t.getName().equals(call.getArgument(0)))).toList());
      when(noteService.save(any())).thenAnswer(call -> {
        Note note = call.getArgument(0);
        if (note.getId() == null) note.setId(100L + notes.size());
        notes.put(note.getId(), note);
        effects.add(("note " + note.getId() + " " + note.getTitle() + " | " + note.getContent() + " | "
            + note.getTags().stream().map(Tag::getName).sorted().collect(Collectors.joining(",")))
            .replaceAll("\\d{4}-\\d\\d-\\d\\dT\\d\\d:\\d\\d[0-9:.]*", "<time>"));
        return note;
      });
      TagService tags = mock(TagService.class);
      when(tags.createOrGetTag(anyString())).thenAnswer(call -> new Tag(call.<String>getArgument(0)));
      BlockchainService chain = mock(BlockchainService.class);
      when(chain.registerNote(any(), any(), any())).thenAnswer(call -> {
        effects.add("anchor " + call.getArgument(1));
        return CompletableFuture.completedFuture(Map.of("transactionHash", "0xabc"));
      });
      ViesService vies = mock(ViesService.class);
      when(vies.check("DE1")).thenReturn(ViesService.ViesResult.valueOf(given.path("services").path("vies").asText("UNAVAILABLE")));
      NoesisBriefService brief = mock(NoesisBriefService.class);
      when(brief.fetchBrief(any(), any())).thenAnswer(call -> new NoesisBriefService.Brief("ok", "Brief", "# since " + call.getArgument(1), 3));
      NoesisGateway noesis = mock(NoesisGateway.class);
      when(noesis.answer(eq("general"), anyString())).thenAnswer(call -> answer());
      AgentProposalService proposals = mock(AgentProposalService.class);
      when(proposals.propose(any())).thenAnswer(call -> {
        effects.add("proposal " + call.getArgument(0));
        return null;
      });
      ApprovalService approvals = mock(ApprovalService.class);
      UUID request = UUID.randomUUID();
      when(approvals.request(any(), any(), any(), any(), any())).thenReturn(request);
      String decision = given.path("decision").asText();
      when(approvals.result(any(), any())).thenAnswer(call -> Map.of("outcome", decision.toUpperCase(Locale.ROOT), "approved", decision.equals("approved"), "decision", "d"));
      doAnswer(call -> paused = true).when(approvals).waitFor(any(), any(), any(), anyInt(), anyLong());
      doAnswer(call -> paused = true).when(runs).pause(any(), any(), anyInt(), anyInt(), anyLong());
      when(runs.create(anyLong(), anyLong(), anyString(), anyString(), anyString(), anyString(), anyString()))
          .thenReturn(new WorkflowRunService.Lease(UUID.randomUUID(), 1L, true));
      when(runs.asOwner(any(), any())).thenAnswer(call -> call.<Supplier<?>>getArgument(1).get());
      when(runs.resumeWaiting(any())).thenReturn(true);
      doAnswer(call -> saved = new WorkflowCheckpointService.Snapshot(call.getArgument(2), call.getArgument(3), call.getArgument(4),
          new HashMap<>(call.<Map<String, Object>>getArgument(5)), 0)).when(checkpoints).save(any(), anyInt(), any(), any(), any(), any());
      when(checkpoints.load(any(), anyLong(), anyInt())).thenAnswer(call -> saved);
      BlueprintCapabilityService capabilities = mock(BlueprintCapabilityService.class);
      when(capabilities.isGranted(any(), any())).thenReturn(true);
      var registry = new BlueprintNodeRegistry();
      captures = new CaptureTriage(noesis, noteService, tags, proposals, json);
      new PersonalHarnessNodes(null, captures, noteService, tags, json).register(registry);
      // What the model used to answer. Modulo calls none any more; the migrated workflow asks Techne.
      registry.register("parity", BlueprintNodeRegistration.action("action.ai.summarize", 1, "ai:invoke",
          context -> new BlueprintNodeResult(Map.of("summary", "They can, if the house is insulated."), "then")));
      steps = new ModuloSteps(noteService, tags, chain, vies, brief);
      Map.ofEntries(Map.entry("checkpoints", checkpoints), Map.entry("approvals", approvals), Map.entry("workflowRuns", runs),
          Map.entry("capabilityService", capabilities), Map.entry("noteService", noteService), Map.entry("tagService", tags),
          Map.entry("blockchainService", chain), Map.entry("scriptSandbox", new WasmScriptSandbox()),
          Map.entry("viesService", vies), Map.entry("noesisBriefService", brief), Map.entry("objectMapper", json), Map.entry("nodeRegistry", registry))
          .forEach((field, value) -> ReflectionTestUtils.setField(interpreter, field, value));
    }

    void note(long id, String title, String content, String... tags) {
      Note note = new Note(title, content, content);
      note.setId(id);
      for (String tag : tags) note.getTags().add(new Tag(tag));
      notes.put(id, note);
    }

    /** The engine that goes away, with its pauses. */
    List<String> original() throws Exception {
      var graph = json.treeToValue(given.path("ir"), BlueprintIRGraph.class);
      var entry = new BlueprintEntry();
      entry.setId(1L);
      entry.setOwnerId(1L);
      entry.setIr(json.convertValue(given.path("ir"), Map.class));
      Map<String, Object> outputs = new HashMap<>();
      JsonNode inputs = given.path("inputs");
      if (inputs.has("note_id")) outputs.put("note", notes.get(inputs.path("note_id").asLong()));
      if (inputs.has("source_id")) outputs.put("source", notes.get(inputs.path("source_id").asLong()));
      if (inputs.has("target_id")) outputs.put("target", notes.get(inputs.path("target_id").asLong()));
      if (inputs.has("fired_at")) outputs.put("firedAt", inputs.path("fired_at").asText());
      if (inputs.has("payload")) outputs.put("payload", inputs.path("payload").asText());
      String trigger = graph.getNodes().stream().filter(n -> n.getType().startsWith("trigger.")).findFirst().orElseThrow().getId();
      var runner = (BlueprintGraphRunner) ReflectionTestUtils.getField(interpreter, "runner");
      UUID run = runner.execute(graph, entry, trigger, outputs, "key");
      while (paused) {
        paused = false;
        runner.resume(run, 1L, 1);
      }
      verify(runs, never()).transition(any(), any(), eq("FAILED"), any());
      verify(runs, never()).transition(any(), any(), eq("DEAD_LETTER"), any());
      return effects;
    }

    /** What the nodes of the draft sent, run by the code that receives it from Praxis. */
    @SuppressWarnings("unchecked")
    List<String> migrated() {
      JdbcTemplate jdbc = mock(JdbcTemplate.class);
      when(jdbc.update(anyString(), any(Object[].class))).thenReturn(1);
      when(jdbc.queryForList(anyString(), eq(Long.class), any(Object[].class))).thenReturn(List.of(1L));
      User user = new User();
      user.setUsername("one");
      UserRepository users = mock(UserRepository.class);
      when(users.findById(1L)).thenReturn(Optional.of(user));
      DomainEvents events = mock(DomainEvents.class);
      doAnswer(call -> {
        call.<Runnable>getArgument(0).run();
        return null;
      }).when(events).quietly(any());
      ObjectProvider<PraxisClient> clients = mock(ObjectProvider.class);
      var commands = new PraxisCommands(jdbc, mock(PlatformTransactionManager.class), clients, steps, captures, noteService, users, events, json);
      int number = 0;
      for (JsonNode message : given.path("messages")) commands.run("key-" + number++, "modulo/commands", "process", message.asText());
      return effects;
    }
  }

  private JsonNode answer() {
    var root = json.createObjectNode().put("as_of_ms", 1);
    var data = root.putObject("data").put("answer_contract", "noesis-answer-v1").put("answer_status", "answered");
    var statement = data.putArray("statements").addObject().put("id", "f-1").put("text", "Finding").put("verdict", "supported").put("citation_state", "single-source");
    statement.putArray("supporting_evidence").addObject().put("cited", true).put("url", "https://source.test/1").put("document_id", "doc-1")
        .put("title", "Source").put("visibility", "public");
    statement.putArray("contradicting_evidence");
    return root;
  }
}
