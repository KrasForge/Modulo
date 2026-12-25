-- Domain I v3.0 (MEV-112): allow domain_i_alpha_review Inbox cards for keyless alpha-promotion review and air-gap export sign-off.
alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'workflow_gate', 'run_failed', 'agent_proposal', 'layout_review', 'simulation_card', 'operational_alert',
  'wiki_sync', 'agent_anomaly', 'domain_i_alpha_review'));
