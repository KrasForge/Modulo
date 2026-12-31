package com.modulo.integrations.praxis;

import java.sql.Timestamp;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Which Praxis processes each Modulo user submitted; see V28__Praxis_submissions.sql. */
@Repository
public class PraxisSubmissions {
  static final int LIST_LIMIT = 200;
  /** A process of a run that a trigger started has the key {@code graph:<graph>:<node>}. */
  static final String GRAPH = "graph:";
  /** A run that was started for a task of the user has the key {@code task:<list>:<identifier>:<random>}. */
  static final String TASK = "task:";
  private final JdbcTemplate jdbc;

  public PraxisSubmissions(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  /** Idempotent: a duplicate submission (same key, same process) records nothing new. */
  public void record(long ownerId, String processId, String idempotencyKey, String objective, String executor,
      boolean publishRequested) {
    jdbc.update("INSERT INTO praxis_submissions(owner_id, process_id, idempotency_key, objective, executor, publish_requested) "
        + "VALUES (?,?,?,?,?,?) ON CONFLICT (owner_id, process_id) DO NOTHING",
        ownerId, processId, idempotencyKey, objective, executor, publishRequested);
  }

  /** The most time that the depth of a mission gives it. */
  public void limit(long ownerId, String processId, int seconds) {
    jdbc.update("UPDATE praxis_submissions SET at_most_seconds=? WHERE owner_id=? AND process_id=?", seconds, ownerId, processId);
  }

  /** Missions that still run, with the moment at which their time is up. */
  public List<Map<String, Object>> expected(long ownerId) {
    return jdbc.query("SELECT s.process_id, s.objective, s.created_at, s.created_at + s.at_most_seconds * interval '1 second' AS ends "
        + "FROM praxis_submissions s JOIN praxis_stream_cursors c ON c.owner_id=s.owner_id AND c.process_id=s.process_id "
        + "WHERE s.owner_id=? AND s.at_most_seconds IS NOT NULL AND c.state='active' ORDER BY ends LIMIT " + LIST_LIMIT,
        (row, index) -> Map.of("processId", row.getString("process_id"), "objective", row.getString("objective"),
            "startedAt", row.getTimestamp("created_at").toInstant().toString(), "endsBy", row.getTimestamp("ends").toInstant().toString()), ownerId);
  }

  /** Whether this owner submitted the process through Modulo: the boundary of every Praxis action here. */
  public boolean owns(long ownerId, String processId) {
    Integer found = jdbc.queryForObject("SELECT count(*) FROM praxis_submissions WHERE owner_id=? AND process_id=?",
        Integer.class, ownerId, processId);
    return found != null && found > 0;
  }

  /** The run of a workflow that the process belongs to. */
  public Optional<String> graph(long ownerId, String processId) {
    return jdbc.queryForList("SELECT split_part(idempotency_key, ':', 2) FROM praxis_submissions WHERE owner_id=? AND process_id=? AND idempotency_key LIKE '"
        + GRAPH + "%'", String.class, ownerId, processId).stream().findFirst();
  }

  public Optional<String> objective(long ownerId, String processId) {
    return jdbc.queryForList("SELECT objective FROM praxis_submissions WHERE owner_id=? AND process_id=?",
        String.class, ownerId, processId).stream().findFirst();
  }

  public Optional<String> idempotencyKey(long ownerId, String processId) {
    return jdbc.queryForList("SELECT idempotency_key FROM praxis_submissions WHERE owner_id=? AND process_id=?",
        String.class, ownerId, processId).stream().findFirst();
  }

  public List<Map<String, Object>> list(long ownerId) {
    return jdbc.query("SELECT s.process_id, s.objective, s.executor, s.publish_requested, s.created_at, "
        + "CASE WHEN s.idempotency_key LIKE '" + TASK + "%' THEN split_part(s.idempotency_key, ':', 2) || ':' || split_part(s.idempotency_key, ':', 3) END AS task, "
        + "EXISTS (SELECT 1 FROM praxis_stream_cursors c WHERE c.owner_id=s.owner_id AND c.process_id=s.process_id AND c.state='active') AS active "
        + "FROM praxis_submissions s WHERE s.owner_id=? ORDER BY s.created_at DESC, s.process_id LIMIT " + LIST_LIMIT, (row, index) -> {
          Map<String, Object> item = new LinkedHashMap<>();
          item.put("processId", row.getString("process_id"));
          item.put("objective", row.getString("objective"));
          item.put("executor", row.getString("executor"));
          item.put("publishRequested", row.getBoolean("publish_requested"));
          Timestamp created = row.getTimestamp("created_at");
          item.put("createdAt", created == null ? null : created.toInstant().toString());
          item.put("task", row.getString("task"));
          item.put("active", row.getBoolean("active"));
          return item;
        }, ownerId);
  }
}
