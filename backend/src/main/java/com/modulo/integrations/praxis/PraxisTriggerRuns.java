package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.approval.ApprovalService;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxCards.NewCard;
import java.sql.Timestamp;
import java.time.OffsetDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.TreeMap;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Finds the runs that triggers started in Praxis and follows their processes like submitted ones, so
 * that their events, their staged effects and their gates reach the person they belong to.
 */
@Component
public class PraxisTriggerRuns {
  private static final Logger log = LoggerFactory.getLogger(PraxisTriggerRuns.class);
  private static final Set<String> TERMINAL = Set.of("completed", "failed", "cancelled");
  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisSubmissions submissions;
  private final PraxisStreamStore streams;
  private final InboxCards cards;
  private final ObjectMapper json;

  public PraxisTriggerRuns(JdbcTemplate jdbc, PlatformTransactionManager manager, ObjectProvider<PraxisClient> clients,
      PraxisSubmissions submissions, PraxisStreamStore streams, InboxCards cards, ObjectMapper json) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(manager);
    this.clients = clients;
    this.submissions = submissions;
    this.streams = streams;
    this.cards = cards;
    this.json = json;
  }

  private PraxisStandingPermissions permissions;

  @org.springframework.beans.factory.annotation.Autowired(required = false)
  void setPermissions(PraxisStandingPermissions permissions) {
    this.permissions = permissions;
  }

  /** From now on somebody looks for runs of this owner. */
  public void watch(long owner) {
    jdbc.update("insert into praxis_trigger_owners (owner_id) values (?) on conflict do nothing", owner);
  }

  /** Follows a run that Modulo started itself like the runs of triggers. A failed one becomes a card. */
  public void follow(long owner, String graph, String name, String cause) {
    jdbc.update("insert into praxis_trigger_runs (owner_id, graph_id, trigger_id, trigger_name, event_id, started_at) "
        + "values (?, ?, 'modulo', ?, ?, clock_timestamp()) on conflict do nothing", owner, graph, InboxCards.fit(name, 200), InboxCards.fit(cause, 200));
    watch(owner);
  }

  @Scheduled(fixedDelayString = "${modulo.praxis.trigger-poll-delay-ms:10000}")
  public void followAll() {
    PraxisClient client = clients.getIfAvailable();
    if (client == null) return;
    for (long owner : jdbc.queryForList("select owner_id from praxis_trigger_owners order by checked_at nulls first", Long.class)) {
      String error = null;
      try {
        follow(client, PraxisIdentity.of(owner));
      } catch (RuntimeException unavailable) {
        error = unavailable instanceof PraxisException refused ? refused.code() : unavailable.getClass().getSimpleName();
        log.warn("The triggered runs of user {} were not read: {}", owner, unavailable.toString());
      }
      jdbc.update("update praxis_trigger_owners set checked_at = clock_timestamp(), last_error = ? where owner_id = ?", InboxCards.fit(error, 100), owner);
    }
  }

  void follow(PraxisClient client, PraxisIdentity.Principal who) {
    JsonNode triggers = client.triggers(who.onBehalfOf()).path("triggers");
    for (JsonNode trigger : triggers) {
      for (JsonNode run : client.trigger(trigger.path("id").asText(), who.onBehalfOf()).path("runs")) {
        if (!run.path("graph_id").isTextual()) continue;
        jdbc.update("insert into praxis_trigger_runs (owner_id, graph_id, trigger_id, trigger_name, event_id, started_at) values (?, ?, ?, ?, ?, ?) "
            + "on conflict do nothing", who.ownerId(), run.path("graph_id").asText(), trigger.path("id").asText(),
            InboxCards.fit(trigger.path("name").asText(), 200), run.path("event_id").asText(),
            Timestamp.from(OffsetDateTime.parse(run.path("at").asText()).toInstant()));
      }
    }
    for (var run : jdbc.queryForList("select graph_id, trigger_name from praxis_trigger_runs where owner_id = ? and state in ('running', 'waiting')", who.ownerId())) {
      try {
        look(client, who, run.get("graph_id").toString(), run.get("trigger_name").toString());
      } catch (PraxisException gone) {
        if (gone.status() != 404) throw gone;
        update(who.ownerId(), run.get("graph_id").toString(), "cancelled");
      }
    }
    if (permissions != null) permissions.release(client, who, triggers);
    var waiting = new HashSet<String>();
    for (JsonNode gate : client.gates(who.onBehalfOf()).path("gates")) {
      NewCard card = gate(json, gate);
      waiting.add(card.externalId());
      cards.put(who.ownerId(), card);
    }
    cards.withdrawIf(who.ownerId(), "praxis", id -> id.startsWith("gate:") && !waiting.contains(id));
  }

  private void look(PraxisClient client, PraxisIdentity.Principal who, String graph, String name) {
    JsonNode nodes = client.graph(graph, who.onBehalfOf()).path("nodes");
    nodes.properties().forEach(entry -> {
      JsonNode node = entry.getValue();
      // A stream is only worth its connection once something runs; a node can wait for days.
      if (node.path("state").asText().equals("pending")) return;
      String process = node.path("process_id").asText();
      submissions.record(who.ownerId(), process, PraxisSubmissions.GRAPH + graph + ":" + entry.getKey(), InboxCards.fit(name + " · " + entry.getKey(), 2000), "workflow", false);
      streams.subscribe(who.ownerId(), process, who.onBehalfOf());
    });
    String state = state(nodes);
    transaction.executeWithoutResult(status -> {
      if (update(who.ownerId(), graph, state) && state.equals("failed")) cards.put(who.ownerId(), failed(json, graph, name, nodes));
    });
  }

  private boolean update(long owner, String graph, String state) {
    return jdbc.update("update praxis_trigger_runs set state = ?, updated_at = clock_timestamp() where owner_id = ? and graph_id = ? and state <> ?",
        state, owner, graph, state) > 0;
  }

  static String state(JsonNode nodes) {
    var found = new HashSet<String>();
    boolean open = false, asks = false;
    for (JsonNode node : nodes) {
      String state = node.path("state").asText();
      found.add(state);
      open |= !TERMINAL.contains(state);
      JsonNode hold = node.path("hold");
      asks |= state.equals("pending") && hold.path("held").path("kind").asText().equals("approval") && !hold.has("decided");
    }
    if (open) return asks ? "waiting" : "running";
    return found.contains("failed") ? "failed" : found.contains("completed") ? "completed" : "cancelled";
  }

  /** Bound to the digest of the gate, which covers the question, who may answer and the workflow. */
  static NewCard gate(ObjectMapper json, JsonNode gate) {
    String graph = gate.path("graph_id").asText(), node = gate.path("node").asText();
    var payload = json.createObjectNode().put("graphId", graph).put("node", node);
    payload.set("until", gate.path("until"));
    return new NewCard("praxis", "gate:" + graph + "/" + node, "workflow_gate", InboxCards.fit(gate.path("prompt").asText(node), 300),
        InboxCards.fit(gate.path("prompt").asText(), 4000), "praxis://graphs/" + graph, gate.path("digest").asText(), payload);
  }

  /** Something that started by itself went wrong, and nobody was watching. */
  static NewCard failed(ObjectMapper json, String graph, String name, JsonNode nodes) {
    Map<String, String> states = new TreeMap<>();
    nodes.properties().forEach(entry -> states.put(entry.getKey(), entry.getValue().path("state").asText()));
    var payload = json.createObjectNode().put("graphId", graph);
    payload.set("nodes", json.valueToTree(states));
    String failed = String.join(", ", states.entrySet().stream().filter(e -> e.getValue().equals("failed")).map(Map.Entry::getKey).toList());
    return new NewCard("praxis", "run:" + graph, "run_failed", InboxCards.fit(name + " failed", 300), InboxCards.fit("Failed steps: " + failed, 4000),
        "praxis://graphs/" + graph, ApprovalService.hash(graph + "\n" + states), payload);
  }

  /** The states of the runs, by graph. Praxis lists the runs of a trigger without them. */
  public Map<String, String> states(long owner, String trigger) {
    var states = new HashMap<String, String>();
    jdbc.query("select graph_id, state from praxis_trigger_runs where owner_id = ? and trigger_id = ?",
        row -> { states.put(row.getString(1), row.getString(2)); }, owner, trigger);
    return states;
  }

  /** How many runs of each trigger are under way or wait. */
  public List<Map<String, Object>> open(long owner) {
    return jdbc.query("select trigger_id, state, count(*) as runs from praxis_trigger_runs where owner_id = ? and state in ('running', 'waiting') group by 1, 2",
        (row, index) -> Map.of("triggerId", row.getString(1), "state", row.getString(2), "runs", row.getLong(3)), owner);
  }
}
