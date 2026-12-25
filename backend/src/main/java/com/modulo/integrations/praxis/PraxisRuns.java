package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/** Starts a process whose description was put together on the server, and follows it for its user. */
@Component
public class PraxisRuns {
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
    JsonNode receipt = client.submit(spec, idempotencyKey, user.onBehalfOf());
    String process = receipt.path("process_id").asText("");
    if (!PraxisClient.PROCESS_ID.matcher(process).matches()) throw new PraxisException(502, "praxis_invalid_response", null, null);
    submissions.record(user.ownerId(), process, idempotencyKey, spec.path("objective").asText(), spec.path("executor").asText(),
        spec.path("metadata").path("praxis_host").path("publish").asBoolean());
    streams.subscribe(user.ownerId(), process, user.onBehalfOf());
    return receipt;
  }

  public JsonNode inspect(String processId, PraxisIdentity.Principal user) {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    return client.inspect(processId, user.onBehalfOf());
  }

  public JsonNode control(String processId, String attemptId, String operation, PraxisIdentity.Principal user) {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new PraxisException(503, "praxis_not_configured", null, null);
    return client.control(processId, attemptId, operation, null, "self", user.onBehalfOf());
  }
}
