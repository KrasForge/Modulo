package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Signed Praxis effect decisions and their evidence; see V36__Praxis_effect_decisions.sql. */
@Repository
public class PraxisEffectDecisions {
  private final JdbcTemplate jdbc;
  private final ObjectMapper json;

  public PraxisEffectDecisions(JdbcTemplate jdbc, ObjectMapper json) {
    this.jdbc = jdbc;
    this.json = json;
  }

  public record Stored(UUID id, String outcome, String status, JsonNode envelope) {}

  public Optional<Stored> find(long ownerId, String effectId, long version) {
    return jdbc.query("SELECT id, outcome, status, envelope::text AS envelope FROM praxis_effect_decisions "
        + "WHERE owner_id=? AND effect_id=? AND effect_version=?", (row, index) -> new Stored(
            UUID.fromString(row.getString("id")), row.getString("outcome"), row.getString("status"),
            read(row.getString("envelope"))), ownerId, effectId, version).stream().findFirst();
  }

  /** False when another request stored a decision for this effect version first. */
  public boolean insert(UUID id, long ownerId, String processId, JsonNode effect, String outcome, Map<String, Object> envelope) {
    return jdbc.update("INSERT INTO praxis_effect_decisions(id, owner_id, process_id, effect_process_id, effect_id, "
        + "effect_version, attempt_id, outcome, envelope) VALUES (?,?,?,?,?,?,?,?,CAST(? AS jsonb)) "
        + "ON CONFLICT (owner_id, effect_id, effect_version) DO NOTHING",
        id, ownerId, processId, effect.path("process_id").asText(), effect.path("effect_id").asText(),
        effect.path("version").asLong(), effect.path("attempt_id").asText(), outcome, write(envelope)) == 1;
  }

  public void accepted(UUID id, JsonNode response) {
    jdbc.update("UPDATE praxis_effect_decisions SET status='accepted', praxis_response=CAST(? AS jsonb), "
        + "refusal_code=NULL, updated_at=CURRENT_TIMESTAMP WHERE id=?", response.toString(), id);
  }

  public void refused(UUID id, String code) {
    jdbc.update("UPDATE praxis_effect_decisions SET status='refused', refusal_code=?, updated_at=CURRENT_TIMESTAMP "
        + "WHERE id=?", code == null ? null : code.substring(0, Math.min(100, code.length())), id);
  }

  /** The evidence attached to one of the owner's tasks, newest first. */
  public List<Map<String, Object>> evidence(long ownerId, String processId) {
    return jdbc.query("SELECT id, effect_process_id, effect_id, effect_version, attempt_id, outcome, status, "
        + "envelope::text AS envelope, praxis_response::text AS response, refusal_code, created_at "
        + "FROM praxis_effect_decisions WHERE owner_id=? AND process_id=? ORDER BY created_at DESC, id LIMIT 200",
        (row, index) -> {
          Map<String, Object> item = new LinkedHashMap<>();
          item.put("decisionId", row.getString("id"));
          item.put("effectProcessId", row.getString("effect_process_id"));
          item.put("effectId", row.getString("effect_id"));
          item.put("version", row.getLong("effect_version"));
          item.put("attemptId", row.getString("attempt_id"));
          item.put("outcome", row.getString("outcome"));
          item.put("status", row.getString("status"));
          item.put("envelope", read(row.getString("envelope")));
          String response = row.getString("response");
          item.put("praxis", response == null ? null : read(response));
          item.put("refusalCode", row.getString("refusal_code"));
          Timestamp created = row.getTimestamp("created_at");
          item.put("createdAt", created == null ? null : created.toInstant().toString());
          return item;
        }, ownerId, processId);
  }

  private JsonNode read(String raw) {
    try {
      return json.readTree(raw);
    } catch (java.io.IOException invalid) {
      throw new IllegalStateException("stored decision is not JSON", invalid);
    }
  }

  private String write(Object value) {
    try {
      return json.writeValueAsString(value);
    } catch (com.fasterxml.jackson.core.JsonProcessingException invalid) {
      throw new IllegalStateException(invalid);
    }
  }
}
