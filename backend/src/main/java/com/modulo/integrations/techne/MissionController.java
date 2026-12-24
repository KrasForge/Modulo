package com.modulo.integrations.techne;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisErrors;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisRuns;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

/** Missions: playbooks of Techne, started through Praxis for the signed-in user. */
@RestController
@RequestMapping("/api/missions")
public class MissionController {
  private static final int MOST_INPUTS = 256 * 1024;
  private static final int MOST_OBJECTIVE = 200;
  /** What the browser is told. Capabilities, digests and the shape of the result stay here. */
  private static final List<String> SHOWN = List.of("name", "version", "description", "command", "inputs", "depths");

  private final MissionCatalogue catalogue;
  private final PraxisRuns runs;
  private final PraxisIdentity identity;
  private final ObjectMapper json;

  public MissionController(MissionCatalogue catalogue, PraxisRuns runs, PraxisIdentity identity, ObjectMapper json) {
    this.catalogue = catalogue;
    this.runs = runs;
    this.identity = identity;
    this.json = json;
  }

  @GetMapping
  public Map<String, Object> list() {
    identity.current();
    var answer = new LinkedHashMap<String, Object>();
    boolean ready = catalogue.configured() && runs.configured();
    answer.put("configured", ready);
    var missions = new ArrayList<JsonNode>();
    if (ready) for (JsonNode playbook : catalogue.playbooks()) missions.add(((ObjectNode) playbook).deepCopy().retain(SHOWN));
    answer.put("missions", missions);
    return answer;
  }

  /** The {@code Idempotency-Key} names one form, so that sending it again starts nothing twice. */
  @PostMapping
  public JsonNode start(@RequestHeader(value = "Idempotency-Key", required = false) String key, @RequestBody JsonNode body) {
    var user = identity.current();
    if (key == null || !PraxisClient.IDEMPOTENCY_KEY.matcher(key).matches()) throw new IllegalArgumentException("idempotency_key_required");
    JsonNode playbook = catalogue.find(body.path("mission").asText("")).orElseThrow(() -> new PraxisException(404, "unknown_mission", null, null));
    JsonNode inputs = body.path("inputs");
    if (!inputs.isObject() || inputs.toString().length() > MOST_INPUTS) throw new IllegalArgumentException("invalid_inputs");
    for (var names = inputs.fieldNames(); names.hasNext(); ) {
      String name = names.next();
      if (!declares(playbook, name)) throw new IllegalArgumentException("unknown_input");
    }
    for (JsonNode input : playbook.path("inputs")) {
      if (input.path("required").asBoolean() && inputs.path(input.path("name").asText()).asText("").isBlank()) throw new IllegalArgumentException("missing_input");
    }
    String depth = body.path("depth").asText("");
    if (playbook.path("depths").isEmpty() ? !depth.isEmpty() : !playbook.path("depths").has(depth)) throw new IllegalArgumentException("unknown_depth");

    String objective = objective(playbook, inputs);
    JsonNode submit = playbook.path("submit");
    ObjectNode spec = json.createObjectNode().put("objective", objective).put("executor", submit.path("executor").asText());
    spec.set("inputs", inputs);
    spec.set("capabilities", playbook.path("capabilities"));
    ObjectNode metadata = submit.path("metadata").deepCopy();
    if (!depth.isEmpty()) metadata.withObject("/harness").put("depth", depth);
    metadata.putObject("modulo").put("source", "modulo").put("mission", playbook.path("name").asText());
    spec.set("metadata", metadata);
    JsonNode seconds = playbook.path("depths").path(depth).path("wall_seconds");
    return runs.start(spec, key, user, seconds.canConvertToInt() && seconds.isNumber() ? seconds.asInt() : null);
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

  @RestControllerAdvice(assignableTypes = MissionController.class)
  static class Errors extends PraxisErrors {}
}
