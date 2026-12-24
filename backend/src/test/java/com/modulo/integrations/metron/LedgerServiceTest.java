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
  private final LedgerService ledger = new LedgerService(metron, "owner", "training_load");

  @Test void nobodyElseLearnsThatThereIsALedger() {
    for (String subject : new String[] {"somebody", "", null}) assertEquals("404 NOT_FOUND \"LedgerNotConfigured\"", refusal(ledger, subject));
    assertEquals(refusal(ledger, "somebody"), refusal(new LedgerService(null, "", ""), ""));
    verifyNoInteractions(metron);
  }

  @Test void aPartOfTheRowsIsNoResult() throws Exception {
    when(metron.call(any(), any())).thenReturn(new ObjectMapper().readTree(
        "{\"snapshot_id\":\"s\",\"recorded_at\":\"r\",\"rows\":[[\"2026-01\",\"EUR\",1,-1]],\"cut_off\":\"rows\"}"));
    assertEquals("503 SERVICE_UNAVAILABLE \"LedgerUnavailable\"", refusal(ledger, "owner"));
  }

  @Test void theAgeOfEachTableIsAStateOfItsOwn() throws Exception {
    var json = new ObjectMapper();
    when(metron.call("list_assets_and_lineage", java.util.Map.of("asset", "personal_ledger"))).thenReturn(json.readTree(
        "{\"assets\":[{\"asset\":\"personal_ledger\",\"current\":{\"snapshot_id\":\"s\",\"recorded_at\":\"r\",\"rows\":3},\"freshness\":{\"max_lag_seconds\":60,\"lag_seconds\":61.5,\"fresh\":false}}]}"));
    when(metron.call("list_assets_and_lineage", java.util.Map.of("asset", "training_load"))).thenThrow(new IllegalStateException("gone"))
        .thenReturn(json.readTree("{\"assets\":[{\"asset\":\"training_load\",\"current\":null}]}"));
    var ages = ledger.ages("owner");
    assertEquals(new LedgerService.Age("finance", "personal_ledger", "stale", "s", "r", 61L, 60L), ages.get(0));
    assertEquals("down", ages.get(1).state());
    assertEquals("none", ledger.ages("owner").get(1).state());
    assertEquals(1, new LedgerService(metron, "owner", "").ages("owner").size());
    assertThrows(ResponseStatusException.class, () -> ledger.ages("somebody"));
    assertThrows(IllegalStateException.class, () -> new LedgerService(metron, "owner", "a; drop"));
  }

  @Test void theTrainingLoadIsReadFromItsTable() throws Exception {
    when(metron.call(eq("query_published_vintage"), any())).thenReturn(new ObjectMapper().readTree(
        "{\"snapshot_id\":\"s\",\"recorded_at\":\"r\",\"rows\":[[\"2026-01-01\",210,180.5]],\"cut_off\":null}"));
    assertEquals(new LedgerService.TrainingLoad("s", "r", java.util.List.of(new LedgerService.Load("2026-01-01", 210, 180.5))), ledger.trainingLoad("owner"));
    assertEquals("404 NOT_FOUND \"TrainingNotConfigured\"",
        assertThrows(ResponseStatusException.class, () -> new LedgerService(metron, "owner", "").trainingLoad("owner")).getMessage());
  }

  private static String refusal(LedgerService ledger, String subject) {
    return assertThrows(ResponseStatusException.class, () -> ledger.read(subject)).getMessage();
  }
}
