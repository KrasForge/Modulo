-- Workflows that may act in Modulo without asking on every run. The owner allows it once for a trigger, and
-- for exactly the workflow that it starts: another version has another digest and needs its own permission.
create table praxis_standing_permissions (
  owner_id bigint not null references users(id) on delete cascade,
  trigger_id varchar(128) not null,
  workflow_digest char(64) not null,
  granted_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, trigger_id)
);
alter table praxis_standing_permissions enable row level security;
alter table praxis_standing_permissions force row level security;
create policy owner_only on praxis_standing_permissions using ((select application.is_system()) or owner_id = (select application.current_owner_id()));
