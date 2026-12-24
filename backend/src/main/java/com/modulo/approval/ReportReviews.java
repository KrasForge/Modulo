package com.modulo.approval;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.SerializationFeature;
import com.modulo.note.Note;
import com.modulo.observability.ExecutionTraceContext;
import com.modulo.runs.WorkflowRunService;
import java.util.Map;
import java.util.UUID;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/**
 * Asks another person to approve one version of a report. The policy (who, how long) is the approval step of the
 * audit pack's review definition; nothing in it is executed. A run is still recorded, because receipts and
 * evidence bundles refer to it. It ends when the decision is there.
 */
@Service
public class ReportReviews {
  static final String KEY = "review:";
  private static final String REQUEST = "action.approval.request";
  private static final int CHECKPOINT = 3;

  private final JdbcTemplate jdbc;
  private final WorkflowRunService runs;
  private final ApprovalService approvals;
  private final ObjectMapper json;

  public ReportReviews(JdbcTemplate jdbc, WorkflowRunService runs, ApprovalService approvals, ObjectMapper json) {
    this.jdbc = jdbc;
    this.runs = runs;
    this.approvals = approvals;
    this.json = json.copy().enable(SerializationFeature.ORDER_MAP_ENTRIES_BY_KEYS);
  }

  /** The review definition of a pack as it is stored: {@code definition} is what approvals are bound to. */
  public record Policy(long id, long owner, String version, Map<String, Object> definition) {}

  /** Asking again with the same {@code requestId} answers with the same run. */
  public UUID start(Policy policy, Note report, UUID requestId) {
    if (requestId == null || report == null || report.getUserId() == null || report.getUserId() != policy.owner()) throw ApprovalErrors.conflict("INVALID_REVIEW");
    JsonNode nodes = json.valueToTree(policy.definition()).path("nodes");
    JsonNode asked = null;
    String origin = "review";
    for (JsonNode node : nodes) {
      if (REQUEST.equals(node.path("type").asText())) asked = node;
      if ("trigger.manual".equals(node.path("type").asText())) origin = node.path("id").asText();
    }
    if (asked == null) throw ApprovalErrors.conflict("REVIEW_POLICY_MISSING");
    String name = asked.path("id").asText();
    @SuppressWarnings("unchecked")
    Map<String, Object> config = asked.path("config").isObject() ? json.convertValue(asked.path("config"), Map.class) : Map.of();
    var run = runs.create(policy.id(), policy.owner(), policy.version() == null ? "1" : policy.version(), digest(policy.definition()),
        origin, "trigger.manual", KEY + requestId);
    if (!run.created()) return run.id();
    runs.begin(run);
    String started = origin;
    try {
      runs.asOwner(run, () -> {
        var given = Map.<String, Object>of("note", report);
        step(run, 1, started, "trigger.manual", Map.of(), step -> {
          runs.finishStep(run, step, "SUCCEEDED", given, null);
          return null;
        });
        var inputs = Map.<String, Object>of("context", report);
        UUID request = step(run, 2, name, REQUEST, inputs, step -> {
          UUID id = approvals.request(run, step, name, config, inputs);
          runs.finishStep(run, step, "SUCCEEDED", approvals.traceOutputs(run, Map.of("request", id.toString())), null);
          return id;
        });
        jdbc.update("INSERT INTO workflow_checkpoints(run_id,sequence,snapshot) VALUES (?,?,'{}'::jsonb)", run.id(), CHECKPOINT);
        return step(run, CHECKPOINT, "wait", "logic.approval.wait", Map.of(), step -> {
          approvals.waitFor(run, step, request, CHECKPOINT, 0);
          return null;
        });
      });
    } catch (RuntimeException failure) {
      runs.transition(run, "RUNNING", "FAILED", failure instanceof ApprovalFailure refused ? refused.getReason() : "NODE_FAILURE");
    }
    return run.id();
  }

  private interface Work<T> {
    T in(UUID step);
  }

  private <T> T step(WorkflowRunService.Lease run, int sequence, String id, String type, Map<String, Object> inputs, Work<T> work) {
    try (var trace = ExecutionTraceContext.open(run.id(), UUID.randomUUID(), true)) {
      return work.in(runs.startStep(run, sequence, id, type, inputs));
    }
  }

  private String digest(Object definition) {
    try {
      return ApprovalService.hash(json.writeValueAsString(definition));
    } catch (com.fasterxml.jackson.core.JsonProcessingException broken) {
      throw ApprovalErrors.conflict("REVIEW_POLICY_MISSING");
    }
  }

  /** Reviews whose decision is there are over, also those that a Blueprint began before Blueprints were frozen. */
  int finish() {
    var due = jdbc.queryForList("SELECT r.id, r.owner_id FROM workflow_runs r WHERE r.state='WAITING' AND r.resume_at<=clock_timestamp()"
        + " AND r.cancel_requested_at IS NULL AND (r.trigger_key LIKE '" + KEY + "%' OR EXISTS (SELECT 1 FROM approval_report_artifacts a"
        + " WHERE a.request_id=r.resume_approval_id)) ORDER BY r.resume_at LIMIT 100");
    int finished = 0;
    for (var row : due) {
      var run = new WorkflowRunService.Lease((UUID) row.get("id"), ((Number) row.get("owner_id")).longValue(), false);
      if (!runs.resumeWaiting(run)) continue;
      jdbc.update("UPDATE workflow_runs SET resume_approval_id=NULL WHERE id=?", run.id());
      runs.transition(run, "RUNNING", "SUCCEEDED", null);
      finished++;
    }
    return finished;
  }
}
