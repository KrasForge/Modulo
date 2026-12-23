package com.modulo.inbox;

import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.blueprint.approval.ApprovalService;
import com.modulo.blueprint.approval.ApprovalSigningService;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.text.Normalizer;
import java.time.Instant;
import java.time.format.DateTimeFormatterBuilder;
import java.util.*;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Typed cards of the reviewer inbox and the signed receipts of their resolution (MODULO-INV-02). */
@Service
public class InboxService {
  private static final Logger log = LoggerFactory.getLogger(InboxService.class);
  private static final Set<String> SOURCES = Set.of("noesis", "metron", "praxis", "morphe", "audit-core");
  private static final List<String> ANY = List.of("APPROVED", "REJECTED", "WAIVED");
  private static final List<String> WITH_MERGE = List.of("APPROVED", "REJECTED", "MERGED", "WAIVED");
  /** Every kind of card and the ways to resolve it. */
  static final Map<String, List<String>> OUTCOMES = Map.of(
      "entity_match", WITH_MERGE, "claim_conflict", WITH_MERGE, "circuit_tripped", ANY, "large_backfill", ANY,
      "protocol_promotion", ANY, "fab_release", ANY, "security_finding_triage", ANY);

  private final JdbcTemplate jdbc;
  private final ObjectMapper json;
  private final TransactionTemplate transaction;
  private final ApprovalSigningService signing;
  private final Map<String, ArtifactSource> upstreams;

  public InboxService(JdbcTemplate jdbc, ObjectMapper json, PlatformTransactionManager manager,
      ApprovalSigningService signing, List<ArtifactSource> upstreams) {
    this.jdbc = jdbc;
    this.json = json;
    this.transaction = new TransactionTemplate(manager);
    this.signing = signing;
    this.upstreams = upstreams.stream().collect(Collectors.toMap(ArtifactSource::source, Function.identity()));
  }

  public record NewCard(String source, String externalId, String kind, String title, String summary,
      String artifactRef, String artifactSha256, JsonNode payload) {}

  public record Resolution(String outcome, String artifactSha256, String rationale) {}

  public record Receipt(UUID id, UUID cardId, long cardRevision, String outcome, String rationale,
      String artifactSha256, String artifactChecked, JsonNode envelope, Instant createdAt) {}

