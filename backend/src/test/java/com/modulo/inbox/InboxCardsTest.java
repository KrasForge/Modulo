package com.modulo.inbox;

import static org.junit.jupiter.api.Assertions.*;

import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.List;
import org.junit.jupiter.api.Test;

/** Unit tests for {@link InboxCards} kind registration and Flyway V56 schema alignment. */
class InboxCardsTest {

  private final ObjectMapper json = new ObjectMapper();

  @Test
  void acceptsAgentAnomalyInboxCardWithExpectedTriageOutcomes() throws Exception {
    assertTrue(InboxCards.OUTCOMES.containsKey("agent_anomaly"));
    assertEquals(List.of("APPROVED", "REJECTED", "WAIVED"), InboxCards.OUTCOMES.get("agent_anomaly"));

    var payload = json.readTree("""
        {
          "schema": "aristoteles.agent-anomaly-v1",
          "process_id": "proc_01JFX9TEST",
          "trace_id": "4bf92f3577b34da6a3ce929d0e0e4736",
          "profile": "epistemic-researcher",
          "cost_usd": 1.24,
          "median_cost_usd": 0.42,
          "duplicate_failing_calls": 2,
          "scrubber_redactions": 1,
          "unrecovered_tool_errors": 1
        }
        """);

    var card = new InboxCards.NewCard(
        "praxis",
        "anomaly:proc_01JFX9TEST",
        "agent_anomaly",
        "Agent trajectory anomaly on proc_01JFX9TEST",
        "Cost exceeded 2x median and Scrubber redacted 1 secret.",
        "praxis://runs/proc_01JFX9TEST/traces.parquet",
        "a".repeat(64),
        payload);

    assertDoesNotThrow(() -> InboxCards.validate(card));
  }

  @Test
  void acceptsDomainIAlphaReviewInboxCardWithYesNoOutcomes() throws Exception {
    assertTrue(InboxCards.OUTCOMES.containsKey("domain_i_alpha_review"));
    assertEquals(List.of("APPROVED", "REJECTED"), InboxCards.OUTCOMES.get("domain_i_alpha_review"));

    var payload = json.readTree("""
        {
          "schema": "aristoteles.mev.alpha_review/v1",
          "specId": "alpha-base-lt03-20261225-01",
          "alphaSpecSha256": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
        }
        """);

    var card = new InboxCards.NewCard(
        "praxis",
        "alpha-base-lt03-20261225-01",
        "domain_i_alpha_review",
        "Domain I Alpha Promotion: LT-03",
        "Net EV positive under +1tx slip and P75 bribe haircut.",
        "mev/alpha-base-lt03-20261225-01/mev.alpha_spec-v1.json",
        "a".repeat(64),
        payload);

    assertDoesNotThrow(() -> InboxCards.validate(card));
  }

  @Test
  void acceptsDomainIVSignoffAndLifeOsInboxCards() throws Exception {
    assertTrue(InboxCards.OUTCOMES.containsKey("domain_iv_signoff"));
    assertEquals(List.of("APPROVED", "REJECTED"), InboxCards.OUTCOMES.get("domain_iv_signoff"));
    assertTrue(InboxCards.OUTCOMES.containsKey("enclave_purge_order"));
    assertTrue(InboxCards.OUTCOMES.containsKey("oikos_rollout_gate"));

    var payload = json.readTree("""
        {
          "schema": "aristoteles.morphe.signoff_receipt-v1",
          "capsule_id": "hw_changes/2026-12-dma-iommu-v2",
          "custody_mode": "open_pdk_local"
        }
        """);

    var card = new InboxCards.NewCard(
        "morphe",
        "hw_changes/2026-12-dma-iommu-v2",
        "domain_iv_signoff",
        "Domain IV Tier 3 Hardware Sign-Off",
        "STA setup +0.18ns, DRC 0, LVS 0.",
        "modulo://approvals/hw-2026-0094",
        "b".repeat(64),
        payload);

    assertDoesNotThrow(() -> InboxCards.validate(card));
  }

  @Test
  void acceptsChoraMissingParamsInboxCardWithYesNoOutcomes() throws Exception {
    assertTrue(InboxCards.OUTCOMES.containsKey("chora_missing_params"));
    assertEquals(List.of("APPROVED", "REJECTED"), InboxCards.OUTCOMES.get("chora_missing_params"));

    var payload = json.readTree("""
        {
          "schema": "chora.needs_parameters-v1",
          "model_id": "praxis_worktree_flock_contention",
          "allow_caller_assumed": false,
          "missing_parameters": [
            { "key": "flock_timeout_ms", "type": "u64", "status": "unbound" }
          ]
        }
        """);

    var card = new InboxCards.NewCard(
        "chora",
        "chora:params:praxis_worktree_flock_contention",
        "chora_missing_params",
        "Chora Missing Parameters: praxis_worktree_flock_contention",
        "Bind flock_timeout_ms with explicit source_kind provenance.",
        "chora://models/praxis_worktree_flock_contention/needs-parameters",
        "c".repeat(64),
        payload);

    assertDoesNotThrow(() -> InboxCards.validate(card));
  }

  @Test
  void theMigrationsAllowEveryRegisteredInboxCardKind() throws Exception {
    Path migration = Path.of("src/main/resources/db/postgresql/V59__Chora_missing_params_inbox_kind.sql");
    if (!Files.exists(migration)) {
      migration = Path.of("backend/src/main/resources/db/postgresql/V59__Chora_missing_params_inbox_kind.sql");
    }
    assertTrue(Files.exists(migration), "Missing V59 Flyway migration: " + migration);
    String sql = Files.readString(migration, StandardCharsets.UTF_8);
    assertTrue(sql.contains("'chora_missing_params'"), "V59 migration must allow chora_missing_params kind");
    assertTrue(sql.contains("'domain_iv_signoff'"), "V59 migration must retain domain_iv_signoff kind");
    assertTrue(sql.contains("'enclave_purge_order'"), "V59 migration must retain enclave_purge_order kind");
    assertTrue(sql.contains("'oikos_rollout_gate'"), "V59 migration must retain oikos_rollout_gate kind");
    assertTrue(sql.contains("'domain_i_alpha_review'"), "V59 migration must retain domain_i_alpha_review kind");
    assertTrue(sql.contains("'agent_anomaly'"), "V59 migration must retain agent_anomaly kind");
    // The last migration that lists the kinds decides.
    String last = Files.readString(migration.resolveSibling("V62__Career_applications.sql"), StandardCharsets.UTF_8);
    for (String kind : InboxCards.OUTCOMES.keySet()) {
      assertTrue(last.contains("'" + kind + "'"), "V62 migration dropped kind: " + kind);
    }
  }
}
