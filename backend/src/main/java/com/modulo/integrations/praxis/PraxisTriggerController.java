package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** What starts work in Praxis for the signed-in user: triggers, the workflows they start, and the events on their way. */
@RestController
@RequestMapping("/api/praxis")
public class PraxisTriggerController {
  private static final int MOST_SOURCE = 256 * 1024;
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisIdentity identity;
  private final PraxisTriggerRuns runs;
  private final PraxisEventDeliveries events;
  private final PraxisSubmissions submissions;
  private final PraxisStandingPermissions permissions;

  public PraxisTriggerController(ObjectProvider<PraxisClient> clients, PraxisIdentity identity, PraxisTriggerRuns runs,
      PraxisEventDeliveries events, PraxisSubmissions submissions, PraxisStandingPermissions permissions) {
    this.permissions = permissions;
    this.clients = clients;
    this.identity = identity;
    this.runs = runs;
    this.events = events;
    this.submissions = submissions;
  }

  private PraxisClient client() {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    return client;
  }

  @GetMapping("/triggers")
  public JsonNode triggers() {
    var user = identity.current();
    ObjectNode found = (ObjectNode) client().triggers(user.onBehalfOf());
    if (!found.path("triggers").isEmpty()) runs.watch(user.ownerId());
    for (JsonNode trigger : found.path("triggers")) ((ObjectNode) trigger).put("permitted", permissions.holds(user.ownerId(), trigger));
    found.putPOJO("open", runs.open(user.ownerId()));
    return found;
  }

  @GetMapping("/triggers/{id}")
  public JsonNode trigger(@PathVariable String id) {
    var user = identity.current();
    JsonNode found = client().trigger(id, user.onBehalfOf());
    Map<String, String> states = runs.states(user.ownerId(), id);
    for (JsonNode run : found.path("runs")) ((ObjectNode) run).put("state", states.get(run.path("graph_id").asText()));
    return found;
  }

  /** Praxis checks it against the workflow, the host and what the trigger may do. */
  @PostMapping("/triggers")
  public JsonNode create(@RequestBody JsonNode trigger) {
    var user = identity.current();
    if (!trigger.isObject()) throw new IllegalArgumentException("invalid_trigger");
    JsonNode created = client().createTrigger(trigger, user.onBehalfOf());
    runs.watch(user.ownerId());
    return created;
  }

  @PostMapping("/triggers/{id}/enabled")
  public JsonNode enable(@PathVariable String id, @RequestBody JsonNode body) {
    if (!body.path("enabled").isBoolean()) throw new IllegalArgumentException("invalid_trigger");
    return client().switchTrigger(id, body.path("enabled").asBoolean(), identity.current().onBehalfOf());
  }

  /** Whether the runs of a trigger may act in Modulo without asking each time. Praxis says whose trigger it is. */
  @PostMapping("/triggers/{id}/permission")
  public Map<String, Object> permit(@PathVariable String id, @RequestBody JsonNode body) {
    if (!body.path("allowed").isBoolean()) throw new IllegalArgumentException("invalid_trigger");
    var user = identity.current();
    for (JsonNode trigger : client().triggers(user.onBehalfOf()).path("triggers")) {
      if (!trigger.path("id").asText().equals(id)) continue;
      permissions.set(user.ownerId(), trigger, body.path("digest").asText(), body.path("allowed").asBoolean());
      runs.watch(user.ownerId());
      return Map.of("id", id, "permitted", body.path("allowed").asBoolean());
    }
    throw new PraxisException(404, "trigger_not_found", null, null);
  }

  @DeleteMapping("/triggers/{id}")
  public JsonNode remove(@PathVariable String id) {
    var user = identity.current();
    JsonNode removed = client().removeTrigger(id, user.onBehalfOf());
    permissions.forget(user.ownerId(), id);
    return removed;
  }

  @GetMapping("/workflows")
  public JsonNode workflows() {
    return client().workflows(identity.current().onBehalfOf());
  }

  @PostMapping("/workflows")
  public JsonNode install(@RequestBody JsonNode body) {
    String source = body.path("source").asText("");
    if (source.isBlank() || source.length() > MOST_SOURCE) throw new IllegalArgumentException("invalid_workflow");
    return client().installWorkflow(source, identity.current().onBehalfOf());
  }

  /** Answers while Praxis is out of reach, which is when it matters. */
  @GetMapping("/events")
  public Map<String, Object> events() {
    return Map.of("events", events.open(identity.current().ownerId()));
  }

  @PostMapping("/events/{id}/resend")
  public Map<String, Object> resend(@PathVariable long id) {
    if (!events.resend(identity.current().ownerId(), id)) throw new PraxisException(404, "event_not_found", null, null);
    return Map.of("id", id);
  }

  /** What Praxis will do on its own, and when missions end at the latest. */
  @GetMapping("/upcoming")
  public Map<String, Object> upcoming() {
    var user = identity.current();
    if (clients.getIfAvailable() == null) return Map.of("configured", false, "scheduled", List.of(), "missions", List.of());
    List<Map<String, Object>> scheduled = new ArrayList<>();
    for (JsonNode trigger : client().triggers(user.onBehalfOf()).path("triggers")) {
      if (!trigger.path("enabled").asBoolean() || !trigger.path("next_due").isTextual()) continue;
      scheduled.add(Map.of("id", trigger.path("id").asText(), "name", trigger.path("name").asText(), "at", trigger.path("next_due").asText(),
          "workflow", trigger.path("workflow").path("name").asText()));
    }
    scheduled.sort(java.util.Comparator.comparing(one -> java.time.OffsetDateTime.parse(one.get("at").toString())));
    return Map.of("configured", true, "scheduled", scheduled, "missions", submissions.expected(user.ownerId()));
  }
}
