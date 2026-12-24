package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.agents.AgentProposalService;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.inbox.InboxService.Receipt;
import com.modulo.inbox.InboxService.Resolution;
import com.modulo.integrations.praxis.PraxisEvidence;
import com.modulo.state.PluginStateStore;
import java.time.Instant;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.server.ResponseStatusException;

/**
 * Decisions about what waits in Modulo itself: changes an agent proposed, pairs of layouts and
 * failed simulations from Chora. All are plugin state. They are decided like every other gate: about the digest the reviewer saw, with a reason, and signed.
 */
@Service
public class LocalReviews {
  static final String PROPOSAL = "agent_proposal", LAYOUT = "layout_review", SIMULATION = "simulation_card";
  private static final String WORKSPACE = "personal";

  /** {@code large}: not kept after the decision; the card has their digests. */
  private record Stored(String namespace, String schema, List<String> large, String title) {}

  private static final Map<String, Stored> STORED = Map.of(
      LAYOUT, new Stored("layout-reviews", "chora.review-card-v1", List.of("pictures"), "Layout review"),
      SIMULATION, new Stored("simulation-cards", "chora.sim-card-v1", List.of("picture", "frame"), "Simulation"));
  private final AgentProposalService proposals;
  private final PluginStateStore state;
  private final InboxService inbox;
  private final ObjectMapper json;
  private final TransactionTemplate transaction;

  public LocalReviews(AgentProposalService proposals, PluginStateStore state, InboxService inbox, ObjectMapper json, PlatformTransactionManager manager) {
    this.proposals = proposals;
    this.state = state;
    this.inbox = inbox;
    this.json = json;
    this.transaction = new TransactionTemplate(manager);
  }

  /** {@code value}: the proposal or the review as stored. */
  public record Review(String kind, String id, String artifactSha256, JsonNode value) {}

  /** {@code receipt} is null without a signing key. */
  public record Decided(JsonNode value, Receipt receipt) {}

  public List<Review> open() {
    var found = new ArrayList<Review>();
    for (JsonNode proposal : proposals.list("pending")) found.add(new Review(PROPOSAL, proposal.path("id").asText(), digest(PROPOSAL, proposal), proposal));
    for (String kind : List.of(LAYOUT, SIMULATION)) {
      String cursor = null;
      do {
        var page = state.list(WORKSPACE, STORED.get(kind).namespace(), cursor, 20);
        for (var row : page.records()) {
          if (!row.deleted() && waits(kind, row.value())) found.add(new Review(kind, row.key(), digest(kind, row.value()), row.value()));
        }
        cursor = page.nextCursor();
      } while (cursor != null);
    }
    return found;
  }

  public Decided resolve(long owner, String actor, String kind, String id, Resolution wanted) {
    String rationale = InboxService.rationale(wanted.rationale());
    if (!InboxCards.OUTCOMES.getOrDefault((kind.equals(PROPOSAL) || STORED.containsKey(kind)) ? kind : "", List.of())
        .contains(Objects.toString(wanted.outcome(), ""))) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidOutcome");
    if (wanted.artifactSha256() == null) throw new InboxException(HttpStatus.BAD_REQUEST, "ArtifactDigestRequired");
    boolean approved = wanted.outcome().equals("APPROVED");
    if (STORED.containsKey(kind)) return stored(owner, actor, kind, id, wanted, rationale, approved);
    var claimed = new AgentProposalService.Claimed[1];
    // The decision is signed before the change is made, so that nothing is changed without a receipt.
    Receipt receipt = transaction.execute(status -> {
      try {
        claimed[0] = proposals.claim(id, approved, rationale);
      } catch (ResponseStatusException refused) {
        throw new InboxException(HttpStatus.valueOf(refused.getStatusCode().value()), refused.getStatusCode().value() == 409 ? "CardAlreadyResolved" : "CardNotFound");
      }
      JsonNode proposal = claimed[0].value();
      requireSame(digest(PROPOSAL, proposal), wanted);
      return inbox.record(owner, actor, card("modulo", id, PROPOSAL, proposal.path("summary").asText(),
          "Proposed by " + proposal.path("agent").asText("agent"), "agent-proposals/" + id, wanted), wanted.outcome(), rationale).orElse(null);
    });
    return new Decided(approved ? proposals.carryOut(claimed[0]) : claimed[0].value(), receipt);
  }

  private Decided stored(long owner, String actor, String kind, String id, Resolution wanted, String rationale, boolean accepted) {
    Stored where = STORED.get(kind);
    return transaction.execute(status -> {
      var row = state.get(WORKSPACE, where.namespace(), id);
      if (row.deleted() || !waits(kind, row.value())) throw new InboxException(HttpStatus.CONFLICT, "CardAlreadyResolved");
      requireSame(digest(kind, row.value()), wanted);
      ObjectNode value = row.value().deepCopy();
      value.remove(where.large());
      value.put("status", accepted ? "accepted" : "rejected").put("reason", rationale).put("decidedAt", Instant.now().toString());
      state.put(WORKSPACE, where.namespace(), id, row.version(), row.schemaId(), row.schemaVersion(), value.toString());
      return new Decided(value, inbox.record(owner, actor, card("chora", id, kind, value.path("title").asText(where.title()), "",
          where.namespace() + "/" + id, wanted), wanted.outcome(), rationale).orElse(null));
    });
  }

  private NewCard card(String source, String id, String kind, String title, String summary, String ref, Resolution wanted) {
    return new NewCard(source, id, kind, InboxCards.fit(title, 300), summary, ref, wanted.artifactSha256(), null);
  }

  private static boolean waits(String kind, JsonNode review) {
    return "pending".equals(review.path("status").asText()) && STORED.get(kind).schema().equals(review.path("card").path("schema").asText());
  }

  private static void requireSame(String now, Resolution wanted) {
    if (!now.equals(wanted.artifactSha256())) throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
  }

  /** Over what is decided about, without the fields that a decision changes. */
  private String digest(String kind, JsonNode value) {
    ObjectNode subject = json.createObjectNode();
    for (String field : STORED.containsKey(kind) ? List.of("title", "card") : List.of("id", "kind", "target", "baseVersion", "payload", "summary", "agent")) {
      if (value.has(field)) subject.set(field, value.get(field));
    }
    return PraxisEvidence.digest(subject);
  }
}
