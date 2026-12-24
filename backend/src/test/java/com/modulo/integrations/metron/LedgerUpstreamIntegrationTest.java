package com.modulo.integrations.metron;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.metron.LedgerService.*;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;

/** A ledger with invented bookings in a real Metron. Run by {@code scripts/inbox-upstreams-it.sh}. */
@EnabledIfEnvironmentVariable(named = "INBOX_IT_LEDGER_URL", matches = ".+")
class LedgerUpstreamIntegrationTest {
  @Test void theLedgerIsAddedUpInMetron() {
    var ledger = new LedgerService(new ObjectMapper(), "owner", System.getenv("INBOX_IT_LEDGER_URL"), System.getenv("INBOX_IT_TOKEN_FILE"), "", "", "", "")
        .read("owner");
    assertEquals(List.of(new Month("2026-02", "EUR", 0, -3000), new Month("2026-01", "EUR", 250000, -123456)), ledger.months());
    assertEquals(List.of(new Counterparty("Miete", "EUR", -123456, 1), new Counterparty("Laden", "EUR", -3000, 2)), ledger.counterparties());
    assertEquals(4, ledger.recent().size());
    var last = ledger.recent().get(0);
    assertEquals("2026-02-06 Laden -990", last.bookedOn() + " " + last.counterparty() + " " + last.amount());
    assertEquals(4, last.account().length());
    assertFalse(ledger.snapshotId().isEmpty());
  }
}
