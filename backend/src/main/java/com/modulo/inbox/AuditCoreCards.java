package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.modulo.inbox.InboxCards.NewCard;
import java.util.ArrayList;
import java.util.HashSet;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Findings of audit-core that need a person ({@code audit-core reviewer-cards}). audit-core has no
 * server that could be asked or told, so a file goes in here and signed receipts come out,
 * which {@code audit-core reviewer-decisions} applies.
 */
@Component
public class AuditCoreCards {
  static final String SCHEMA = "audit-core.inbox-card/v1";
  private static final int MOST = 1000;
  private final InboxCards cards;
  private final JdbcTemplate jdbc;

  public AuditCoreCards(InboxCards cards, JdbcTemplate jdbc) {
    this.cards = cards;
    this.jdbc = jdbc;
  }

  /** Takes all cards or none. Open cards of the same engagement that are not in the file are withdrawn. */
  @Transactional
  public int take(long owner, JsonNode file) {
    String engagement = file.path("engagement").asText("");
    if (!SCHEMA.equals(file.path("schema").asText()) || !file.path("cards").isArray() || engagement.isBlank()
        || file.path("cards").size() > MOST) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
    // Then audit-core has not rated the findings yet, and the empty list says nothing.
    if (file.hasNonNull("skippedReason")) return 0;
    var there = new HashSet<String>();
    for (JsonNode card : file.path("cards")) {
      if (!SCHEMA.equals(card.path("schema").asText()) || !engagement.equals(card.path("engagement").asText())) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
      }
      var points = new ArrayList<String>();
      card.path("openPoints").forEach(point -> points.add("- " + point.asText()));
      cards.put(owner, new NewCard("audit-core", card.path("id").asText(), card.path("kind").asText(),
          InboxCards.fit(card.path("severity").asText() + ": " + card.path("title").asText() + " (" + engagement + ")", 300),
          InboxCards.fit(card.path("summary").asText() + (points.isEmpty() ? "" : "\n\n" + String.join("\n", points)), 4000),
          InboxCards.fit(card.path("artifact").path("path").asText() + "#" + card.path("findingId").asText(), 512),
          card.path("artifact").path("sha256").asText().replaceFirst("^sha256:", ""), card));
      there.add(card.path("id").asText());
    }
    jdbc.queryForList("select external_id from inbox_cards where owner_id = ? and source = 'audit-core' and state = 'OPEN' "
        + "and payload ->> 'engagement' = ?", String.class, owner, engagement).stream()
        .filter(id -> !there.contains(id)).forEach(id -> cards.withdraw(owner, "audit-core", id));
    return there.size();
  }
}
