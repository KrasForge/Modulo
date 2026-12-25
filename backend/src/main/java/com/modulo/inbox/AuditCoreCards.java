package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ArrayNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.modulo.inbox.InboxCards.NewCard;
import com.modulo.plugin.manifest.PluginCustodyPolicy;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Findings and {@code p4} {@code --leads-only} exploit-candidate prioritization checkpoints of
 * Basanos / audit-core that need a human reviewer ({@code audit-core reviewer-cards} and
 * ADR-0015 {@code BASANOS-235}). audit-core has no server that could be asked or told, so a file
 * goes in here and signed receipts come out, which {@code audit-core reviewer-decisions} applies.
 */
@Component
public class AuditCoreCards {
  static final String SCHEMA = "audit-core.inbox-card/v1";
  static final String LEADS_CHECKPOINT_SCHEMA = "basanos.leads-checkpoint/v1";
  static final String LEADS_ONLY_MODE = "leads_only";
  static final String LEADS_ONLY_CHECKPOINT = "p4_leads_only";
  private static final int MOST = 1000;
  private static final List<String> DEFAULT_LEADS_ACTIONS = List.of("APPROVED", "WAIVED", "REJECTED");
  private final InboxCards cards;
  private final JdbcTemplate jdbc;

  public AuditCoreCards(InboxCards cards, JdbcTemplate jdbc) {
    this.cards = cards;
    this.jdbc = jdbc;
  }

