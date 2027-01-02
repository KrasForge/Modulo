package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/** Starts a process whose description was put together on the server, and follows it for its user. */
@Component
public class PraxisRuns {
  private static final String NODE = "mission";
  private static final String RESULT = "result.json";
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisSubmissions submissions;
  private final PraxisStreamStore streams;

  public PraxisRuns(ObjectProvider<PraxisClient> clients, PraxisSubmissions submissions, PraxisStreamStore streams) {
    this.clients = clients;
    this.submissions = submissions;
    this.streams = streams;
  }

  public boolean configured() {
    return clients.getIfAvailable() != null;
  }

  /** The run ends within this time; {@code seconds} may be null. */
  public JsonNode start(ObjectNode spec, String idempotencyKey, PraxisIdentity.Principal user, Integer seconds) {
    JsonNode receipt = start(spec, idempotencyKey, user);
    if (seconds != null && seconds > 0) submissions.limit(user.ownerId(), receipt.path("process_id").asText(), seconds);
    return receipt;
  }

  public JsonNode start(ObjectNode spec, String idempotencyKey, PraxisIdentity.Principal user) {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    JsonNode receipt = spec.path("capabilities").isEmpty() ? client.submit(spec, idempotencyKey, user.onBehalfOf())
        : granted(client, spec, idempotencyKey, user);
    String process = receipt.path("process_id").asText("");
    if (!PraxisClient.PROCESS_ID.matcher(process).matches()) throw new PraxisException(502, "praxis_invalid_response", null, null);
    submissions.record(user.ownerId(), process, idempotencyKey, spec.path("objective").asText(), spec.path("executor").asText(),
        spec.path("metadata").path("praxis_host").path("publish").asBoolean());
    streams.subscribe(user.ownerId(), process, user.onBehalfOf());
    return receipt;
  }

  /**
   * Praxis refuses a process that brings its own capabilities. It grants the tools and the network of a graph's node, within what the host
   * allows, so such a run is a graph with one node. A node has to leave a file: the harness writes the result to this one.
   */
  private static JsonNode granted(PraxisClient client, ObjectNode spec, String idempotencyKey, PraxisIdentity.Principal user) {
    ObjectNode inner = spec.deepCopy();
    inner.remove("capabilities");
    inner.withObject("/contract").withArray("required_outputs").add(RESULT);
    ObjectNode graph = spec.objectNode().put("schema", "praxis.process-graph").put("schema_version", 2);
    ObjectNode node = graph.putArray("nodes").addObject().put("node_id", NODE);
    node.set("spec", inner);
    ObjectNode authority = node.putObject("authority");
    authority.putArray("fs_stage_write").add(".");
    ArrayNode tools = authority.putArray("mcp_scopes");
    for (JsonNode one : spec.path("capabilities")) {
      String scope = one.path("scope").asText("");
      if ("network".equals(one.path("resource").asText()) && "*".equals(scope)) {
        authority.putArray("net_egress_fqdns").add(scope);
        continue;
      }
      if ("secret".equals(one.path("resource").asText()) && scope.matches("[a-z0-9][a-z0-9_-]*/[a-z0-9_-]+")) {
        authority.withArray("secret_handles").add(scope);
        continue;
      }
      if (!"executor".equals(one.path("resource").asText()) || !scope.matches("mcp:[A-Za-z0-9_-]+/[A-Za-z0-9_-]+")) {
        throw new PraxisException(409, "mission_unavailable", null, null); // a graph has no other tools to give
      }
      tools.add(scope.substring("mcp:".length()));
    }
    JsonNode started = client.submitGraph(graph, idempotencyKey, user.onBehalfOf());
    return started.isObject() ? ((ObjectNode) started).put("process_id", started.path("nodes").path(NODE).asText("")) : started;
  }

  public JsonNode inspect(String processId, PraxisIdentity.Principal user) {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    return client.inspect(processId, user.onBehalfOf());
  }

  public JsonNode control(String processId, String attemptId, String operation, PraxisIdentity.Principal user) {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    JsonNode answer = client.control(processId, attemptId, operation, null, "self", user.onBehalfOf());
    if ("retry".equals(operation)) streams.reopen(user.ownerId(), processId);
    return answer;
  }
}
