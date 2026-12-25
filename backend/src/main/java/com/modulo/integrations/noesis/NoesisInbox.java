package com.modulo.integrations.noesis;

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
import java.util.ArrayList;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Optional;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;

/** The review queue of Noesis (its docs: {@code list_review_queue}, {@code resolve_review_item}). */
@Component
public class NoesisInbox implements InboxConnector {
  private static final int PAGE = 200, MOST_PAGES = 100;
  private static final Map<String, String> DECISIONS =
      Map.of("APPROVED", "accepted", "MERGED", "accepted", "REJECTED", "rejected", "WAIVED", "deferred");
  private final ObjectMapper json;
  private final McpClient noesis;

  @Autowired
  public NoesisInbox(ObjectMapper json, @Value("${modulo.inbox.noesis.url:http://localhost:8100}") String url,
      @Value("${modulo.inbox.noesis.token-file:}") String token, @Value("${modulo.inbox.noesis.ca-file:}") String ca,
      @Value("${modulo.inbox.noesis.client-cert-file:}") String certificate, @Value("${modulo.inbox.noesis.client-key-file:}") String key) {
    this(json, McpClient.of(json, "modulo.inbox.noesis", new McpClient.Settings(url, token, ca, certificate, key)));
  }

  public NoesisInbox(ObjectMapper json, McpClient noesis) {
    this.json = json;
    this.noesis = noesis;
  }

  @Override public String source() {
    return "noesis";
  }

  @Override public boolean polled() {
    return noesis != null;
  }

  @Override public Page poll(long cursor) {
    JsonNode found = events(cursor);
    var last = new LinkedHashMap<String, JsonNode>();
    found.path("events").forEach(event -> last.put(event.path("item_id").asText(), event));
    var open = new ArrayList<NewCard>();
    var gone = new HashSet<String>();
    last.forEach((id, event) -> {
      if (event.path("status").asText().equals("open")) open.add(card(event));
      else gone.add(id);
    });
    return new Page(open, gone::contains, found.path("cursor").asLong(cursor), found.path("events").size() == PAGE);
  }

  /**
   * An item has no address of its own. Its opening event carries the content it has now, and a later
   * event would say that it was decided.
   */
  @Override public Optional<NewCard> current(InboxCard card) {
    long cursor = card.payload().path("sequence").asLong() - 1;
    JsonNode last = null;
    for (int page = 0; page < MOST_PAGES; page++) {
      JsonNode found = events(cursor);
      for (JsonNode event : found.path("events")) {
        if (event.path("item_id").asText().equals(card.externalId())) last = event;
      }
      if (found.path("events").size() < PAGE) {
        return last != null && last.path("status").asText().equals("open") ? Optional.of(card(last)) : Optional.empty();
      }
      cursor = found.path("cursor").asLong();
    }
    throw new IllegalStateException("too many events since the card was made");
  }

  @Override public boolean takes(String kind, String outcome) {
    return true;
  }

  /** The same decision again changes nothing in Noesis, so a lost answer is no problem. */
  @Override public void deliver(InboxCard card, Receipt receipt) {
    try {
      client().call("resolve_review_item", Map.of("item_id", card.externalId(), "decision", DECISIONS.get(receipt.outcome()),
          "note", receipt.rationale() + " [Modulo receipt " + receipt.id() + "]"));
    } catch (McpClient.ToolRefused refused) {
      throw new Refused(refused.getMessage());
    }
  }

  private JsonNode events(long after) {
    JsonNode found = client().call("list_review_queue", Map.of("after", after, "limit", PAGE));
    if (!found.path("events").isArray() || !found.path("cursor").isIntegralNumber()) {
      throw new IllegalStateException("not an answer of list_review_queue");
    }
    return found;
  }

  /** The tools of Noesis, for everything else that Modulo asks it. */
  public McpClient client() {
    if (noesis == null) throw new IllegalStateException("modulo.inbox.noesis.url is not set");
    return noesis;
  }

  private NewCard card(JsonNode event) {
    ObjectNode artifact = json.createObjectNode();
    for (String field : new String[] {"item_id", "kind", "area", "subject", "payload"}) artifact.set(field, event.path(field));
    JsonNode about = event.path("payload");
    String title = about.has("left_key")
        ? "Same record? " + about.path("left_key").asText() + " and " + about.path("right_key").asText()
        : about.path("claim").asText(event.path("subject").asText());
    ObjectNode payload = json.createObjectNode();
    payload.set("item", artifact);
    payload.put("sequence", event.path("sequence").asLong());
    String area = event.path("area").asText("");
    return new NewCard("noesis", event.path("item_id").asText(), event.path("kind").asText(), InboxCards.fit(title, 300),
        area.isEmpty() || event.path("area").isNull() ? "" : "Area " + InboxCards.fit(area, 200),
        InboxCards.fit("review item " + event.path("item_id").asText(), 512), PraxisEvidence.digest(artifact), payload);
  }
}
