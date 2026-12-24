package com.modulo.harness;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisStreamStore;
import com.modulo.integrations.praxis.PraxisSubmissions;
import com.modulo.blueprint.BlueprintNodeExecutionContext;
import com.modulo.blueprint.BlueprintNodeRegistration;
import com.modulo.blueprint.BlueprintNodeRegistry;
import com.modulo.blueprint.BlueprintNodeResult;
import com.modulo.note.Note;
import com.modulo.note.NoteService;
import com.modulo.tag.TagService;
import jakarta.annotation.PostConstruct;
import java.util.HashMap;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/**
 * Blueprint nodes of the Personal Harness pack (MODULO-04): Ambient Capture → Shadow Triage.
 *
 * <ul>
 *   <li>{@code trigger.note.saved} is registered as known metadata so packs can declare it; the
 *       interpreter still handles it, now with {@code tag}/{@code skipTag} filters.
 *   <li>{@code action.harness.triage} asks Noesis (the configured public KB) about a captured note,
 *       writes the answer as a brief note in which every finding cites its sources, and tags the
 *       capture {@code triaged}. Without an answer nothing is tagged, so the next save retries.
 *       With {@code mode: "praxis"} it instead submits a triage process to Praxis (config
 *       {@code executor}) as the owner; the task appears in Praxis Tasks and any effect it stages
 *       waits for a signed decision in the Approvals inbox.
 *   <li>{@code action.harness.followup} turns each finding into a follow-up proposed in the
 *       Approvals inbox (MODULO-03 agent proposals): nothing is created until the owner applies it.
 * </ul>
 * Handlers run inside the workflow lease, as the blueprint's owner.
 */
@Component
public class PersonalHarnessNodes {
  static final String OWNER = "personal-harness";
  static final String TRIAGE_OUTPUT = "triage.md";
  private final ObjectProvider<BlueprintNodeRegistry> registries;
  private final CaptureTriage captures;
  private final NoteService notes;
  private final TagService tags;
  private final ObjectMapper json;
  private ObjectProvider<PraxisClient> praxis;
  private PraxisSubmissions submissions;
  private PraxisStreamStore streams;

  @org.springframework.beans.factory.annotation.Autowired(required = false)
  void usePraxis(ObjectProvider<PraxisClient> praxis, PraxisSubmissions submissions, PraxisStreamStore streams) {
    this.praxis = praxis;
    this.submissions = submissions;
    this.streams = streams;
  }

  public PersonalHarnessNodes(ObjectProvider<BlueprintNodeRegistry> registries, CaptureTriage captures, NoteService notes,
      TagService tags, ObjectMapper json) {
    this.registries = registries;
    this.captures = captures;
    this.notes = notes;
    this.tags = tags;
    this.json = json;
  }

  @PostConstruct
  void register() {
    BlueprintNodeRegistry registry = registries.getIfAvailable();
    if (registry != null) register(registry);
  }

  public void register(BlueprintNodeRegistry registry) {
    registry.register(OWNER, BlueprintNodeRegistration.metadata("trigger.note.saved", 1, null));
    registry.register(OWNER, BlueprintNodeRegistration.action("action.harness.triage", 1, "network:noesis", this::triage));
    registry.register(OWNER, BlueprintNodeRegistration.action("action.harness.followup", 1, "notes:write", this::followUp));
  }

  BlueprintNodeResult triage(BlueprintNodeExecutionContext context) {
    Note note = (Note) context.inputs().get("note");
    if (note != null && "praxis".equals(String.valueOf(context.config().getOrDefault("mode", "noesis")))) {
      Map<String, Object> outputs = new HashMap<>();
      outputs.put("note", note);
      return triageWithPraxis(context, note, outputs);
    }
    return new BlueprintNodeResult(captures.triage(context.config(), context.inputs()), "then");
  }

  private BlueprintNodeResult triageWithPraxis(BlueprintNodeExecutionContext context, Note note, Map<String, Object> outputs) {
    PraxisClient client = praxis == null ? null : praxis.getIfAvailable();
    String executor = String.valueOf(context.config().getOrDefault("executor", "")).trim();
    if (client == null || submissions == null || !executor.matches("[a-z0-9][a-z0-9_-]{0,63}")) {
      outputs.put("status", "unavailable");
      outputs.put("findings", 0);
      return new BlueprintNodeResult(outputs, "then");
    }
    String title = note.getTitle() == null || note.getTitle().isBlank() ? "Capture" : note.getTitle().trim();
    String objective = CaptureTriage.truncate("Triage this capture, write the result to " + TRIAGE_OUTPUT
        + " and stage any follow-up as an effect for review: " + title
        + (note.getContent() == null || note.getContent().isBlank() ? "" : "\n\n" + note.getContent().trim()), 2000);
    ObjectNode spec = json.createObjectNode().put("objective", objective).put("executor", executor);
    spec.putObject("inputs").putObject("capture").put("noteId", note.getId()).put("title", title)
        .put("content", note.getContent() == null ? "" : note.getContent());
    // Praxis stages the follow-ups only of a task whose contract can fail.
    spec.putObject("contract").putArray("required_outputs").add(TRIAGE_OUTPUT);
    spec.putObject("metadata").putObject("modulo").put("source", OWNER);
    // One task per capture version: a retried run finds the same process instead of a second one.
    String key = "harness-" + note.getId() + "-" + (note.getVersion() == null ? 0 : note.getVersion());
    String onBehalfOf = "user-" + context.ownerId();
    try {
      JsonNode receipt = client.submit(spec, key, onBehalfOf);
      String processId = receipt.path("process_id").asText("");
      submissions.record(context.ownerId(), processId, key, CaptureTriage.truncate(objective, 2000), executor, false);
      // Followed by the durable bridge like any task the owner submits (MODULO-01).
      if (streams != null) streams.subscribe(context.ownerId(), processId, onBehalfOf);
      note.getTags().add(tags.createOrGetTag(CaptureTriage.TRIAGED));
      outputs.put("note", notes.save(note));
      outputs.put("processId", processId);
      outputs.put("status", "submitted");
    } catch (RuntimeException unavailable) {
      outputs.put("status", "unavailable");
    }
    outputs.put("findings", 0);
    return new BlueprintNodeResult(outputs, "then");
  }

  BlueprintNodeResult followUp(BlueprintNodeExecutionContext context) {
    return new BlueprintNodeResult(captures.followUp(context.inputs()), "then");
  }

}
