package com.modulo.inbox;

import com.modulo.inbox.InboxService.Receipt;
import java.util.List;
import java.util.Map;
import java.util.UUID;
import java.util.function.Function;
import java.util.stream.Collectors;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.annotation.Lazy;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/** Hands signed decisions to the systems that wait for them, until each has taken or refused its own. */
@Component
public class InboxDeliveries {
  private static final Logger log = LoggerFactory.getLogger(InboxDeliveries.class);
  /** Longer than any connector waits for an answer, so that two attempts never overlap. */
  private static final int LEASE_SECONDS = 180;
  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final InboxService inbox;
  private final Map<String, InboxConnector> connectors;

  public InboxDeliveries(JdbcTemplate jdbc, PlatformTransactionManager manager, @Lazy InboxService inbox, List<InboxConnector> connectors) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(manager);
    this.inbox = inbox;
    this.connectors = connectors.stream().collect(Collectors.toMap(InboxConnector::source, Function.identity()));
  }

  @Scheduled(fixedDelayString = "${modulo.inbox.delivery-delay-ms:5000}")
  public void deliverDue() {
    jdbc.queryForList("select receipt_id from inbox_deliveries where state = 'PENDING' and next_attempt_at <= clock_timestamp() "
        + "order by next_attempt_at limit 20", UUID.class).forEach(this::deliver);
  }

  /** One attempt, unless another one is under way or it is settled already. */
  public void deliver(UUID receiptId) {
    var claimed = jdbc.queryForList("update inbox_deliveries set attempts = attempts + 1, "
        + "next_attempt_at = clock_timestamp() + ? * interval '1 second' "
        + "where receipt_id = ? and state = 'PENDING' and next_attempt_at <= clock_timestamp() returning owner_id",
        Long.class, LEASE_SECONDS, receiptId);
    if (claimed.isEmpty()) return;
    long owner = claimed.getFirst();
    Receipt receipt = inbox.receipt(owner, receiptId);
    InboxCard card = inbox.get(owner, receipt.cardId());
    try {
      connectors.get(card.source()).deliver(card, receipt);
      jdbc.update("update inbox_deliveries set state = 'DELIVERED', last_error = null, updated_at = clock_timestamp() where receipt_id = ?", receiptId);
    } catch (InboxConnector.Refused refused) {
      log.warn("{} refused the decision {}: {}", card.source(), receiptId, refused.getMessage());
      transaction.executeWithoutResult(status -> {
        jdbc.update("update inbox_deliveries set state = 'REFUSED', last_error = ?, updated_at = clock_timestamp() where receipt_id = ?",
            InboxCards.fit(refused.getMessage(), 300), receiptId);
        // The decision had no effect, so the question is open again, as a new revision.
        jdbc.update("update inbox_cards set state = 'OPEN', revision = revision + 1, updated_at = clock_timestamp() "
            + "where id = ? and owner_id = ? and state = 'RESOLVED' and revision = ?", card.id(), owner, receipt.cardRevision());
      });
    } catch (RuntimeException unavailable) {
      log.warn("Decision {} not yet delivered to {}: {}", receiptId, card.source(), unavailable.toString());
      jdbc.update("update inbox_deliveries set last_error = ?, updated_at = clock_timestamp(), "
          + "next_attempt_at = clock_timestamp() + least(300, power(2, least(9, attempts))) * interval '1 second' where receipt_id = ?",
          InboxCards.fit(unavailable.getMessage(), 300), receiptId);
    }
  }
}
