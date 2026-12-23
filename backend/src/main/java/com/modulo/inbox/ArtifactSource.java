package com.modulo.inbox;

import java.util.Optional;

/** Asks the system a card came from what it holds now, right before the card is resolved. */
public interface ArtifactSource {
  /** {@code inbox_cards.source} of the cards this answers for. */
  String source();

  /**
   * SHA-256 (lower-case hex) of the artifact as it is now, or empty when it no longer exists.
   * An exception means "unknown", which stops the resolution.
   */
  Optional<String> currentSha256(InboxCard card);
}
