-- ADR-009 (MODULO-214): allow batch wiki_sync approval cards from Noesis KB wiki compilation.
alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'workflow_gate', 'run_failed', 'agent_proposal', 'layout_review', 'simulation_card', 'operational_alert',
  'wiki_sync'));
