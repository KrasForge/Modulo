-- Firing alerts of Alertmanager as inbox cards.

alter table inbox_cards drop constraint inbox_cards_source_check;
alter table inbox_cards add constraint inbox_cards_source_check check (source in ('noesis', 'metron', 'praxis', 'morphe',
  'audit-core', 'alertmanager'));

alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'operational_alert'));
