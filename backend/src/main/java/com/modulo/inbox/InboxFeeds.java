package com.modulo.inbox;

import com.modulo.user.User;
import com.modulo.user.UserRepository;
import java.util.List;
import java.util.Optional;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;

/**
 * Reads the queues of Noesis, Metron and Alertmanager for the one account that is named as their reviewer. These
 * queues belong to the whole installation, and Modulo answers them with its own credentials.
 */
@Component
public class InboxFeeds {
  private static final Logger log = LoggerFactory.getLogger(InboxFeeds.class);
  private static final int MOST_PAGES = 50;
  private final JdbcTemplate jdbc;
  private final TransactionTemplate transaction;
  private final InboxCards cards;
  private final List<InboxConnector> connectors;
  private final UserRepository users;
  private final String reviewerSubject;

  public InboxFeeds(JdbcTemplate jdbc, PlatformTransactionManager manager, InboxCards cards, List<InboxConnector> connectors,
      UserRepository users, @Value("${modulo.inbox.reviewer-subject:}") String reviewerSubject) {
    this.jdbc = jdbc;
    this.transaction = new TransactionTemplate(manager);
    this.cards = cards;
    this.connectors = connectors;
    this.users = users;
    this.reviewerSubject = reviewerSubject.strip();
  }

  @Scheduled(fixedDelayString = "${modulo.inbox.poll-delay-ms:15000}")
  public void poll() {
    if (connectors.stream().noneMatch(InboxConnector::polled)) return;
    reviewer().ifPresent(owner -> connectors.stream().filter(InboxConnector::polled).forEach(connector -> read(owner, connector)));
  }

  /** The one account that sees what Modulo reads from Noesis and Metron with its own credentials. */
  public Optional<Long> reviewer() {
    return reviewerSubject.isEmpty() ? Optional.empty() : users.findByOidcSubject(reviewerSubject).map(User::getId);
  }

  void read(long owner, InboxConnector connector) {
    jdbc.update("insert into inbox_feeds (owner_id, source) values (?, ?) on conflict do nothing", owner, connector.source());
    try {
      for (int page = 0; page < MOST_PAGES; page++) {
        if (!step(owner, connector)) return;
      }
    } catch (RuntimeException unavailable) {
      log.warn("Inbox feed of {} not read: {}", connector.source(), unavailable.toString());
      jdbc.update("update inbox_feeds set last_error = ?, updated_at = clock_timestamp() where owner_id = ? and source = ?",
          InboxCards.fit(unavailable.toString(), 300), owner, connector.source());
    }
  }

  private boolean step(long owner, InboxConnector connector) {
    long cursor = jdbc.queryForObject("select cursor from inbox_feeds where owner_id = ? and source = ?", Long.class, owner, connector.source());
    var page = connector.poll(cursor);
    return Boolean.TRUE.equals(transaction.execute(status -> {
      // Another backend may have read the same page meanwhile; then its result stands.
      if (jdbc.update("update inbox_feeds set cursor = ?, last_error = null, updated_at = clock_timestamp() "
          + "where owner_id = ? and source = ? and cursor = ?", page.cursor(), owner, connector.source(), cursor) == 0) return false;
      for (var card : page.open()) {
        try {
          cards.put(owner, card);
        } catch (InboxException unusable) {
          log.warn("Card {} of {} left out: {}", card.externalId(), card.source(), unusable.getReason());
        }
      }
      cards.withdrawIf(owner, connector.source(), page.gone());
      return page.more();
    }));
  }
}
