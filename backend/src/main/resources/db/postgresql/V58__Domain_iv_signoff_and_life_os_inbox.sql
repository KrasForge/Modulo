-- ADR-0018 (MORPHE-117) & ADR-0019 (MODULO-201/208): allow domain_iv_signoff,
-- enclave_purge_order, and oikos_rollout_gate Inbox cards.
alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'workflow_gate', 'run_failed', 'agent_proposal', 'layout_review', 'simulation_card', 'operational_alert',
  'wiki_sync', 'agent_anomaly', 'domain_i_alpha_review', 'domain_iv_signoff', 'enclave_purge_order',
  'oikos_rollout_gate'));
