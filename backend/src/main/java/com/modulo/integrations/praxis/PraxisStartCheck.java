package com.modulo.integrations.praxis;

/** May refuse a run before Praxis hears of it, by its key ({@code task:<list>:<identifier>:<random>}) its enclave and its executor. */
public interface PraxisStartCheck {
  void check(long ownerId, String idempotencyKey, String enclave, String executor);
}
