-- Work packages, schedule, RAID, DACI, post-mortems and requirement traces of the workbench "Software Engineering".
-- Every row belongs to one user and one enclave. The composite keys keep a link from crossing either.

create table swe_wbs_packages (
  package_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null check (repo ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$'),
  mission_id text,
  parent_id uuid,
  wbs_code text not null check (wbs_code ~ '^[0-9]{1,3}([.][0-9]{1,3}){0,5}$'),
  title text not null check (length(title) between 1 and 300),
  pbs_component_ref text not null default '',
  story_backbone_step text not null default '',
  release_slice text not null default 'v1.0',
  preconditions text not null default '',
  out_of_scope text not null default '',
  design_note text not null default '',
  -- What is still unknown. The package stays uphill while there is anything in here.
  open_questions jsonb not null default '[]' check (jsonb_typeof(open_questions) = 'array'),
  -- [{"id": "REQ-001", "text": "WHEN ... SHALL ..."}]
  acceptance_ears_json jsonb not null default '[]' check (jsonb_typeof(acceptance_ears_json) = 'array'),
  hill_position_pct smallint not null default 15 check (hill_position_pct between 0 and 100),
  wsjf_business_value smallint not null default 5 check (wsjf_business_value between 1 and 21),
  wsjf_time_criticality smallint not null default 5 check (wsjf_time_criticality between 1 and 21),
  wsjf_risk_reduction smallint not null default 5 check (wsjf_risk_reduction between 1 and 21),
  pert_optimistic_min integer not null default 30 check (pert_optimistic_min > 0),
  pert_likely_min integer not null default 60 check (pert_likely_min >= pert_optimistic_min),
  pert_pessimistic_min integer not null default 120 check (pert_pessimistic_min >= pert_likely_min and pert_pessimistic_min <= 600000),
  -- Who does the work: the user, or an agent in one of the worktree slots.
  resource text not null default 'agent' check (resource in ('human', 'agent')),
  expedite boolean not null default false,
  milestone boolean not null default false,
  change_capsule_id text check (change_capsule_id ~ '^[a-z0-9][a-z0-9-]{0,79}$'),
  pr_number integer check (pr_number > 0),
  status text not null default 'framing' check (status in ('framing', 'ready', 'in_progress', 'verifying', 'arbitration', 'merged')),
  revision bigint not null default 1,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint swe_wbs_scope unique (owner_id, custody_tier, repo, package_id),
  constraint swe_wbs_code unique (owner_id, custody_tier, repo, wbs_code),
  constraint swe_wbs_parent foreign key (owner_id, custody_tier, repo, parent_id)
    references swe_wbs_packages (owner_id, custody_tier, repo, package_id) on delete cascade,
  constraint swe_wbs_mission foreign key (owner_id, mission_id)
    references work_missions (owner_id, mission_id) on delete set null (mission_id),
  constraint swe_wbs_not_own_parent check (parent_id is distinct from package_id)
);
create index swe_wbs_parent_idx on swe_wbs_packages (parent_id);

-- Each change of stage. Cumulative flow, cycle time, value stream, burnup and forecast come from here.
create table swe_package_transitions (
  transition_id bigserial primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  package_id uuid not null references swe_wbs_packages(package_id) on delete cascade,
  from_status text,
  to_status text not null,
  -- Why the package moved although an exit criterion was not met.
  override_reason text,
  at timestamptz not null default clock_timestamp()
);
create index swe_transitions_package on swe_package_transitions (package_id, at);

create table swe_pdm_links (
  link_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  repo text not null,
  predecessor_id uuid not null,
  successor_id uuid not null,
  relation_type text not null default 'FS' check (relation_type in ('FS', 'SS', 'FF', 'SF')),
  lag_minutes integer not null default 0 check (lag_minutes between -600000 and 600000),
  constraint swe_pdm_pair unique (predecessor_id, successor_id),
  constraint swe_pdm_not_itself check (predecessor_id <> successor_id),
  constraint swe_pdm_predecessor foreign key (owner_id, custody_tier, repo, predecessor_id)
    references swe_wbs_packages (owner_id, custody_tier, repo, package_id) on delete cascade,
  constraint swe_pdm_successor foreign key (owner_id, custody_tier, repo, successor_id)
    references swe_wbs_packages (owner_id, custody_tier, repo, package_id) on delete cascade
);
create index swe_pdm_successor_idx on swe_pdm_links (successor_id);

create table swe_schedule_baselines (
  baseline_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null,
  label text not null check (length(label) between 1 and 200),
  snapshot_json jsonb not null check (jsonb_typeof(snapshot_json) = 'object'),
  created_at timestamptz not null default clock_timestamp()
);

create table swe_raid_register (
  raid_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null,
  raid_kind text not null check (raid_kind in ('risk', 'assumption', 'issue', 'dependency')),
  title text not null check (length(title) between 1 and 300),
  likelihood_1_5 smallint check (likelihood_1_5 between 1 and 5),
  impact_1_5 smallint check (impact_1_5 between 1 and 5),
  mitigation_or_test text not null default '',
  owner_daci_driver text not null default 'human',
  due_at date,
  status text not null default 'open' check (status in ('open', 'mitigated', 'validated', 'falsified', 'closed')),
  -- [{"at": ..., "exposure": likelihood x impact while open, else 0}], for the burndown of risk
  history jsonb not null default '[]',
  updated_at timestamptz not null default clock_timestamp(),
  constraint swe_raid_risk_has_score check (raid_kind <> 'risk' or (likelihood_1_5 is not null and impact_1_5 is not null))
);

-- One approver, who is the owner of the row and a person. There is no column in which an agent or a second one would fit.
create table swe_daci_matrix (
  daci_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null,
  topic text not null check (length(topic) between 1 and 300),
  driver text not null check (length(driver) between 1 and 200),
  approver_id bigint not null,
  approver_kind text not null default 'human',
  contributors jsonb not null default '[]' check (jsonb_typeof(contributors) = 'array'),
  informed jsonb not null default '[]' check (jsonb_typeof(informed) = 'array'),
  updated_at timestamptz not null default clock_timestamp(),
  constraint swe_daci_approver_is_the_principal check (approver_id = owner_id),
  constraint swe_daci_approver_is_human check (approver_kind = 'human')
);

create table swe_postmortems (
  postmortem_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null,
  kind text not null default 'incident' check (kind in ('incident', 'retro')),
  title text not null check (length(title) between 1 and 300),
  occurred_on date not null default current_date,
  source_ref text not null default '',
  whys jsonb not null default '[]' check (jsonb_typeof(whys) = 'array' and jsonb_array_length(whys) <= 5),
  causes jsonb not null default '{}' check (jsonb_typeof(causes) = 'object'),
  -- The rule or test that would have caught it.
  regression_rule text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  updated_at timestamptz not null default clock_timestamp(),
  constraint swe_postmortem_ends_in_a_rule check (status = 'open' or length(trim(regression_rule)) > 0)
);

create table swe_requirement_traces (
  trace_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null,
  requirement_key text not null check (length(requirement_key) between 1 and 200),
  design_ref text not null default '',
  -- "path" or "path#symbol"
  code_refs jsonb not null default '[]' check (jsonb_typeof(code_refs) = 'array'),
  test_refs jsonb not null default '[]' check (jsonb_typeof(test_refs) = 'array'),
  -- Digest of the clause and of each reference when the user confirmed them. Another digest today is a drift.
  verified_digests jsonb,
  verified_commit text,
  verified_checks text,
  verified_note text,
  verified_at timestamptz,
  constraint swe_trace_once unique (owner_id, custody_tier, repo, requirement_key)
);

do $$
declare
  t text;
begin
  foreach t in array array['swe_wbs_packages', 'swe_package_transitions', 'swe_pdm_links', 'swe_schedule_baselines', 'swe_raid_register',
      'swe_daci_matrix', 'swe_postmortems', 'swe_requirement_traces'] loop
    if t not in ('swe_package_transitions') then
      execute format('create index %s on %I (owner_id, custody_tier, repo)', t || '_scope_idx', t);
    end if;
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$create policy %I on %I using ((select application.is_system()) or (owner_id = (select application.current_owner_id())
      and (nullif(current_setting('modulo.active_enclave', true), '') is null or custody_tier = current_setting('modulo.active_enclave', true))))$policy$,
      t || '_enclave_isolation', t);
  end loop;
end $$;
