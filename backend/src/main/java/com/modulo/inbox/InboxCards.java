package com.modulo.inbox;

import com.fasterxml.jackson.databind.JsonNode;
import java.text.Normalizer;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import java.util.UUID;
import java.util.function.Predicate;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

/** Creates, updates and withdraws cards. Joins the transaction of whoever calls it. */
@Repository
public class InboxCards {
  private static final Set<String> SOURCES = Set.of("noesis", "metron", "praxis", "morphe", "audit-core", "modulo", "chora", "alertmanager");
  private static final List<String> ANY = List.of("APPROVED", "REJECTED", "WAIVED");
  private static final List<String> WITH_MERGE = List.of("APPROVED", "REJECTED", "MERGED", "WAIVED");
  private static final List<String> YES_NO = List.of("APPROVED", "REJECTED");
  /** Every kind of card and the ways to resolve it. A card can allow fewer, in {@code payload.actions}. */
  static final Map<String, List<String>> OUTCOMES = Map.ofEntries(
      Map.entry("entity_match", WITH_MERGE), Map.entry("claim_conflict", WITH_MERGE), Map.entry("security_finding_triage", WITH_MERGE),
      Map.entry("circuit_tripped", ANY), Map.entry("large_backfill", ANY), Map.entry("protocol_promotion", ANY),
      Map.entry("fab_release", ANY), Map.entry("effect_release", ANY), Map.entry("workflow_gate", YES_NO),
      Map.entry("run_failed", List.of("WAIVED")), Map.entry("agent_proposal", YES_NO), Map.entry("layout_review", YES_NO),
      Map.entry("simulation_card", YES_NO), Map.entry("operational_alert", List.of("WAIVED")),
      Map.entry("wiki_sync", YES_NO), Map.entry("agent_anomaly", ANY),
      Map.entry("domain_i_alpha_review", YES_NO),
      Map.entry("domain_iv_signoff", YES_NO),
      Map.entry("enclave_purge_order", YES_NO),
      Map.entry("oikos_rollout_gate", YES_NO),
      Map.entry("chora_missing_params", YES_NO),
      Map.entry(JobApplicationCards.KIND, YES_NO),
      Map.entry(JobApplicationCards.STANDING, YES_NO),
      Map.entry(JobApplicationCards.TAKEOVER, List.of("WAIVED")));

  private final JdbcTemplate jdbc;

  public InboxCards(JdbcTemplate jdbc) {
    this.jdbc = jdbc;
  }

  public record NewCard(String source, String externalId, String kind, String title, String summary,
      String artifactRef, String artifactSha256, JsonNode payload) {}

  /**
   * Creates the card or takes over its new state. The same content changes nothing; a new digest
   * is a new revision and opens a resolved card again, because nobody has decided about that one.
   */
  public void put(long owner, NewCard card) {
    validate(card);
    jdbc.update("""
        insert into inbox_cards as c (id, owner_id, source, external_id, kind, title, summary, artifact_ref, artifact_sha256, payload)
        values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)
        on conflict (owner_id, source, external_id) do update set
          kind = excluded.kind, title = excluded.title, summary = excluded.summary,
          artifact_ref = excluded.artifact_ref, payload = excluded.payload, artifact_sha256 = excluded.artifact_sha256,
          revision = c.revision + case when c.artifact_sha256 = excluded.artifact_sha256 and c.kind = excluded.kind then 0 else 1 end,
          state = case when c.artifact_sha256 = excluded.artifact_sha256 and c.kind = excluded.kind and c.state = 'RESOLVED' then 'RESOLVED' else 'OPEN' end,
          updated_at = clock_timestamp()
        where (c.kind, c.title, c.summary, c.artifact_ref, c.payload, c.artifact_sha256)
          is distinct from (excluded.kind, excluded.title, excluded.summary, excluded.artifact_ref, excluded.payload, excluded.artifact_sha256)
          or c.state = 'WITHDRAWN'""",
        UUID.randomUUID(), owner, card.source(), card.externalId(), card.kind(), card.title().strip(),
        Objects.toString(card.summary(), ""), Objects.toString(card.artifactRef(), ""), card.artifactSha256(), payload(card));
  }

  /** The other system no longer waits for this decision. Resolved cards keep their state. */
  public void withdraw(long owner, String source, String externalId) {
    jdbc.update("update inbox_cards set state = 'WITHDRAWN', updated_at = clock_timestamp() "
        + "where owner_id = ? and source = ? and external_id = ? and state = 'OPEN'", owner, source, externalId);
  }

  public void withdrawIf(long owner, String source, Predicate<String> gone) {
    jdbc.queryForList("select external_id from inbox_cards where owner_id = ? and source = ? and state = 'OPEN'",
        String.class, owner, source).stream().filter(gone).forEach(id -> withdraw(owner, source, id));
  }

  private static String payload(NewCard card) {
    return card.payload() == null ? "{}" : card.payload().toString();
  }

  /** Checked before any SQL, so that a refused card leaves the caller's transaction usable. */
  static void validate(NewCard card) {
    boolean valid = card != null && card.source() != null && SOURCES.contains(card.source())
        && card.kind() != null && OUTCOMES.containsKey(card.kind())
        && card.externalId() != null && !card.externalId().isBlank() && card.externalId().length() <= 256
        && Normalizer.isNormalized(card.externalId(), Normalizer.Form.NFC)
        && card.title() != null && !card.title().isBlank() && card.title().strip().length() <= 300
        && (card.summary() == null || card.summary().length() <= 4000)
        && (card.artifactRef() == null || card.artifactRef().length() <= 512)
        && card.artifactSha256() != null && card.artifactSha256().matches("[0-9a-f]{64}")
        && (card.payload() == null || card.payload().isObject());
    // PostgreSQL stores no NUL character, in text or in JSON.
    if (!valid || (card.externalId() + card.title() + card.summary() + card.artifactRef()).indexOf('\0') >= 0
        || payload(card).contains("\\u0000")) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidInboxCard");
    if (payload(card).length() > 65_536) throw new InboxException(HttpStatus.PAYLOAD_TOO_LARGE, "InboxCardTooLarge");
    if (DomainIAlphaReviewCards.KIND.equals(card.kind())) {
      DomainIAlphaReviewCards.assertKeylessCustody(card.payload());
    }
    if (DomainIVSignoffCards.KIND.equals(card.kind())) {
      DomainIVSignoffCards.assertNdaPdkCustody(card.payload());
    }
    if (JobApplicationCards.KIND.equals(card.kind())) {
      JobApplicationCards.requireCard(card.payload());
    }
    if (ChoraMissingParamsCards.KIND.equals(card.kind())
        && card.payload() != null
        && !card.payload().isEmpty()) {
      ChoraMissingParamsCards.assertPayloadShape(card.payload());
    }
  }

  /** Cuts text of another system to what a card holds. */
  public static String fit(String text, int length) {
    String clean = Objects.toString(text, "").replace('\0', ' ').strip();
    if (clean.length() <= length) return clean;
    int end = Character.isHighSurrogate(clean.charAt(length - 2)) ? length - 2 : length - 1;
    return clean.substring(0, end) + "…";
  }
}
