package com.modulo.inbox;

import com.modulo.inbox.InboxCards.NewCard;
import java.util.List;
import java.util.Optional;
import java.util.function.Predicate;

/** The system a kind of card comes from: what waits there, what it holds now, and how it takes a decision. */
public interface InboxConnector {
  /** {@code inbox_cards.source} of its cards. */
  String source();

  /**
   * The card as that system would offer it now, or empty when it no longer waits for a decision.
   * An exception means "unknown", which stops the resolution.
   */
  Optional<NewCard> current(InboxCard card);

  /** Whether this outcome changes anything there. A waived card, for example, usually just stays undecided. */
  boolean takes(String kind, String outcome);

  /**
   * Hands over a decision. It may be called again for the same receipt after a lost answer, and must
   * then not decide twice. Throws {@link Refused} if asking again is pointless; anything else is retried.
   */
  void deliver(InboxCard card, InboxService.Receipt receipt);

  /** The run in Praxis that asked, or null. It lets Praxis stop a chain of runs that start each other. */
  default String cause(InboxCard card) {
    return null;
  }

  /** Whether {@link #poll} is to be called. */
  default boolean polled() {
    return false;
  }

  /** What changed since {@code cursor}. */
  default Page poll(long cursor) {
    throw new UnsupportedOperationException();
  }

  /** {@code gone}: which cards, by external id, no longer wait. {@code more}: another page is ready. */
  record Page(List<NewCard> open, Predicate<String> gone, long cursor, boolean more) {}

  class Refused extends RuntimeException {
    public Refused(String reason) {
      super(reason);
    }
  }
}
