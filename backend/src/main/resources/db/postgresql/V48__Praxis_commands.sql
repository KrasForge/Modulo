-- What workflows in Praxis had done here. The key comes from the effect, so an effect that Praxis sends
-- twice, or asks about after a lost answer, is done once.
create table praxis_commands (
  idempotency_key varchar(200) primary key,
  owner_id bigint not null references users(id) on delete cascade,
  process_id varchar(128) not null,
  digest char(64) not null,
  created_at timestamptz not null default clock_timestamp()
);
create index praxis_commands_owner on praxis_commands (owner_id, created_at);
alter table praxis_commands enable row level security;
alter table praxis_commands force row level security;
create policy owner_only on praxis_commands using ((select application.is_system()) or owner_id = (select application.current_owner_id()));
