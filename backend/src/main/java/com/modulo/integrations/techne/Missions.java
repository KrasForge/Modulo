package com.modulo.integrations.techne;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisController;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisRuns;
import java.util.regex.Pattern;
import org.springframework.stereotype.Component;

/** Starts a playbook of Techne through Praxis. What it may do comes from the catalogue, never from the caller. */
@Component
public class Missions {
  private static final int MOST_INPUTS = 256 * 1024;
  private static final int MOST_OBJECTIVE = 200;
  private static final Pattern REPOSITORY = Pattern.compile("[A-Za-z0-9][A-Za-z0-9_.-]{0,99}/[A-Za-z0-9][A-Za-z0-9_.-]{0,99}");
  private static final Pattern REF = Pattern.compile("[A-Za-z0-9][A-Za-z0-9._/-]{0,199}");
  private final MissionCatalogue catalogue;
  private final PraxisRuns runs;
  private final ObjectMapper json;

  public Missions(MissionCatalogue catalogue, PraxisRuns runs, ObjectMapper json) {
    this.catalogue = catalogue;
    this.runs = runs;
    this.json = json;
  }

  public boolean configured() {
    return catalogue.configured() && runs.configured();
  }

  public JsonNode start(PraxisIdentity.Principal user, String key, String mission, JsonNode inputs, String depth) {
    return start(user, key, mission, inputs, depth, json.missingNode(), json.missingNode());
  }

  /**
   * {@code depth} is empty for a playbook without depths. {@code repository} ({@code name}, {@code ref}) is the code to work
   * on, if any: Techne fetches it. {@code enclave} says where the work may run; the harness decides if it is not given.
   */
  public JsonNode start(PraxisIdentity.Principal user, String key, String mission, JsonNode inputs, String depth, JsonNode repository, JsonNode enclave) {
    JsonNode playbook = catalogue.find(mission).orElseThrow(() -> new PraxisException(404, "unknown_mission", null, null));
    if (!playbook.path("missing").isEmpty()) throw new PraxisException(409, "mission_unavailable", null, null);
    if (!inputs.isObject() || inputs.toString().length() > MOST_INPUTS) throw new IllegalArgumentException("invalid_inputs");
    for (var names = inputs.fieldNames(); names.hasNext(); ) {
      String name = names.next();
      if (!declares(playbook, name)) throw new IllegalArgumentException("unknown_input");
    }
    for (JsonNode input : playbook.path("inputs")) {
      if (input.path("required").asBoolean() && inputs.path(input.path("name").asText()).asText("").isBlank()) throw new IllegalArgumentException("missing_input");
    }
    if (playbook.path("depths").isEmpty() ? !depth.isEmpty() : !playbook.path("depths").has(depth)) throw new IllegalArgumentException("unknown_depth");

    String objective = objective(playbook, inputs);
    JsonNode submit = playbook.path("submit");
    ObjectNode spec = json.createObjectNode().put("objective", objective).put("executor", submit.path("executor").asText());
    spec.set("inputs", inputs);
    spec.set("capabilities", playbook.path("capabilities"));
    ObjectNode metadata = submit.path("metadata").deepCopy();
    if (!depth.isEmpty()) metadata.withObject("/harness").put("depth", depth);
    if (!enclave.isMissingNode() && !enclave.isNull()) {
      if (!PraxisController.ENCLAVES.contains(enclave.asText())) throw new IllegalArgumentException("unknown_enclave");
      metadata.withObject("/harness").put("enclave", enclave.asText());
    }
    if (!repository.isMissingNode() && !repository.isNull()) metadata.withObject("/harness").set("repository", repository(playbook, repository));
    metadata.putObject("modulo").put("source", "modulo").put("mission", playbook.path("name").asText());
    spec.set("metadata", metadata);
    JsonNode seconds = playbook.path("depths").path(depth).path("wall_seconds");
    return runs.start(spec, key, user, seconds.canConvertToInt() && seconds.isNumber() ? seconds.asInt() : null);
  }

