-- Documents that Noesis, Metron and Logos made, as they were. The address of one is the digest of its content,
-- so a passage somebody learns from can always be found again.
create table dossiers (
  owner_id bigint not null references users(id) on delete cascade,
  sha256 char(64) not null,
  kind varchar(60) not null,
  series varchar(500) not null,
  revision bigint,
  title varchar(500) not null,
  made_at varchar(40),
  integrity varchar(20) not null check (integrity in ('digest', 'unchecked')),
  body text not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, sha256)
);
create index dossiers_series on dossiers (owner_id, kind, md5(series));
alter table dossiers enable row level security;
alter table dossiers force row level security;
create policy owner_only on dossiers using ((select application.is_system()) or owner_id = (select application.current_owner_id()));
