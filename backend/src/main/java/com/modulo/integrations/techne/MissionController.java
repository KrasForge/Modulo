package com.modulo.integrations.techne;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.integrations.praxis.PraxisClient;
import com.modulo.integrations.praxis.PraxisErrors;
import com.modulo.integrations.praxis.PraxisIdentity;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import org.springframework.web.bind.annotation.*;

/** Missions: playbooks of Techne, started through Praxis for the signed-in user. */
@RestController
@RequestMapping("/api/missions")
public class MissionController {
  /** What the browser is told. Capabilities, digests and the shape of the result stay here. */
  private static final List<String> SHOWN = List.of("name", "version", "description", "command", "inputs", "depths", "missing", "repositories");

  private final MissionCatalogue catalogue;
  private final Missions missions;
  private final PraxisIdentity identity;

  public MissionController(MissionCatalogue catalogue, Missions missions, PraxisIdentity identity) {
    this.catalogue = catalogue;
    this.missions = missions;
    this.identity = identity;
  }

  @GetMapping
  public Map<String, Object> list() {
    identity.current();
    var answer = new LinkedHashMap<String, Object>();
    boolean ready = missions.configured();
    answer.put("configured", ready);
    var found = new ArrayList<JsonNode>();
    if (ready) for (JsonNode playbook : catalogue.playbooks()) found.add(((ObjectNode) playbook).deepCopy().retain(SHOWN));
    answer.put("missions", found);
    return answer;
  }

  /** The {@code Idempotency-Key} names one form, so that sending it again starts nothing twice. */
  @PostMapping
  public JsonNode start(@RequestHeader(value = "Idempotency-Key", required = false) String key, @RequestBody JsonNode body) {
    var user = identity.current();
    if (key == null || !PraxisClient.IDEMPOTENCY_KEY.matcher(key).matches()) throw new IllegalArgumentException("idempotency_key_required");
    return missions.start(user, key, body.path("mission").asText(""), body.path("inputs"), body.path("depth").asText(""),
        body.path("repository"), body.path("enclave"));
  }

  /** Requests a turn-boundary pause ({@code harness_paused}) for a running mission bound to a parked Context capsule. */
  @PostMapping("/{runId}/pause")
  public JsonNode pause(@PathVariable String runId) {
    return missions.pause(identity.current(), runId);
  }

  /** Requests resumption of a paused mission bound to a resumed Context capsule. */
  @PostMapping("/{runId}/resume")
  public JsonNode resume(@PathVariable String runId) {
    return missions.resume(identity.current(), runId);
  }

  @RestControllerAdvice(assignableTypes = MissionController.class)
  static class Errors extends PraxisErrors {}
}
