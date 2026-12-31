package com.modulo.integrations.praxis;

/** May refuse a run before Praxis hears of it, by its key ({@code task:<list>:<identifier>:<random>}) and its enclave. */
public interface PraxisStartCheck {
  void check(long ownerId, String idempotencyKey, String enclave);
}
