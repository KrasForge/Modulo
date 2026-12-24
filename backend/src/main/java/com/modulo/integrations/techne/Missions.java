package com.modulo.integrations.techne;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisException;
import com.modulo.integrations.praxis.PraxisIdentity;
import com.modulo.integrations.praxis.PraxisRuns;
import org.springframework.stereotype.Component;

/** Starts a playbook of Techne through Praxis. What it may do comes from the catalogue, never from the caller. */
@Component
public class Missions {
  private static final int MOST_INPUTS = 256 * 1024;
  private static final int MOST_OBJECTIVE = 200;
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

  /** {@code depth} is empty for a playbook without depths. */
  public JsonNode start(PraxisIdentity.Principal user, String key, String mission, JsonNode inputs, String depth) {
    JsonNode playbook = catalogue.find(mission).orElseThrow(() -> new PraxisException(404, "unknown_mission", null, null));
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
}