  /**
   * Requests a turn-boundary pause ({@code harness_paused}) for an active mission run when its
   * Context capsule is parked. Already-suspended runs return idempotently; finished runs degrade gracefully.
   */
  public JsonNode pause(PraxisIdentity.Principal user, String runId) {
    requireRunId(runId);
    JsonNode current = runs.inspect(runId, user);
    String state = current.path("state").asText("");
    String attemptId = current.path("attempt_id").asText("");
    ObjectNode reply = json.createObjectNode().put("process_id", runId).put("attempt_id", attemptId);
    if ("suspended".equals(state)) {
      return reply.put("state", "suspended").put("status", "harness_paused").put("paused", true);
    }
    if ("running".equals(state) || "pending".equals(state)) {
      if (attemptId.isBlank()) throw new PraxisException(502, "praxis_invalid_response", null, null);
      JsonNode control = runs.control(runId, attemptId, "suspend", user);
      reply.put("state", "suspended").put("status", "harness_paused").put("paused", true);
      if (control != null) reply.set("control", control);
      return reply;
    }
    return reply.put("state", state).put("status", state.isEmpty() ? "inactive" : state).put("paused", false);
  }

  /**
   * Requests resumption of a paused mission run when its Context capsule is resumed.
   * Already-running or finished runs degrade gracefully without error.
   */
  public JsonNode resume(PraxisIdentity.Principal user, String runId) {
    requireRunId(runId);
    JsonNode current = runs.inspect(runId, user);
    String state = current.path("state").asText("");
    String attemptId = current.path("attempt_id").asText("");
    ObjectNode reply = json.createObjectNode().put("process_id", runId).put("attempt_id", attemptId);
    if ("suspended".equals(state)) {
      if (attemptId.isBlank()) throw new PraxisException(502, "praxis_invalid_response", null, null);
      JsonNode control = runs.control(runId, attemptId, "resume", user);
      reply.put("state", "running").put("status", "resumed").put("resumed", true);
      if (control != null) reply.set("control", control);
      return reply;
    }
    String status = ("running".equals(state) || "pending".equals(state)) ? "already_running" : (state.isEmpty() ? "inactive" : state);
    return reply.put("state", state).put("status", status).put("resumed", false);
  }

  private static void requireRunId(String runId) {
    if (runId == null || !PraxisClient.PROCESS_ID.matcher(runId).matches()) throw new IllegalArgumentException("invalid_run_id");
  }

  /** Techne checks the name again; here a wrong one is refused before anything starts. */
  private ObjectNode repository(JsonNode playbook, JsonNode asked) {
    String name = asked.path("name").asText(""), ref = asked.path("ref").asText("");
    if (!REPOSITORY.matcher(name).matches() || name.contains("..") || !ref.isEmpty() && (!REF.matcher(ref).matches() || ref.contains(".."))) {
      throw new IllegalArgumentException("invalid_repository");
    }
    boolean allowed = false;
    for (JsonNode pattern : playbook.path("repositories")) {
      allowed |= Pattern.matches(Pattern.quote(pattern.asText()).replace("*", "\\E.*\\Q"), name);
    }
    if (!allowed) throw new IllegalArgumentException("repository_not_allowed");
    ObjectNode chosen = json.createObjectNode().put("name", name);
    return ref.isEmpty() ? chosen : chosen.put("ref", ref);
  }

  private static boolean declares(JsonNode playbook, String name) {
    for (JsonNode input : playbook.path("inputs")) if (input.path("name").asText().equals(name)) return true;
    return false;
  }

  /** One line for lists: the command and the first thing that was asked. */
  private static String objective(JsonNode playbook, JsonNode inputs) {
    String asked = "";
    for (JsonNode input : playbook.path("inputs")) {
      asked = inputs.path(input.path("name").asText()).asText("").strip().replaceAll("\\s+", " ");
      if (!asked.isEmpty()) break;
    }
    String line = (playbook.path("command").asText(playbook.path("name").asText()) + " " + asked).strip();
    return line.length() <= MOST_OBJECTIVE ? line : line.substring(0, MOST_OBJECTIVE - 1) + "…";
  }
}
