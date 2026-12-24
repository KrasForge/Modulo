-- What happened here and may start work in Praxis (#68). A row is written in the transaction of the
-- record it is about, so there is never one without the other. The envelope is signed at that moment
-- and never changes; Praxis knows it again by event_id, so it is safe to send it twice.
create table domain_events (
  id bigserial primary key,
  owner_id bigint not null references users(id) on delete cascade,
  event_id varchar(200) not null,
  type varchar(100) not null,
  envelope jsonb not null,
  state varchar(16) not null default 'PENDING' check (state in ('PENDING', 'DELIVERED', 'REFUSED')),
  attempts int not null default 0,
  next_attempt_at timestamptz not null default clock_timestamp(),
  last_error varchar(300),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  unique (owner_id, event_id)
);
create index domain_events_due on domain_events (next_attempt_at) where state = 'PENDING';

-- Who has triggers in Praxis, so that somebody looks for the runs that a schedule or a webhook started.
create table praxis_trigger_owners (
  owner_id bigint primary key references users(id) on delete cascade,
  last_error varchar(100),
  checked_at timestamptz
);

-- The runs that triggers started. Their processes are followed like submitted ones.
create table praxis_trigger_runs (
  owner_id bigint not null references users(id) on delete cascade,
  graph_id varchar(128) not null,
  trigger_id varchar(128) not null,
  trigger_name varchar(200) not null,
  event_id varchar(200) not null,
  state varchar(16) not null default 'running' check (state in ('running', 'waiting', 'completed', 'failed', 'cancelled')),
  started_at timestamptz not null,
  updated_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, graph_id)
);
create index praxis_trigger_runs_open on praxis_trigger_runs (owner_id) where state in ('running', 'waiting');

do $$
declare
  t text;
begin
  foreach t in array array['domain_events', 'praxis_trigger_owners', 'praxis_trigger_runs'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %s using ((select application.is_system()) or owner_id = (select application.current_owner_id()))', t);
  end loop;
end $$;

-- How long the depth of a mission lets it run at most.
alter table praxis_submissions add column at_most_seconds int check (at_most_seconds > 0);

alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'workflow_gate', 'run_failed', 'operational_alert'));
