package com.modulo.agents;

import com.fasterxml.jackson.core.JsonPointer;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.note.Note;
import com.modulo.note.NoteController;
import com.modulo.note.NoteService;
import com.modulo.state.PluginStateStore;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.regex.Pattern;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;
import org.springframework.web.server.ResponseStatusException;

/**
 * Agent writes as reviewable proposals (MODULO-03).
 *
 * <p>An agent connected through {@code tools/modulo_mcp} with the {@code stage_draft} scope cannot
 * change a note or record; it stores a proposal in the owner's {@code agent-proposals} namespace,
 * which reaches every client through the plugin-state outbox ({@code /user/queue/state}). Each
 * proposal records the version of its target when it was made. The owner applies it in the
 * Approvals inbox: the change is written only if the target is still at that version, otherwise
 * the proposal becomes a {@code conflict} and nothing is overwritten.
 */
@Service
public class AgentProposalService {
  static final String WORKSPACE = "personal";
  static final String NAMESPACE = "agent-proposals";
  static final String SCHEMA = "modulo.agent-proposal";
  static final Set<String> KINDS =
      Set.of("note_create", "note_update", "record_create", "record_put", "record_append", "task_status");
  static final Set<String> TASK_STATUSES = Set.of("Next", "Waiting", "Done");
  private static final Pattern SEGMENT = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._-]{0,127}");
  private final PluginStateStore state;
  private final NoteService notes;
  private final NoteController noteApi;
  private final ObjectMapper json;

  public AgentProposalService(PluginStateStore state, NoteService notes, NoteController noteApi, ObjectMapper json) {
    this.state = state;
    this.notes = notes;
    this.noteApi = noteApi;
    this.json = json;
  }

  /** Stores a pending proposal; its target must exist (except for creations) and is versioned now. */
  public JsonNode propose(JsonNode body) {
    String kind = text(body, "kind", 40);
    if (!KINDS.contains(kind)) throw bad("PROPOSAL_INVALID_KIND");
    JsonNode target = body.path("target").isObject() ? body.get("target") : json.createObjectNode();
    JsonNode payload = body.path("payload").isObject() ? body.get("payload") : json.createObjectNode();
    Long requested = body.path("baseVersion").canConvertToLong() && body.path("baseVersion").isIntegralNumber()
        ? body.get("baseVersion").asLong() : null;
    long base = switch (kind) {
      case "note_create" -> {
        text(payload, "title", 500);
        yield 0;
      }
      case "note_update" -> {
        Note note = notes.findById(target.path("noteId").asLong()).orElseThrow(AgentProposalService::notFound);
        yield requested != null ? requested : note.getVersion();
      }
      case "record_create" -> {
        record(target);
        text(target, "schemaId", 256);
        if (!payload.has("value")) throw bad("PROPOSAL_VALUE_REQUIRED");
        yield 0;
      }
      case "record_put", "record_append" -> {
        var current = state.get(WORKSPACE, record(target)[0], record(target)[1]);
        if ("record_put".equals(kind) && !payload.has("value")) throw bad("PROPOSAL_VALUE_REQUIRED");
        if ("record_append".equals(kind) && (!payload.has("entry") || !payload.path("arrayPath").isTextual())) {
          throw bad("PROPOSAL_ENTRY_REQUIRED");
        }
        yield requested != null ? requested : current.version();
      }
      case "task_status" -> {
        text(target, "taskId", 200);
        if (!TASK_STATUSES.contains(payload.path("status").asText())) throw bad("PROPOSAL_INVALID_STATUS");
        yield requested != null ? requested : state.get(WORKSPACE, "workspace-para", "data").version();
      }
      default -> throw bad("PROPOSAL_INVALID_KIND");
    };
    String id = "p-" + UUID.randomUUID().toString().replace("-", "");
    ObjectNode value = json.createObjectNode();
    value.put("id", id).put("kind", kind);
    value.set("target", target);
    value.put("baseVersion", base);
    value.set("payload", payload);
    value.put("summary", text(body, "summary", 500));
    value.put("agent", body.path("agent").isTextual() && !body.get("agent").asText().isBlank()
        ? text(body, "agent", 120) : "agent");
    value.put("status", "pending").put("createdAt", Instant.now().toString());
    state.put(WORKSPACE, NAMESPACE, id, 0, SCHEMA, 1, value.toString());
    return value;
  }

  public List<JsonNode> list(String status) {
    List<JsonNode> result = new ArrayList<>();
    String cursor = null;
    do {
      var page = state.list(WORKSPACE, NAMESPACE, cursor, 200);
      for (var record : page.records()) {
        if (record.deleted() || !SCHEMA.equals(record.schemaId())) continue;
        if (status == null || status.equals(record.value().path("status").asText())) result.add(record.value());
      }
      cursor = page.nextCursor();
    } while (cursor != null && result.size() < 1000);
    result.sort((a, b) -> b.path("createdAt").asText().compareTo(a.path("createdAt").asText()));
    return result;
  }

  /** Writes the proposal's change if its target is still at the proposal's base version. */
  public JsonNode apply(String id) {
    var record = state.get(WORKSPACE, NAMESPACE, segment(id));
    ObjectNode proposal = (ObjectNode) record.value().deepCopy();
    if (!"pending".equals(proposal.path("status").asText())) throw new ResponseStatusException(HttpStatus.CONFLICT, "PROPOSAL_DECIDED");
    // Claim it first: a second apply of the same proposal fails on the proposal's own version.
    proposal.put("status", "applying");
    var claimed = state.put(WORKSPACE, NAMESPACE, id, record.version(), SCHEMA, 1, proposal.toString());
    ObjectNode outcome = json.createObjectNode();
    String status;
    try {
      perform(proposal, outcome);
      status = "applied";
    } catch (Conflict conflict) {
      status = "conflict";
      outcome.put("reason", conflict.getMessage());
    }
    proposal.put("status", status).put("decidedAt", Instant.now().toString());
    proposal.set("outcome", outcome);
    state.put(WORKSPACE, NAMESPACE, id, claimed.version(), SCHEMA, 1, proposal.toString());
    return proposal;
  }

  public JsonNode reject(String id, String reason) {
    var record = state.get(WORKSPACE, NAMESPACE, segment(id));
    ObjectNode proposal = (ObjectNode) record.value().deepCopy();
    if (!"pending".equals(proposal.path("status").asText())) throw new ResponseStatusException(HttpStatus.CONFLICT, "PROPOSAL_DECIDED");
    proposal.put("status", "rejected").put("decidedAt", Instant.now().toString());
    proposal.putObject("outcome").put("reason", reason == null ? "" : reason.substring(0, Math.min(500, reason.length())));
    state.put(WORKSPACE, NAMESPACE, id, record.version(), SCHEMA, 1, proposal.toString());
    return proposal;
  }

  private void perform(ObjectNode proposal, ObjectNode outcome) {
    JsonNode target = proposal.get("target");
    JsonNode payload = proposal.get("payload");
    long base = proposal.path("baseVersion").asLong();
    try {
      switch (proposal.path("kind").asText()) {
        case "note_create" -> {
          var request = new NoteController.NoteCreateRequest();
          request.setTitle(payload.path("title").asText());
          request.setContent(payload.path("content").asText(""));
          request.setMarkdownContent(payload.path("content").asText(""));
          request.setTagNames(tags(payload));
          ResponseEntity<Note> created = noteApi.createNote(request);
          if (created.getBody() == null) throw new IllegalStateException("note not created");
          outcome.put("noteId", created.getBody().getId());
        }
        case "note_update" -> {
          long noteId = target.path("noteId").asLong();
          Note note = notes.findById(noteId).orElseThrow(() -> new Conflict("note_deleted"));
          if (note.getVersion() == null || note.getVersion() != base) throw new Conflict("note_changed_since_proposal");
          var request = new NoteController.NoteUpdateRequest();
          request.setTitle(payload.path("title").asText(note.getTitle()));
          request.setContent(payload.path("content").asText(note.getContent()));
          request.setMarkdownContent(payload.path("content").asText(note.getMarkdownContent()));
          request.setTagNames(payload.has("tags") ? tags(payload) : null);
          request.setVersion(base);
          ResponseEntity<?> updated = noteApi.updateNote(noteId, request);
          if (updated.getStatusCode().value() == 409) throw new Conflict("note_changed_since_proposal");
          if (!updated.getStatusCode().is2xxSuccessful()) throw new IllegalStateException("note update failed");
          outcome.put("noteId", noteId);
        }
        case "record_create" -> {
          String[] at = record(target);
          var written = state.put(WORKSPACE, at[0], at[1], 0, target.path("schemaId").asText(),
              target.path("schemaVersion").asInt(1), payload.get("value").toString());
          outcome.put("version", written.version());
        }
        case "record_put" -> {
          String[] at = record(target);
          var current = state.get(WORKSPACE, at[0], at[1]);
          if (current.version() != base) throw new Conflict("record_changed_since_proposal");
          var written = state.put(WORKSPACE, at[0], at[1], base, current.schemaId(), current.schemaVersion(),
              payload.get("value").toString());
          outcome.put("version", written.version());
        }
        case "record_append" -> {
          String[] at = record(target);
          var current = state.get(WORKSPACE, at[0], at[1]);
          if (current.version() != base) throw new Conflict("record_changed_since_proposal");
          JsonNode value = current.value().deepCopy();
          JsonNode array = value.at(JsonPointer.compile(payload.path("arrayPath").asText()));
          if (!array.isArray()) throw new Conflict("array_path_not_an_array");
          ((ArrayNode) array).add(payload.get("entry"));
          var written = state.put(WORKSPACE, at[0], at[1], base, current.schemaId(), current.schemaVersion(),
              value.toString());
          outcome.put("version", written.version());
        }
        case "task_status" -> {
          var current = state.get(WORKSPACE, "workspace-para", "data");
          if (current.version() != base) throw new Conflict("tasks_changed_since_proposal");
          JsonNode value = current.value().deepCopy();
          ObjectNode task = null;
          for (JsonNode candidate : value.path("tasks")) {
            if (target.path("taskId").asText().equals(candidate.path("id").asText())) {
              if (task != null) throw new Conflict("task_id_ambiguous");
              task = (ObjectNode) candidate;
            }
          }
          if (task == null) throw new Conflict("task_not_found");
          task.put("status", payload.path("status").asText());
          var written = state.put(WORKSPACE, "workspace-para", "data", base, current.schemaId(),
              current.schemaVersion(), value.toString());
          outcome.put("version", written.version());
        }
        default -> throw new Conflict("unknown_kind");
      }
    } catch (ResponseStatusException refused) {
      if (refused.getStatusCode().value() == 409) throw new Conflict("changed_since_proposal");
      if (refused.getStatusCode().value() == 404) throw new Conflict("target_not_found");
      throw refused;
    }
  }

  private static Set<String> tags(JsonNode payload) {
    Set<String> tags = new LinkedHashSet<>();
    for (JsonNode tag : payload.path("tags")) if (tag.isTextual() && !tag.asText().isBlank()) tags.add(tag.asText());
    return tags;
  }

  private static String[] record(JsonNode target) {
    String namespace = segment(target.path("namespace").asText());
    if (NAMESPACE.equals(namespace)) throw bad("PROPOSAL_TARGET_FORBIDDEN");  // proposals cannot edit proposals
    return new String[] {namespace, segment(target.path("key").asText())};
  }

  private static String segment(String value) {
    if (value == null || !SEGMENT.matcher(value).matches()) throw bad("PROPOSAL_INVALID_TARGET");
    return value;
  }

  private static String text(JsonNode node, String field, int max) {
    JsonNode value = node.path(field);
    if (!value.isTextual() || value.asText().isBlank() || value.asText().length() > max) {
      throw bad("PROPOSAL_INVALID_" + field.toUpperCase(java.util.Locale.ROOT));
    }
    return value.asText();
  }

  private static ResponseStatusException bad(String code) {
    return new ResponseStatusException(HttpStatus.BAD_REQUEST, code);
  }

  private static ResponseStatusException notFound() {
    return new ResponseStatusException(HttpStatus.NOT_FOUND, "PROPOSAL_TARGET_NOT_FOUND");
  }

  static final class Conflict extends RuntimeException {
    Conflict(String reason) {
      super(reason);
    }
  }
}