  /**
   * Creates the card or takes over its new state. The same content changes nothing; a new digest
   * is a new revision and opens a resolved card again, because nobody has decided about that one.
   */
  public InboxCard put(long owner, NewCard card) {
    validate(card);
    String payload = card.payload() == null ? "{}" : card.payload().toString();
    if (payload.length() > 65_536) throw new InboxException(HttpStatus.PAYLOAD_TOO_LARGE, "InboxCardTooLarge");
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
        Objects.toString(card.summary(), ""), Objects.toString(card.artifactRef(), ""), card.artifactSha256(), payload);
    return jdbc.queryForObject("select * from inbox_cards where owner_id = ? and source = ? and external_id = ?",
        this::card, owner, card.source(), card.externalId());
  }

  /** The other system no longer waits for this decision. Resolved cards keep their state. */
  public void withdraw(long owner, String source, String externalId) {
    jdbc.update("update inbox_cards set state = 'WITHDRAWN', updated_at = clock_timestamp() "
        + "where owner_id = ? and source = ? and external_id = ? and state = 'OPEN'", owner, source, externalId);
  }

  /** Newest first; {@code before} is the last card of the previous page. */
  public List<InboxCard> list(long owner, String state, UUID before, int limit) {
    return jdbc.query("""
        select c.* from inbox_cards c left join inbox_cards b on b.id = ? and b.owner_id = c.owner_id
        where c.owner_id = ? and c.state = ? and (b.id is null or (c.updated_at, c.id) < (b.updated_at, b.id))
        order by c.updated_at desc, c.id desc limit ?""",
        this::card, before, owner, state, Math.clamp(limit, 1, 100));
  }

  public InboxCard get(long owner, UUID id) {
    return find(owner, id, "");
  }

  public List<Receipt> receipts(long owner, UUID id) {
    get(owner, id);
    return jdbc.query("select * from inbox_receipts where owner_id = ? and card_id = ? order by card_revision desc",
        this::receipt, owner, id);
  }

  /**
   * Signs the reviewer's decision about the artifact they saw. Fails with {@code ArtifactDrift}
   * when the card, or the system behind it, holds anything else by now, and with 503 when that
   * system cannot be asked. Repeating a resolution returns its receipt.
   */
  public Receipt resolve(long owner, String actor, UUID id, Resolution wanted) {
    String rationale = wanted.rationale() == null ? "" : Normalizer.normalize(wanted.rationale(), Normalizer.Form.NFC).strip();
    if (rationale.isEmpty() || rationale.length() > 2000) throw new InboxException(HttpStatus.BAD_REQUEST, "RationaleRequired");
    if (wanted.artifactSha256() == null) throw new InboxException(HttpStatus.BAD_REQUEST, "ArtifactDigestRequired");
    InboxCard seen = get(owner, id);
    if (!OUTCOMES.get(seen.kind()).contains(Objects.toString(wanted.outcome(), ""))) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidOutcome");
    var earlier = replay(owner, seen, wanted, rationale);
    if (earlier.isPresent()) return earlier.get();
    requireSame(seen, wanted.artifactSha256());
    if (!signing.configured()) throw new InboxException(HttpStatus.SERVICE_UNAVAILABLE, "SigningNotConfigured");
    // Outside the transaction: the other system may take seconds, and must not hold the row lock.
    boolean asked = askUpstream(seen);
    return transaction.execute(status -> {
      InboxCard card = find(owner, id, " for update");
      var concurrent = replay(owner, card, wanted, rationale);
      if (concurrent.isPresent()) return concurrent.get();
      requireSame(card, wanted.artifactSha256());
      if (card.revision() != seen.revision()) throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
      UUID receipt = UUID.randomUUID();
      String checked = asked ? "upstream" : "card";
      var envelope = signing.signStatement(statement(receipt, card, actor, wanted.outcome(), rationale, checked));
      jdbc.update("insert into inbox_receipts (id, owner_id, card_id, card_revision, outcome, rationale, artifact_sha256, artifact_checked, envelope) "
          + "values (?, ?, ?, ?, ?, ?, ?, ?, ?::jsonb)", receipt, owner, id, card.revision(), wanted.outcome(), rationale,
          card.artifactSha256(), checked, write(envelope));
      jdbc.update("update inbox_cards set state = 'RESOLVED', updated_at = clock_timestamp() where id = ? and owner_id = ?", id, owner);
      return receiptOf(owner, id, card.revision()).orElseThrow();
    });
  }

  private Optional<Receipt> replay(long owner, InboxCard card, Resolution wanted, String rationale) {
    if (card.state().equals("OPEN")) return Optional.empty();
    if (card.state().equals("WITHDRAWN")) throw new InboxException(HttpStatus.CONFLICT, "CardWithdrawn");
    var receipt = receiptOf(owner, card.id(), card.revision()).orElseThrow();
    if (receipt.outcome().equals(wanted.outcome()) && receipt.artifactSha256().equals(wanted.artifactSha256())
        && receipt.rationale().equals(rationale)) return Optional.of(receipt);
    throw new InboxException(HttpStatus.CONFLICT, "CardAlreadyResolved");
  }

  private static void requireSame(InboxCard card, String sha256) {
    if (!card.artifactSha256().equals(sha256)) throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
  }

  private boolean askUpstream(InboxCard card) {
    ArtifactSource upstream = upstreams.get(card.source());
    if (upstream == null) return false;
    Optional<String> current;
    try {
      current = upstream.currentSha256(card);
    } catch (RuntimeException unreachable) {
      log.warn("Card {} not resolved, {} could not confirm its artifact: {}", card.id(), card.source(), unreachable.toString());
      throw new InboxException(HttpStatus.SERVICE_UNAVAILABLE, "ArtifactUnverifiable");
    }
    if (current.isEmpty() || !current.get().equals(card.artifactSha256())) throw new InboxException(HttpStatus.CONFLICT, "ArtifactDrift");
    return true;
  }

  /** The statement format of all approval decisions, so the existing offline verifier reads it. */
  private static Map<String, String> statement(UUID receipt, InboxCard card, String actor, String outcome, String rationale, String checked) {
    var fields = new LinkedHashMap<String, String>();
    fields.put("decisionId", receipt.toString());
    fields.put("requestId", card.id().toString());
    fields.put("requestRevision", Long.toString(card.revision()));
    fields.put("runId", card.source());
    fields.put("runAttempt", card.externalId());
    fields.put("nodeId", "inbox:" + card.kind());
    fields.put("blueprintDigest", ApprovalService.hash("inbox-card:" + card.source() + ":" + card.externalId()));
    fields.put("evidenceDigest", card.artifactSha256());
    fields.put("policyDigest", ApprovalService.hash("inbox-policy:" + card.kind()));
    fields.put("nonceDigest", ApprovalService.hash(UUID.randomUUID().toString()));
    fields.put("checkpoint", "artifact-checked:" + checked);
    fields.put("actor", actor);
    fields.put("outcome", outcome);
    fields.put("comment", rationale);
    fields.put("commentDigest", ApprovalService.hash(rationale));
    fields.put("decidedAt", new DateTimeFormatterBuilder().appendInstant(3).toFormatter().format(Instant.now()));
    fields.put("idempotencyKey", "inbox-" + card.id() + "-" + card.revision());
    return fields;
  }

  private static void validate(NewCard card) {
    boolean valid = card != null && card.source() != null && SOURCES.contains(card.source())
        && card.kind() != null && OUTCOMES.containsKey(card.kind())
        && card.externalId() != null && !card.externalId().isBlank() && card.externalId().length() <= 256
        && Normalizer.isNormalized(card.externalId(), Normalizer.Form.NFC)
        && card.title() != null && !card.title().isBlank() && card.title().strip().length() <= 300
        && (card.summary() == null || card.summary().length() <= 4000)
        && (card.artifactRef() == null || card.artifactRef().length() <= 512)
        && card.artifactSha256() != null && card.artifactSha256().matches("[0-9a-f]{64}")
        && (card.payload() == null || card.payload().isObject());
    if (!valid) throw new InboxException(HttpStatus.BAD_REQUEST, "InvalidInboxCard");
  }

  private InboxCard find(long owner, UUID id, String lock) {
    return jdbc.query("select * from inbox_cards where owner_id = ? and id = ?" + lock, this::card, owner, id)
        .stream().findFirst().orElseThrow(() -> new InboxException(HttpStatus.NOT_FOUND, "CardNotFound"));
  }

  private Optional<Receipt> receiptOf(long owner, UUID card, long revision) {
    return jdbc.query("select * from inbox_receipts where owner_id = ? and card_id = ? and card_revision = ?",
        this::receipt, owner, card, revision).stream().findFirst();
  }

  private InboxCard card(ResultSet row, int index) throws SQLException {
    return new InboxCard(row.getObject("id", UUID.class), row.getLong("owner_id"), row.getString("source"),
        row.getString("external_id"), row.getString("kind"), row.getString("title"), row.getString("summary"),
        row.getString("artifact_ref"), row.getString("artifact_sha256"), read(row.getString("payload")),
        row.getLong("revision"), row.getString("state"), row.getTimestamp("created_at").toInstant(),
        row.getTimestamp("updated_at").toInstant());
  }

  private Receipt receipt(ResultSet row, int index) throws SQLException {
    return new Receipt(row.getObject("id", UUID.class), row.getObject("card_id", UUID.class), row.getLong("card_revision"),
        row.getString("outcome"), row.getString("rationale"), row.getString("artifact_sha256"),
        row.getString("artifact_checked"), read(row.getString("envelope")), row.getTimestamp("created_at").toInstant());
  }

  private JsonNode read(String text) {
    try {
      return json.readTree(text);
    } catch (JsonProcessingException corrupt) {
      throw new IllegalStateException(corrupt);
    }
  }

  private String write(Object value) {
    try {
      return json.writeValueAsString(value);
    } catch (JsonProcessingException impossible) {
      throw new IllegalStateException(impossible);
    }
  }
}
