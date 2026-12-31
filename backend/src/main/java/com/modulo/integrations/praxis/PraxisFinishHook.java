package com.modulo.integrations.praxis;

import com.fasterxml.jackson.databind.JsonNode;

/** Called once a submitted Praxis process has reached the {@code completed} terminal state. */
@FunctionalInterface
public interface PraxisFinishHook {
  void onFinished(long ownerId, String processId, JsonNode process);
}
