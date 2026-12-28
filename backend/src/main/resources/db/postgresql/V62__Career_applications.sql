-- ADR-0023: the cards of job applications, an alias with a password for each employer, and the runs in Praxis.
alter table inbox_cards drop constraint inbox_cards_kind_check;
alter table inbox_cards add constraint inbox_cards_kind_check check (kind in ('entity_match', 'claim_conflict',
  'circuit_tripped', 'large_backfill', 'protocol_promotion', 'fab_release', 'security_finding_triage', 'effect_release',
  'workflow_gate', 'run_failed', 'agent_proposal', 'layout_review', 'simulation_card', 'operational_alert',
  'wiki_sync', 'agent_anomaly', 'domain_i_alpha_review', 'domain_iv_signoff', 'enclave_purge_order',
  'oikos_rollout_gate', 'chora_missing_params', 'job_application_preview',
  'career_standing_permission', 'career_takeover'));

create table career_accounts (
  owner_id bigint not null references users(id) on delete cascade,
  employer_domain varchar(253) not null,
  alias varchar(320) not null,
  -- Sealed by RemoteCredentialStore for this owner and employer.
  password bytea not null,
  created_at timestamptz not null default clock_timestamp(),
  primary key (owner_id, employer_domain)
);

-- Policies under which applications go out without a signature of their own. Each is signed on its card.
create table career_standing_permissions (
  policy_id varchar(128) primary key,
  owner_id bigint not null references users(id) on delete cascade,
  card_id uuid not null references inbox_cards(id) on delete cascade,
  revoked_at timestamptz,
  created_at timestamptz not null default clock_timestamp()
);

-- The runs of job-stage and job-submit. The worker names a run, and this says whose it is.
create table career_runs (
  run_id varchar(128) not null,
  kind varchar(8) not null check (kind in ('stage', 'submit')),
  owner_id bigint not null references users(id) on delete cascade,
  graph_id varchar(128),
  employer varchar(300),
  -- Only for a run that makes the CV itself. Its bundle comes back with the form.
  vacancy_id varchar(300),
  -- As text: its digest was signed, and jsonb would write numbers in another way.
  bundle text,
  policy_id varchar(128) references career_standing_permissions(policy_id) on delete set null,
  started_at timestamptz not null default clock_timestamp(),
  primary key (run_id, kind)
);
create index career_runs_owner on career_runs (owner_id);
create index career_runs_policy on career_runs (policy_id, started_at) where policy_id is not null;

-- Browsers that wait for a person. The link has a secret and never leaves the server.
create table career_takeovers (
  run_id varchar(128) primary key,
  owner_id bigint not null references users(id) on delete cascade,
  link varchar(200) not null,
  created_at timestamptz not null default clock_timestamp()
);

do $$
declare
  t text;
begin
  foreach t in array array['career_accounts', 'career_standing_permissions', 'career_runs', 'career_takeovers'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %s using ((select application.is_system()) or owner_id = (select application.current_owner_id()))', t);
  end loop;
end $$;
