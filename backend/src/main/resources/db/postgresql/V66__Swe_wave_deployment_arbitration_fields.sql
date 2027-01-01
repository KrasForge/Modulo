-- Add arbitration, DoD funnel toggles, and quota-parked wake metadata to SWE wave deployments (PR #168-C).

alter table swe_deployment_runs
  add column if not exists max_turns integer not null default 12 check (max_turns between 1 and 50),
  add column if not exists run_basanos_reaudit boolean not null default true;

alter table swe_deployment_cells
  add column if not exists current_stage text not null default 'queued',
  add column if not exists mutant_kill_pct numeric(5,2),
  add column if not exists diff_sha256 text,
  add column if not exists arbitration_receipt_id text,
  add column if not exists parked_until_utc timestamptz;

alter table swe_deployment_cells
  drop constraint if exists swe_deployment_cells_status_check;

alter table swe_deployment_cells
  add constraint swe_deployment_cells_status_check
  check (status in ('queued', 'running', 'verifying', 'pr_ready', 'merged', 'quota_parked', 'paused', 'failed', 'aborted'));
