package com.modulo.integrations.praxis;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.career.CareerRuns;
import com.modulo.inbox.InboxCard;
import com.modulo.inbox.InboxCards;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxConnector;
import com.modulo.inbox.InboxService.Receipt;
import com.modulo.inbox.JobApplicationCards;
import java.util.Optional;
import java.util.Set;
import org.springframework.beans.factory.ObjectProvider;
import org.springframework.stereotype.Component;

/** Effects that Praxis stages until a person has decided. Their cards come with the events of a process. */
@Component
public class PraxisInbox implements InboxConnector {
  private static final Set<Integer> TEMPORARY = Set.of(401, 408, 425, 429);
  private final ObjectProvider<PraxisClient> clients;
  private final PraxisApprovals approvals;
  private final PraxisSubmissions submissions;
  private final ObjectMapper json;
  private final ObjectProvider<CareerRuns> careers;

  public PraxisInbox(ObjectProvider<PraxisClient> clients, PraxisApprovals approvals, PraxisSubmissions submissions, ObjectMapper json,
      ObjectProvider<CareerRuns> careers) {
    this.careers = careers;
    this.submissions = submissions;
    this.clients = clients;
    this.approvals = approvals;
    this.json = json;
  }

  /** Writes what an event means for the inbox. Never fails because of the event, which would stop the stream. */
  static void apply(InboxCards cards, ObjectMapper json, long owner, String processId, JsonNode event) {
    String type = event.path("type").asText();
    if (!type.startsWith("effect.")) return;
    try {
      JsonNode carried = event.path("payload").path("effect");
      JsonNode effect = carried.isTextual() ? json.readTree(carried.asText()) : carried;
      if (type.equals("effect.proposed")) cards.put(owner, card(json, processId, effect));
      else cards.withdraw(owner, "praxis", event.path("payload").path("effect_id").asText(effect.path("effect_id").asText()));
    } catch (JsonProcessingException | com.modulo.inbox.InboxException | IllegalArgumentException unusable) {
      org.slf4j.LoggerFactory.getLogger(PraxisInbox.class).warn("No inbox card for {} of process {}: {}", type, processId, unusable.toString());
    }
  }

  /** The card of an effect that waits, unless there is one. */
  static void offer(InboxCards cards, ObjectMapper json, long owner, String processId, JsonNode effect) {
    try {
      cards.put(owner, card(json, processId, effect));
    } catch (com.modulo.inbox.InboxException | IllegalArgumentException unusable) {
      org.slf4j.LoggerFactory.getLogger(PraxisInbox.class).warn("No inbox card for an effect of process {}: {}", processId, unusable.toString());
    }
  }

  private static NewCard card(ObjectMapper json, String processId, JsonNode effect) {
    String digest = PraxisEvidence.effectDigest(effect), target = effect.path("target").asText();
    ObjectNode payload = json.createObjectNode().put("processId", processId);
    ObjectNode shown = effect.deepCopy();
    if (shown.toString().length() > 60_000) shown.put("payload", "too large to show here; see the task");
    payload.set("effect", shown);
    return new NewCard("praxis", effect.path("effect_id").asText(), "effect_release",
        InboxCards.fit(effect.path("kind").asText().replace('_', ' ') + " → " + target, 300),
        effect.path("reversible").asBoolean() ? "" : "Cannot be undone.",
        InboxCards.fit("task " + processId, 512), digest, payload);
  }

  @Override public String source() {
    return "praxis";
  }

  @Override public Optional<NewCard> current(InboxCard card) {
    // Modulo has the staged application itself. The browser compares it with the live form before it sends anything.
    if (JobApplicationCards.KINDS.contains(card.kind())) return Optional.of(new NewCard(card.source(), card.externalId(), card.kind(),
        card.title(), card.summary(), card.artifactRef(), card.artifactSha256(), card.payload()));
    PraxisClient client = clients.getIfAvailable();
    if (client == null) throw new IllegalStateException("Praxis is not configured");
    if (card.kind().equals("workflow_gate")) {
      for (JsonNode gate : client.gates(principal(card).onBehalfOf()).path("gates")) {
        NewCard now = PraxisTriggerRuns.gate(json, gate);
        if (now.externalId().equals(card.externalId())) return Optional.of(now);
      }
      return Optional.empty();
    }
    // A run that ended stays as it is.
    if (card.kind().equals("run_failed")) return Optional.of(new NewCard(card.source(), card.externalId(), card.kind(), card.title(),
        card.summary(), card.artifactRef(), card.artifactSha256(), card.payload()));
    String process = card.payload().path("processId").asText();
    try {
      for (JsonNode effect : client.approvals(process, principal(card).onBehalfOf()).path("approvals")) {
        if (effect.path("effect_id").asText().equals(card.externalId())) return Optional.of(card(json, process, effect));
      }
      return Optional.empty();
    } catch (PraxisException refused) {
      if (refused.status() == 404) return Optional.empty();
      throw refused;
    }
  }

  @Override public boolean takes(String kind, String outcome) {
    // Of the cards of a job application only the signature under one starts something.
    if (JobApplicationCards.KINDS.contains(kind)) return kind.equals(JobApplicationCards.KIND) && outcome.equals("APPROVED");
    return !outcome.equals("WAIVED");
  }

  @Override public String cause(InboxCard card) {
    JsonNode graph = card.payload().path("graphId");
    return graph.isTextual() ? graph.asText() : submissions.graph(card.ownerId(), card.payload().path("processId").asText()).orElse(null);
  }

  @Override public void deliver(InboxCard card, Receipt receipt) {
    JsonNode effect = card.payload().path("effect");
    try {
      if (card.kind().equals(JobApplicationCards.KIND)) {
        careers.getObject().send(card, receipt);
        return;
      }
      if (card.kind().equals("workflow_gate")) {
        PraxisClient client = clients.getIfAvailable();
        if (client == null) throw new IllegalStateException("Praxis is not configured");
        client.decideGate(card.payload().path("graphId").asText(), card.payload().path("node").asText(), card.artifactSha256(),
            receipt.outcome().equals("APPROVED"), receipt.rationale(), principal(card).onBehalfOf());
        return;
      }
      approvals.decide(principal(card), card.payload().path("processId").asText(), card.externalId(), effect.path("version").asLong(),
          effect.path("attempt_id").asText(), receipt.outcome().equals("APPROVED"), receipt.rationale());
    } catch (com.modulo.inbox.InboxException refused) {
      // What was signed is no longer there, or Praxis is not configured.
      if (refused.getStatusCode().is5xxServerError()) throw refused;
      throw new Refused(refused.getReason());
    } catch (PraxisException refused) {
      if (refused.status() >= 400 && refused.status() < 500 && !TEMPORARY.contains(refused.status())) throw new Refused(refused.code());
      throw refused;
    }
  }

  private static PraxisIdentity.Principal principal(InboxCard card) {
    return PraxisIdentity.of(card.ownerId());
  }
}
