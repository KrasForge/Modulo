package com.modulo.harness;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.agents.AgentProposalService;
import com.modulo.note.Note;
import com.modulo.note.NoteService;
import com.modulo.research.NoesisGateway;
import com.modulo.research.ResearchEvidence;
import com.modulo.tag.TagService;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;
import org.springframework.stereotype.Component;

/**
 * What the Personal Harness does with a capture: asks Noesis about it and writes the answer as a note in which every
 * finding cites its sources, and proposes follow-ups, which nothing creates before the owner applies them. Without
 * an answer the capture is not tagged {@code triaged}, so that the next attempt asks again.
 */
@Component
public class CaptureTriage {
  static final String AGENT = "personal-harness";
  static final String TRIAGED = "triaged";
  static final int MAX_FOLLOW_UPS = 3;
  private final NoesisGateway noesis;
  private final NoteService notes;
  private final TagService tags;
  private final AgentProposalService proposals;
  private final ObjectMapper json;

  public CaptureTriage(NoesisGateway noesis, NoteService notes, TagService tags, AgentProposalService proposals, ObjectMapper json) {
    this.noesis = noesis;
    this.notes = notes;
    this.tags = tags;
    this.proposals = proposals;
    this.json = json;
  }

  public Map<String, Object> triage(Map<String, Object> config, Map<String, Object> inputs) {
    Note note = (Note) inputs.get("note");
    Map<String, Object> outputs = new HashMap<>();
    outputs.put("note", note);
    if (note == null) {
      outputs.put("status", "no_note");
      return outputs;
    }
    String domain = String.valueOf(config.getOrDefault("domain", "")).trim();
    String title = note.getTitle() == null || note.getTitle().isBlank() ? "Capture" : note.getTitle().trim();
    String body = note.getContent() == null ? "" : note.getContent().trim();
    String question = truncate(body.isEmpty() ? title : title + ": " + body, 800);
    ObjectNode snapshot;
    try {
      snapshot = ResearchEvidence.snapshot(noesis.answer(domain, question), json.createObjectNode());
    } catch (RuntimeException unavailable) {
      outputs.put("status", "unavailable");
      outputs.put("findings", 0);
      return outputs;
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
    return outputs;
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

  public Map<String, Object> followUp(Map<String, Object> inputs) {
    Map<String, Object> outputs = new HashMap<>();
    Object rawSnapshot = inputs.get("snapshot");
    Note note = (Note) inputs.get("note");
    Note brief = (Note) inputs.get("brief");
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
        body.put("agent", AGENT);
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
    return outputs;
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

  static String truncate(String value, int max) {
    return value.length() <= max ? value : value.substring(0, max - 1) + "…";
  }
}
