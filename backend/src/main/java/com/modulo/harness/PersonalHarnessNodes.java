package com.modulo.harness;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.agents.AgentProposalService;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisStreamStore;
import com.modulo.integrations.praxis.PraxisSubmissions;
import com.modulo.blueprint.BlueprintNodeExecutionContext;
import com.modulo.blueprint.BlueprintNodeRegistration;
import com.modulo.blueprint.BlueprintNodeRegistry;
import com.modulo.blueprint.BlueprintNodeResult;
import com.modulo.note.Note;
import com.modulo.note.NoteService;
import com.modulo.research.NoesisGateway;
import com.modulo.research.ResearchEvidence;
import com.modulo.tag.TagService;
import jakarta.annotation.PostConstruct;
import java.util.HashMap;
import java.util.LinkedHashMap;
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
  static final String TRIAGED = "triaged";
  static final String TRIAGE_OUTPUT = "triage.md";
  static final int MAX_FOLLOW_UPS = 3;
  private final ObjectProvider<BlueprintNodeRegistry> registries;
  private final NoesisGateway noesis;
  private final NoteService notes;
  private final TagService tags;
  private final AgentProposalService proposals;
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

  public PersonalHarnessNodes(ObjectProvider<BlueprintNodeRegistry> registries, NoesisGateway noesis, NoteService notes,
      TagService tags, AgentProposalService proposals, ObjectMapper json) {
    this.registries = registries;
    this.noesis = noesis;
    this.notes = notes;
    this.tags = tags;
    this.proposals = proposals;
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
    Map<String, Object> outputs = new HashMap<>();
    outputs.put("note", note);
    if (note == null) {
      outputs.put("status", "no_note");
      return new BlueprintNodeResult(outputs, "then");
    }
    if ("praxis".equals(String.valueOf(context.config().getOrDefault("mode", "noesis")))) {
      return triageWithPraxis(context, note, outputs);
    }
    String domain = String.valueOf(context.config().getOrDefault("domain", "")).trim();
    String title = note.getTitle() == null || note.getTitle().isBlank() ? "Capture" : note.getTitle().trim();
    String body = note.getContent() == null ? "" : note.getContent().trim();
    String question = truncate(body.isEmpty() ? title : title + ": " + body, 800);
    ObjectNode snapshot;
    try {
      snapshot = ResearchEvidence.snapshot(noesis.answer(domain, question), json.createObjectNode());
    } catch (RuntimeException unavailable) {
      outputs.put("status", "unavailable");
      outputs.put("findings", 0);
      return new BlueprintNodeResult(outputs, "then");
    }
    String status = snapshot.path("status").asText("refused");
    String markdown = brief(title, snapshot);
    Note brief = new Note("Brief: " + title, markdown, markdown);
    brief.getTags().add(tags.createOrGetTag("brief"));
    brief = notes.save(brief);
    if ("answered".equals(status)) {
      note.getTags().add(tags.createOrGetTag(TRIAGED));
      outputs.put("note", notes.save(note));
    }
    outputs.put("brief", brief);
    outputs.put("status", status);
    outputs.put("findings", snapshot.path("findings").size());
    outputs.put("snapshot", snapshot);
    return new BlueprintNodeResult(outputs, "then");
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
    String objective = truncate("Triage this capture, write the result to " + TRIAGE_OUTPUT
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
      submissions.record(context.ownerId(), processId, key, truncate(objective, 2000), executor, false);
      // Followed by the durable bridge like any task the owner submits (MODULO-01).
      if (streams != null) streams.subscribe(context.ownerId(), processId, onBehalfOf);
      note.getTags().add(tags.createOrGetTag(TRIAGED));
      outputs.put("note", notes.save(note));
      outputs.put("processId", processId);
      outputs.put("status", "submitted");
    } catch (RuntimeException unavailable) {
      outputs.put("status", "unavailable");
    }
    outputs.put("findings", 0);
    return new BlueprintNodeResult(outputs, "then");
  }

  /** Markdown in which each finding carries numbered citations, followed by the sources. */
  static String brief(String title, JsonNode snapshot) {
    StringBuilder out = new StringBuilder("# Brief: ").append(title).append("\n\n");
    Map<String, Integer> numbers = new LinkedHashMap<>();
    Map<String, JsonNode> sources = new LinkedHashMap<>();
    for (JsonNode source : snapshot.path("sources")) sources.put(source.path("id").asText(), source);
    if (snapshot.path("findings").isEmpty()) {
      out.append("Noesis had no cited answer (").append(snapshot.path("status").asText("refused")).append(").\n");
    }
    for (JsonNode finding : snapshot.path("findings")) {
      out.append("- ").append(finding.path("text").asText().replace('\n', ' '));
      for (JsonNode ref : finding.path("support")) {
        int n = numbers.computeIfAbsent(ref.asText(), id -> numbers.size() + 1);
        out.append(" [").append(n).append(']');
      }
      if ("contradicted".equals(finding.path("verdict").asText())) out.append(" (contradicted)");
      out.append('\n');
    }
    if (!numbers.isEmpty()) {
      out.append("\n## Sources\n\n");
      numbers.forEach((id, n) -> {
        JsonNode source = sources.get(id);
        String label = source == null ? id : source.path("title").asText(id);
        String url = source == null ? "" : source.path("url").asText("");
        out.append('[').append(n).append("] ").append(label).append(url.isEmpty() ? "" : " " + url).append('\n');
      });
    }
    return out.toString();
  }

  BlueprintNodeResult followUp(BlueprintNodeExecutionContext context) {
    Map<String, Object> outputs = new HashMap<>();
    Object rawSnapshot = context.inputs().get("snapshot");
    Note note = (Note) context.inputs().get("note");
    Note brief = (Note) context.inputs().get("brief");
    JsonNode snapshot = rawSnapshot instanceof JsonNode node ? node : json.valueToTree(rawSnapshot);
    int staged = 0;
    if (snapshot != null && "answered".equals(snapshot.path("status").asText())) {
      String capture = note == null || note.getTitle() == null ? "a capture" : note.getTitle();
      for (JsonNode finding : snapshot.path("findings")) {
        if (staged >= MAX_FOLLOW_UPS) break;
        String text = finding.path("text").asText().replace('\n', ' ').trim();
        if (text.isEmpty()) continue;
        ObjectNode body = json.createObjectNode();
        body.put("kind", "note_create");
        body.put("summary", truncate("Follow up on \"" + capture + "\": " + text, 500));
        body.put("agent", OWNER);
        ObjectNode payload = body.putObject("payload");
        payload.put("title", truncate("Follow up: " + text, 200));
        payload.put("content", "- [ ] " + text + "\n\n" + citations(finding, snapshot) + "From the triage of \""
            + capture + "\"" + (brief == null ? "" : " (see \"" + brief.getTitle() + "\")") + ".\n");
        payload.putArray("tags").add("follow-up");
        proposals.propose(body);
        staged++;
      }
    }
    outputs.put("proposals", staged);
    return new BlueprintNodeResult(outputs, "then");
  }

  /** The finding's own sources, so a follow-up card shows what supports it. */
  static String citations(JsonNode finding, JsonNode snapshot) {
    StringBuilder out = new StringBuilder();
    int n = 0;
    for (JsonNode ref : finding.path("support")) {
      for (JsonNode source : snapshot.path("sources")) {
        if (!ref.asText().equals(source.path("id").asText())) continue;
        String url = source.path("url").asText("");
        out.append('[').append(++n).append("] ").append(source.path("title").asText(source.path("id").asText()))
            .append(url.isEmpty() ? "" : " " + url).append('\n');
      }
    }
    return out.length() == 0 ? "" : "Sources:\n" + out + "\n";
  }

  private static String truncate(String value, int max) {
    return value.length() <= max ? value : value.substring(0, max - 1) + "…";
  }
}