  /**
   * Takes all cards or none. Supports both {@code audit-core.inbox-card/v1} (including {@code p7}
   * finding triage cards and {@code p4} {@code --leads-only} prioritization cards) and standalone
   * {@code basanos.leads-checkpoint/v1} payloads. Open cards of the same engagement that are not
   * in the file are withdrawn.
   */
  @Transactional
  public int take(long owner, JsonNode file) {
    if (file == null || !file.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
    }
    if (LEADS_CHECKPOINT_SCHEMA.equals(file.path("schema").asText())) {
      return takeLeadsCheckpoint(owner, file);
    }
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
      validateOptionalTlp(card);
      boolean leadsOnly = isLeadsOnlyCard(card);
      if (leadsOnly) {
        validateLeadClusters(card.path("clusters"));
      }
      cards.put(owner, toNewCard(engagement, card, leadsOnly));
      there.add(card.path("id").asText());
    }
    withdrawMissing(owner, engagement, there);
    return there.size();
  }

  /**
   * Imports a {@code p4} {@code --leads-only} clustered {@code exploit-candidates.json}
   * prioritization checkpoint ({@code basanos.leads-checkpoint/v1}) as an
   * {@code inbox.basanos_finding_triage} ({@code security_finding_triage}) Inbox card before
   * {@code p5}/{@code p6} compute burn.
   */
  @Transactional
  public int takeLeadsCheckpoint(long owner, JsonNode file) {
    if (file == null || !file.isObject()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
    }
    String schema = file.path("schema").asText("");
    if (!LEADS_CHECKPOINT_SCHEMA.equals(schema) && !SCHEMA.equals(schema)) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
    }
    if (SCHEMA.equals(schema) && file.path("cards").isArray()) {
      return take(owner, file);
    }
    String engagement = file.path("engagement").asText("");
    JsonNode clusters = file.path("clusters");
    if (engagement.isBlank() || !clusters.isArray() || clusters.isEmpty() || clusters.size() > MOST) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
    }
    validateOptionalTlp(file);
    validateLeadClusters(clusters);

    String externalId = file.path("id").asText("").strip();
    if (externalId.isEmpty()) {
      externalId = engagement + ":p4-leads-only";
    }
    ObjectNode normalized = file.deepCopy();
    normalized.put("schema", LEADS_CHECKPOINT_SCHEMA);
    normalized.put("kind", "security_finding_triage");
    normalized.put("id", externalId);
    normalized.put("engagement", engagement);
    normalized.put("mode", LEADS_ONLY_MODE);
    normalized.put("checkpoint", LEADS_ONLY_CHECKPOINT);
    normalized.put("leadsOnly", true);
    if (!normalized.hasNonNull("phase")) {
      normalized.put("phase", "p4_manual_review");
    }
    if (!normalized.hasNonNull("actions") || !normalized.path("actions").isArray()) {
      ArrayNode actions = normalized.putArray("actions");
      DEFAULT_LEADS_ACTIONS.forEach(actions::add);
    }
    if (!normalized.hasNonNull("title") || normalized.path("title").asText("").isBlank()) {
      normalized.put(
          "title",
          "Prioritize " + clusters.size() + " clustered exploit-candidate lead" + (clusters.size() == 1 ? "" : "s"));
    }

    cards.put(owner, toNewCard(engagement, normalized, true));
    var kept = new HashSet<String>();
    kept.add(externalId);
    withdrawMissing(owner, engagement, kept);
    return 1;
  }

  private static NewCard toNewCard(String engagement, JsonNode card, boolean leadsOnly) {
    var points = new ArrayList<String>();
    card.path("openPoints").forEach(point -> points.add("- " + point.asText()));

    String rawTitle = card.path("title").asText("");
    String severity = card.path("severity").asText("").strip();
    String formattedTitle;
    if (leadsOnly) {
      String prefix = severity.isEmpty() ? "[p4 --leads-only]" : "[p4 --leads-only · " + severity + "]";
      formattedTitle = InboxCards.fit(prefix + " " + rawTitle + " (" + engagement + ")", 300);
    } else {
      formattedTitle = InboxCards.fit(severity + ": " + rawTitle + " (" + engagement + ")", 300);
    }

    String baseSummary = card.path("summary").asText("").strip();
    if (leadsOnly && baseSummary.isEmpty()) {
      int clusterCount = card.path("clusters").size();
      int candidateCount = countCandidates(card.path("clusters"));
      baseSummary =
          "Clustered exploit-candidates.json checkpoint ("
              + clusterCount
              + " cluster"
              + (clusterCount == 1 ? "" : "s")
              + ", "
              + candidateCount
              + " candidate"
              + (candidateCount == 1 ? "" : "s")
              + ") awaiting prioritization before p5/p6 compute burn.";
    }
    String summary =
        InboxCards.fit(baseSummary + (points.isEmpty() ? "" : "\n\n" + String.join("\n", points)), 4000);

    String artifactPath = card.path("artifact").path("path").asText("").strip();
    String findingId = card.path("findingId").asText("").strip();
    String clusterId = card.path("clusterId").asText("").strip();
    String refSuffix = !findingId.isEmpty() ? "#" + findingId : (!clusterId.isEmpty() ? "#" + clusterId : "");
    String artifactRef = InboxCards.fit(artifactPath + refSuffix, 512);
    String sha256 = card.path("artifact").path("sha256").asText("").strip().replaceFirst("^sha256:", "");
    String kind = card.path("kind").asText(leadsOnly ? "security_finding_triage" : "");

    return new NewCard("audit-core", card.path("id").asText(), kind, formattedTitle, summary, artifactRef, sha256, card);
  }

  private void withdrawMissing(long owner, String engagement, HashSet<String> kept) {
    jdbc.queryForList(
            "select external_id from inbox_cards where owner_id = ? and source = 'audit-core' and state = 'OPEN' "
                + "and payload ->> 'engagement' = ?",
            String.class,
            owner,
            engagement)
        .stream()
        .filter(id -> !kept.contains(id))
        .forEach(id -> cards.withdraw(owner, "audit-core", id));
  }

  static boolean isLeadsOnlyCard(JsonNode card) {
    if (card == null || !card.isObject()) return false;
    return card.path("leadsOnly").asBoolean(false)
        || LEADS_ONLY_MODE.equalsIgnoreCase(card.path("mode").asText(""))
        || LEADS_ONLY_CHECKPOINT.equalsIgnoreCase(card.path("checkpoint").asText(""))
        || LEADS_CHECKPOINT_SCHEMA.equals(card.path("schema").asText(""));
  }

  private static void validateLeadClusters(JsonNode clusters) {
    if (!clusters.isArray() || clusters.isEmpty()) {
      throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
    }
    var ids = new HashSet<String>();
    for (JsonNode cluster : clusters) {
      if (!cluster.isObject()) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
      }
      String id = cluster.path("id").asText("").strip();
      String title = cluster.path("title").asText("").strip();
      if (id.isEmpty() || title.isEmpty() || !ids.add(id)) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
      }
    }
  }

  private static int countCandidates(JsonNode clusters) {
    if (!clusters.isArray()) return 0;
    int total = 0;
    for (JsonNode cluster : clusters) {
      JsonNode candidates = cluster.path("candidates");
      total += candidates.isArray() ? candidates.size() : 1;
    }
    return total;
  }

  private static void validateOptionalTlp(JsonNode node) {
    if (node.hasNonNull("tlp") && !node.path("tlp").asText("").isBlank()) {
      try {
        PluginCustodyPolicy.normalizeTlp(node.path("tlp").asText());
      } catch (IllegalArgumentException invalidTlp) {
        throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidAuditCards");
      }
    }
  }
}
