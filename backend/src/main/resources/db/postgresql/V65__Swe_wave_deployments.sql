-- SWE Agent Wave Deployment runs and cells (PR #168-C).
-- Follows V63__Software_engineering_governance.sql ownership, repository scope and enclave RLS conventions.

create table swe_deployment_runs (
  deployment_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  repo text not null check (repo ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$'),
  plan_id text not null check (length(plan_id) between 1 and 200),
  base_commit_sha text not null check (length(base_commit_sha) between 1 and 120),
  capsule_sha256 text not null check (length(capsule_sha256) between 1 and 128),
  approval_receipt_id text not null check (length(approval_receipt_id) between 1 and 120),
  approval_signature text not null check (length(approval_signature) between 1 and 256),
  wave_handoff_mode text not null default 'manual_gate' check (wave_handoff_mode in ('manual_gate', 'auto_on_green')),
  selected_pool text not null check (length(selected_pool) between 1 and 64),
  max_active_worktrees integer not null default 4 check (max_active_worktrees between 1 and 8),
  status text not null check (status in ('compiled', 'running', 'paused', 'quota_parked', 'completed', 'aborted')),
  current_wave_index integer not null default 0 check (current_wave_index >= 0),
  wave_plan_json jsonb not null default '[]'::jsonb check (jsonb_typeof(wave_plan_json) = 'array'),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp()
);
create index swe_deployment_runs_scope_idx on swe_deployment_runs (owner_id, custody_tier, repo, created_at desc);

create table swe_deployment_cells (
  cell_id uuid primary key,
  deployment_id uuid not null references swe_deployment_runs(deployment_id) on delete cascade,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  package_id uuid not null references swe_wbs_packages(package_id) on delete cascade,
  wbs_code text not null,
  package_title text not null,
  wave_index integer not null check (wave_index >= 0),
  worktree_branch text not null,
  parent_branch text not null default 'main',
  predicted_files_json jsonb not null default '[]'::jsonb check (jsonb_typeof(predicted_files_json) = 'array'),
  praxis_process_id text,
  pool_assigned text not null,
  status text not null check (status in ('queued', 'running', 'verifying', 'pr_ready', 'quota_parked', 'paused', 'failed', 'aborted')),
  pr_number integer check (pr_number > 0),
  steering_notes_json jsonb not null default '[]'::jsonb check (jsonb_typeof(steering_notes_json) = 'array'),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default clock_timestamp(),
  constraint swe_deployment_cells_unique_pkg unique (deployment_id, package_id)
);
create index swe_deployment_cells_run_idx on swe_deployment_cells (deployment_id, wave_index);
create index swe_deployment_cells_pkg_idx on swe_deployment_cells (package_id);

do $$
declare
  t text;
begin
  foreach t in array array['swe_deployment_runs', 'swe_deployment_cells'] loop
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$create policy %I on %I using ((select application.is_system()) or (owner_id = (select application.current_owner_id())
      and (nullif(current_setting('modulo.active_enclave', true), '') is null or custody_tier = current_setting('modulo.active_enclave', true))))$policy$,
      t || '_enclave_isolation', t);
  end loop;
end $$;
