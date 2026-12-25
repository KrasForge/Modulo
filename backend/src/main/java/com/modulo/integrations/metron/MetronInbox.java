package com.modulo.integrations.metron;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxConnector;
import com.modulo.inbox.InboxService.Receipt;
import com.modulo.integrations.mcp.McpClient;
import com.modulo.integrations.praxis.PraxisEvidence;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/**
 * Backfills that Metron holds until somebody else than who asked approves them, and open circuits.
 * The issue names {@code execute_backfill}, but its token works once, for ten minutes and for the
 * caller who planned. {@code decide_backfill} is what Metron offers to a reviewer.
 */
@Component
public class MetronInbox implements InboxConnector {
  /** Metron shows only its newest backfills; about an older one it says nothing. */
  private static final int SHOWN = 20;
  private static final String CIRCUIT = "circuit:";
  private final ObjectMapper json;
  private final McpClient metron;

  @Autowired
  public MetronInbox(ObjectMapper json, @Value("${modulo.inbox.metron.url:http://localhost:8150}") String url,
      @Value("${modulo.inbox.metron.token-file:}") String token, @Value("${modulo.inbox.metron.ca-file:}") String ca,
      @Value("${modulo.inbox.metron.client-cert-file:}") String certificate, @Value("${modulo.inbox.metron.client-key-file:}") String key) {
    this(json, McpClient.of(json, "modulo.inbox.metron", new McpClient.Settings(url, token, ca, certificate, key)));
  }

  public MetronInbox(ObjectMapper json, McpClient metron) {
    this.json = json;
    this.metron = metron;
  }

  @Override public String source() {
    return "metron";
  }

  @Override public boolean polled() {
    return metron != null;
  }

  /** Metron has no feed of changes, so each poll compares everything. */
  @Override public Page poll(long cursor) {
    JsonNode state = state();
    var open = new LinkedHashMap<String, NewCard>();
    var known = new HashSet<String>();
    for (JsonNode run : state.path("backfills")) {
      known.add(run.path("backfill").asText());
      if (held(run)) open.put(run.path("backfill").asText(), backfill(run));
    }
    boolean all = state.path("backfills").size() < SHOWN;
    for (JsonNode asset : state.path("assets")) {
      if (stopped(asset)) circuits(asset.path("asset").asText()).forEach(card -> open.put(card.externalId(), card));
    }
    return new Page(List.copyOf(open.values()),
        id -> !open.containsKey(id) && (all || known.contains(id) || id.startsWith(CIRCUIT)), cursor, false);
  }

  @Override public Optional<NewCard> current(InboxCard card) {
    if (card.externalId().startsWith(CIRCUIT)) {
      return circuits(card.externalId().substring(CIRCUIT.length())).stream()
          .filter(found -> found.externalId().equals(card.externalId())).findFirst();
    }
    return run(card.externalId()).filter(MetronInbox::held).map(this::backfill);
  }

  /** A circuit can only be closed; a backfill can be approved or rejected. Waiving leaves both as they are. */
  @Override public boolean takes(String kind, String outcome) {
    return outcome.equals("APPROVED") || kind.equals("large_backfill") && outcome.equals("REJECTED");
  }

  @Override public void deliver(InboxCard card, Receipt receipt) {
    String mark = "[Modulo receipt " + receipt.id() + "]";
    String reason = InboxCards.fit(receipt.rationale(), 400) + " " + mark;
    boolean circuit = card.externalId().startsWith(CIRCUIT);
    try {
      if (circuit) client().call("reset_circuit_breaker", Map.of("asset", card.externalId().substring(CIRCUIT.length()), "reason", reason));
      else client().call("decide_backfill", Map.of("backfill_id", card.externalId(), "approve", receipt.outcome().equals("APPROVED"), "reason", reason));
    } catch (McpClient.ToolRefused refused) {
      // Metron decides once. After a lost answer the refusal can mean that this very decision is in effect.
      boolean done = circuit ? current(card).isEmpty()
          : run(card.externalId()).filter(run -> run.path("approval").path("reason").asText().contains(mark)).isPresent();
      if (!done) throw new Refused(refused.getMessage());
    }
  }

  private Optional<JsonNode> run(String id) {
    JsonNode runs = state().path("backfills");
    for (JsonNode run : runs) {
      if (run.path("backfill").asText().equals(id)) return Optional.of(run);
    }
    if (runs.size() >= SHOWN) throw new IllegalStateException("Metron no longer lists the backfill " + id);
    return Optional.empty();
  }

  private JsonNode state() {
    JsonNode found = client().call("inspect_partition_matrix", Map.of());
    if (!found.path("backfills").isArray() || !found.path("assets").isArray()) {
      throw new IllegalStateException("not an answer of inspect_partition_matrix");
    }
    return found;
  }

  private McpClient client() {
    if (metron == null) throw new IllegalStateException("modulo.inbox.metron.url is not set");
    return metron;
  }

  private static boolean held(JsonNode run) {
    return run.path("state").asText().equals("HELD");
  }

  private static boolean stopped(JsonNode asset) {
    for (JsonNode run : asset.path("runs")) {
      if (run.path("state").asText().equals("CIRCUIT_TRIPPED")) return true;
    }
    return false;
  }

  private NewCard backfill(JsonNode run) {
    ObjectNode artifact = json.createObjectNode();
    for (String field : new String[] {"backfill", "assets", "range", "waves"}) artifact.set(field, run.path(field));
    artifact.set("requested_by", run.path("approval").path("requested_by"));
    artifact.set("requested_at", run.path("approval").path("requested_at"));
    var assets = new StringBuilder();
    run.path("assets").forEach(asset -> assets.append(assets.isEmpty() ? "" : ", ").append(asset.asText()));
    int waves = 0;
    for (JsonNode count : run.path("waves")) waves += count.asInt();
    String id = run.path("backfill").asText();
    return new NewCard("metron", id, "large_backfill", InboxCards.fit("Backfill " + assets, 300),
        InboxCards.fit("Range " + run.path("range").asText() + ", " + waves + (waves == 1 ? " wave" : " waves")
            + ", asked for by " + run.path("approval").path("requested_by").asText(), 4000),
        InboxCards.fit("backfill " + id, 512), PraxisEvidence.digest(artifact), artifact);
  }

  /** The circuits that stop this asset: its own, and those of the tables it reads. */
  private List<NewCard> circuits(String asset) {
    var found = new LinkedHashMap<String, NewCard>();
    for (JsonNode cell : client().call("explain_staleness", Map.of("asset", asset)).path("cells")) {
      for (JsonNode reason : cell.path("reasons")) {
        if (!reason.path("kind").asText().equals("circuit")) continue;
        ObjectNode artifact = json.createObjectNode();
        for (String field : new String[] {"asset", "problem", "at"}) artifact.set(field, reason.path(field));
        String open = reason.path("asset").asText();
        found.put(open, new NewCard("metron", CIRCUIT + open, "circuit_tripped", InboxCards.fit("Circuit of " + open + " is open", 300),
            InboxCards.fit(reason.path("problem").asText(), 4000), InboxCards.fit(CIRCUIT + open, 512),
            PraxisEvidence.digest(artifact), artifact));
      }
    }
    return List.copyOf(found.values());
  }
}
