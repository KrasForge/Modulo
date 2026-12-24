-- Inbox cards from Praxis, Noesis and Metron, and the way back for decisions (#42).

alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release'));

-- How far the change feed of another system was read. The cards of a page and its cursor are
-- written in one transaction, so a restart neither loses nor repeats a card.
create table inbox_feeds (
  owner_id bigint not null references users(id) on delete cascade,
  source varchar(32) not null,
  cursor bigint not null default 0,
  last_error varchar(300),
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, source)
);

-- Written together with the receipt, so a decision that was signed is also delivered.
create table inbox_deliveries (
  receipt_id uuid primary key references inbox_receipts(id) on delete cascade,
  owner_id bigint not null references users(id) on delete cascade,
  state varchar(16) not null default 'PENDING' check (state in ('PENDING', 'DELIVERED', 'REFUSED')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default clock_timestamp(),
  last_error varchar(300),
  updated_at timestamptz not null default clock_timestamp()
);
create index inbox_deliveries_due on inbox_deliveries (next_attempt_at) where state = 'PENDING';

do $$
declare
  t text;
begin
  foreach t in array array['inbox_feeds', 'inbox_deliveries'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %s using ((select application.is_system()) or owner_id = (select application.current_owner_id()))', t);
  end loop;
end $$;
