package com.modulo.integrations.metron;

import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.ArgumentMatchers.*;
import static org.mockito.Mockito.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import com.modulo.integrations.mcp.McpClient;
import org.junit.jupiter.api.Test;
import org.springframework.web.server.ResponseStatusException;

class LedgerServiceTest {
  private final McpClient metron = mock(McpClient.class);
  private final LedgerService ledger = new LedgerService(metron, "owner");

  @Test void nobodyElseLearnsThatThereIsALedger() {
    for (String subject : new String[] {"somebody", "", null}) assertEquals("404 NOT_FOUND \"LedgerNotConfigured\"", refusal(ledger, subject));
    assertEquals(refusal(ledger, "somebody"), refusal(new LedgerService(null, ""), ""));
    verifyNoInteractions(metron);
  }

  @Test void aPartOfTheRowsIsNoResult() throws Exception {
    when(metron.call(any(), any())).thenReturn(new ObjectMapper().readTree(
        "{\"snapshot_id\":\"s\",\"recorded_at\":\"r\",\"rows\":[[\"2026-01\",\"EUR\",1,-1]],\"cut_off\":\"rows\"}"));
    assertEquals("503 SERVICE_UNAVAILABLE \"LedgerUnavailable\"", refusal(ledger, "owner"));
  }

  private static String refusal(LedgerService ledger, String subject) {
    return assertThrows(ResponseStatusException.class, () -> ledger.read(subject)).getMessage();
  }
}
