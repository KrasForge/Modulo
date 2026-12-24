package com.modulo.integrations.techne;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalService;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisErrors;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.note.Note;
import com.modulo.note.NoteRepository;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

/**
 * Summaries of notes. Techne writes them; Modulo sends the note there when its owner says so for this note, and calls
 * no model. The run is the record: its key names the note and the digest of the text, so the same text is not sent twice.
 */
@RestController
@RequestMapping("/api/note-summaries/{noteId}")
public class NoteSummaryController {
  static final String PLAYBOOK = "note-summary";
  private static final int MOST = 200_000;
  private static final Set<String> OVER = Set.of("completed", "failed", "cancelled");

  private final Missions missions;
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisIdentity identity;
  private final NoteRepository notes;
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final int perDay;

  public NoteSummaryController(Missions missions, ObjectProvider<PraxisClient> clients, PraxisIdentity identity, NoteRepository notes,
      JdbcTemplate jdbc, ObjectMapper json, @Value("${modulo.summaries.per-day:50}") int perDay) {
    this.missions = missions;
    this.clients = clients;
    this.identity = identity;
    this.notes = notes;
    this.jdbc = jdbc;
    this.json = json;
    this.perDay = perDay;
  }

  public record Ask(boolean consent) {}

  private record Run(String key, String process) {}

  /** The newest summary: {@code state} is none, running, ready or failed; {@code current} is false after an edit. */
  @GetMapping
  public Map<String, Object> read(@PathVariable long noteId) {
    var user = identity.current();
    String text = text(note(noteId, user));
    var answer = new LinkedHashMap<String, Object>();
    answer.put("configured", missions.configured());
    Run last = last(user.ownerId(), prefix(noteId));
    if (last == null || !missions.configured()) {
      answer.put("state", "none");
      return answer;
    }
    answer.put("process_id", last.process());
    answer.put("current", last.key().startsWith(prefix(noteId) + digest(text)));
    JsonNode view = clients.getObject().inspect(last.process(), user.onBehalfOf());
    String state = view.path("state").asText();
    if (!OVER.contains(state)) {
      answer.put("state", "running");
      return answer;
    }
    JsonNode result = result(view);
    if (!state.equals("completed") || !result.path("summary").isTextual()) {
      answer.put("state", "failed");
      return answer;
    }
    answer.put("state", "ready");
    answer.put("summary", result.path("summary").asText());
    answer.put("key_points", result.path("key_points"));
    return answer;
  }

  @PostMapping
  public Map<String, Object> ask(@PathVariable long noteId, @RequestBody Ask body) {
    var user = identity.current();
    Note note = note(noteId, user);
    if (!body.consent()) throw new PraxisException(400, "consent_required", null, null);
    if (!missions.configured()) throw new PraxisException(503, "techne_not_configured", null, null);
    if (jdbc.queryForList("SELECT provider_mode FROM application.knowledge_preferences WHERE owner_id=?", String.class, user.ownerId()).contains("OFF")) {
      throw new PraxisException(409, "ai_disabled", null, null);
    }
    String text = text(note);
    if (text.isBlank()) throw new PraxisException(400, "note_is_empty", null, null);
    if (text.length() > MOST) throw new PraxisException(413, "note_too_long", null, null);
    String key = prefix(noteId) + digest(text);
    Run last = last(user.ownerId(), key);
    if (last != null) {
      JsonNode view = clients.getObject().inspect(last.process(), user.onBehalfOf());
      String state = view.path("state").asText();
      if (!OVER.contains(state) || state.equals("completed") && result(view).path("summary").isTextual()) return read(noteId);
      key += "-" + jdbc.queryForObject("SELECT count(*) FROM praxis_submissions WHERE owner_id=? AND idempotency_key LIKE ?", Integer.class, user.ownerId(), key + "%");
    }
    int today = jdbc.queryForObject("SELECT count(*) FROM praxis_submissions WHERE owner_id=? AND idempotency_key LIKE ? AND created_at > now() - interval '1 day'",
        Integer.class, user.ownerId(), PLAYBOOK + ":%");
    if (today >= perDay) throw new PraxisException(429, "summary_limit", null, null);
    missions.start(user, key, PLAYBOOK, json.createObjectNode().put("note", text), "");
    return read(noteId);
  }

  private Note note(long id, PraxisIdentity.Principal user) {
    return notes.findById(id).filter(note -> Objects.equals(note.getUserId(), user.ownerId())).orElseThrow(() -> new PraxisException(404, "note_not_found", null, null));
  }

  private static String text(Note note) {
    String body = note.getMarkdownContent() != null ? note.getMarkdownContent() : Objects.toString(note.getContent(), "");
    return body.isBlank() ? "" : (Objects.toString(note.getTitle(), "") + "\n\n" + body).strip();
  }

  private static String prefix(long noteId) {
    return PLAYBOOK + ":" + noteId + ":";
  }

  private static String digest(String text) {
    return ApprovalService.hash(text).substring(0, 32);
  }

  private Run last(long owner, String prefix) {
    return jdbc.query("SELECT idempotency_key, process_id FROM praxis_submissions WHERE owner_id=? AND idempotency_key LIKE ? ORDER BY created_at DESC, process_id LIMIT 1",
        (row, index) -> new Run(row.getString(1), row.getString(2)), owner, prefix + "%").stream().findFirst().orElse(null);
  }

  private JsonNode result(JsonNode view) {
    try {
      return json.readTree(view.path("result").path("outcome").path("stdout").asText("{}"));
    } catch (JsonProcessingException broken) {
      return json.createObjectNode();
    }
  }

  @RestControllerAdvice(assignableTypes = NoteSummaryController.class)
  static class Errors extends PraxisErrors {}
}
