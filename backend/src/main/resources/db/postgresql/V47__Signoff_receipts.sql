-- Every decision in the inbox gets a receipt (#69): proposals of agents and layout reviews, which Modulo keeps as
-- plugin state, have a card once they are decided. Receipts from now on are modulo.signoff-v1; older ones stay.
alter table inbox_cards drop constraint inbox_cards_source_check;
alter table inbox_cards add constraint inbox_cards_source_check check (source in ('noesis', 'metron', 'praxis', 'morphe',
  'audit-core', 'modulo', 'chora', 'alertmanager'));
alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'workflow_gate', 'run_failed', 'agent_proposal', 'layout_review', 'simulation_card', 'operational_alert'));
