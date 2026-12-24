-- Typed reviewer inbox cards and signed receipts (#41, MODULO-INV-02).
-- A card describes one decision another system waits for. artifact_sha256 is the digest of exactly
-- what the reviewer decides about; a new digest is a new revision of the card. A receipt pins the
-- revision and digest that were on the screen, and is never changed afterwards.
create table inbox_cards (
  id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  source varchar(32) not null check (source in ('noesis', 'metron', 'praxis', 'morphe', 'audit-core')),
  external_id varchar(256) not null,
  kind varchar(32) not null check (kind in ('entity_match', 'claim_conflict', 'circuit_tripped',
    'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage')),
  title varchar(300) not null,
  summary varchar(4000) not null default '',
  artifact_ref varchar(512) not null default '',
  artifact_sha256 char(64) not null check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  payload jsonb not null default '{}',
  revision bigint not null default 1,
  state varchar(16) not null default 'OPEN' check (state in ('OPEN', 'RESOLVED', 'WITHDRAWN')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (owner_id, source, external_id),
  unique (id, owner_id)
);
create index inbox_cards_list on inbox_cards (owner_id, state, updated_at desc, id);

create table inbox_receipts (
  id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  card_id uuid not null,
  card_revision bigint not null,
  outcome varchar(16) not null check (outcome in ('APPROVED', 'REJECTED', 'MERGED', 'WAIVED')),
  rationale varchar(2000) not null check (btrim(rationale) <> ''),
  artifact_sha256 char(64) not null check (artifact_sha256 ~ '^[0-9a-f]{64}$'),
  artifact_checked varchar(16) not null check (artifact_checked in ('card', 'upstream')),
  envelope jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  unique (card_id, card_revision),
  foreign key (card_id, owner_id) references inbox_cards(id, owner_id) on delete cascade
);

create function refuse_inbox_receipt_change() returns trigger language plpgsql as $$
begin
  raise exception 'inbox receipts are immutable';
end $$;
create trigger inbox_receipts_immutable before update on inbox_receipts
  for each row execute function refuse_inbox_receipt_change();

do $$
declare
  t text;
begin
  foreach t in array array['inbox_cards', 'inbox_receipts'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %s using ((select application.is_system()) or owner_id = (select application.current_owner_id()))', t);
  end loop;
end $$;
