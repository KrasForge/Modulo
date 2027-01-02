package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;

/** Called once a submitted Praxis process has reached a terminal state. */
@FunctionalInterface
public interface PraxisFinishHook {
  /** The process {@code completed}. */
  void onFinished(long ownerId, String processId, JsonNode process);

  /** The process ended as {@code failed} or {@code cancelled}. A retry can still start it again. */
  default void onFailed(long ownerId, String processId, JsonNode process) {}
}
