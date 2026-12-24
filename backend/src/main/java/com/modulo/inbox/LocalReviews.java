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
 * Decisions about what waits in Modulo itself: changes an agent proposed and pairs of layouts from Chora. Both are
 * plugin state. They are decided like every other gate: about the digest the reviewer saw, with a reason, and signed.
 */
@Service
public class LocalReviews {
  static final String PROPOSAL = "agent_proposal", LAYOUT = "layout_review";
  private static final String WORKSPACE = "personal", LAYOUTS = "layout-reviews", LAYOUT_CARD = "chora.review-card-v1";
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
    String cursor = null;
    do {
      var page = state.list(WORKSPACE, LAYOUTS, cursor, 20);
      for (var row : page.records()) {
        if (!row.deleted() && waits(row.value())) found.add(new Review(LAYOUT, row.key(), digest(LAYOUT, row.value()), row.value()));
      }
      cursor = page.nextCursor();
    } while (cursor != null);
    return found;
  }

  public Decided resolve(long owner, String actor, String kind, String id, Resolution wanted) {
    String rationale = InboxService.rationale(wanted.rationale());
    if (!InboxCards.OUTCOMES.getOrDefault(Set.of(PROPOSAL, LAYOUT).contains(kind) ? kind : "", List.of())
        .contains(Objects.toString(wanted.outcome(), ""))) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidOutcome");
    if (wanted.artifactSha256() == null) throw new InboxException(HttpStatus.BAD_REQUEST, "ArtifactDigestRequired");
    boolean approved = wanted.outcome().equals("APPROVED");
    if (kind.equals(LAYOUT)) return layout(owner, actor, id, wanted, rationale, approved);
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

  private Decided layout(long owner, String actor, String id, Resolution wanted, String rationale, boolean accepted) {
    return transaction.execute(status -> {
      var row = state.get(WORKSPACE, LAYOUTS, id);
      if (row.deleted() || !waits(row.value())) throw new InboxException(HttpStatus.CONFLICT, "CardAlreadyResolved");
      requireSame(digest(LAYOUT, row.value()), wanted);
      ObjectNode value = row.value().deepCopy();
      // The card keeps the digests of the pictures.
      value.remove("pictures");
      value.put("status", accepted ? "accepted" : "rejected").put("reason", rationale).put("decidedAt", Instant.now().toString());
      state.put(WORKSPACE, LAYOUTS, id, row.version(), row.schemaId(), row.schemaVersion(), value.toString());
      return new Decided(value, inbox.record(owner, actor, card("chora", id, LAYOUT, value.path("title").asText("Layout review"), "",
          "layout-reviews/" + id, wanted), wanted.outcome(), rationale).orElse(null));
    });
  }

  private NewCard card(String source, String id, String kind, String title, String summary, String ref, Resolution wanted) {
    return new NewCard(source, id, kind, InboxCards.fit(title, 300), summary, ref, wanted.artifactSha256(), null);
  }

  private static boolean waits(JsonNode review) {
    return "pending".equals(review.path("status").asText()) && LAYOUT_CARD.equals(review.path("card").path("schema").asText());
  }

  private static void requireSame(String now, Resolution wanted) {
    if (!now.equals(wanted.artifactSha256())) throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
  }

  /** Over what is decided about, without the fields that a decision changes. */
  private String digest(String kind, JsonNode value) {
    ObjectNode subject = json.createObjectNode();
    for (String field : kind.equals(LAYOUT) ? List.of("title", "card") : List.of("id", "kind", "target", "baseVersion", "payload", "summary", "agent")) {
      if (value.has(field)) subject.set(field, value.get(field));
    }
    return PraxisEvidence.digest(subject);
  }
}
