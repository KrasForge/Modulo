-- Systems, blocks, errata, FMEA, fabrication schedule, tool reports, stage gates and bench records of the workbenches
-- "Electronics & Silicon" and "Bench Lab & Test Ops". Every row belongs to one user and one enclave. The composite keys keep a
-- link from crossing either. RAID, DACI, 8D reports, baselines and requirement traces use the tables of V63 with repo 'hw:<system>'.

create table hw_systems (
  system_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  name text not null check (length(name) between 1 and 200),
  -- A public repository with the sources, read only for internal_eng.
  repo text not null default '' check (repo = '' or repo ~ '^[A-Za-z0-9-]{1,39}/[A-Za-z0-9._-]{1,100}$'),
  revision text not null default 'A' check (revision ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$'),
  target text not null default '',
  -- The day from which the fabrication schedule counts, in calendar days.
  start_on date not null default current_date,
  -- The date promised to somebody outside.
  promised_on date,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_system_scope unique (owner_id, custody_tier, system_id),
  constraint hw_system_name unique (owner_id, custody_tier, name)
);

create table hw_pbs_blocks (
  block_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  parent_id uuid,
  code text not null check (code ~ '^[A-Z0-9][A-Z0-9_.-]{0,31}$'),
  name text not null check (length(name) between 1 and 200),
  block_kind text not null default 'board'
    check (block_kind in ('system', 'board', 'analog_power', 'digital_rtl', 'fpga_die', 'firmware_pac', 'mechanical')),
  stage_gate text not null default 'SRR' check (stage_gate in ('SRR', 'PDR', 'CDR_FROZEN', 'FAB_RELEASED', 'BRINGUP_TRR', 'PRR_DONE')),
  voltage_domain text not null default '',
  clock_domain text not null default '',
  -- "sheet name", "path" or "path#module"
  rdl_or_sheet_path text not null default '',
  pin_budget integer check (pin_budget >= 0),
  address_base bigint check (address_base >= 0),
  address_size bigint check (address_size > 0),
  -- [{"id": "REQ-001", "text": "WHEN ... SHALL ..."}]
  clauses_json jsonb not null default '[]' check (jsonb_typeof(clauses_json) = 'array'),
  -- [{"metric", "unit", "allocated", "estimated", "measured", "hard_max"}]
  tpm_budgets_json jsonb not null default '[]' check (jsonb_typeof(tpm_budgets_json) = 'array'),
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_block_scope unique (owner_id, custody_tier, system_id, block_id),
  constraint hw_block_code unique (system_id, code),
  constraint hw_block_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade,
  constraint hw_block_parent foreign key (owner_id, custody_tier, system_id, parent_id)
    references hw_pbs_blocks (owner_id, custody_tier, system_id, block_id) on delete cascade,
  constraint hw_block_not_own_parent check (parent_id is distinct from block_id),
  constraint hw_block_whole_aperture check ((address_base is null) = (address_size is null))
);
create index hw_blocks_parent_idx on hw_pbs_blocks (parent_id);

-- What a tool wrote, read by the server. The digest is that of the file; the file itself is not kept.
create table hw_evidence (
  evidence_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  block_id uuid,
  revision text not null check (revision ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$'),
  kind text not null check (kind in ('erc', 'drc', 'netlist', 'bom', 'timing', 'formal', 'lint', 'physical', 'physics', 'rdl', 'regmap', 'rtl',
    'capture', 'simulation', 'audio', 'dsp')),
  name text not null check (length(name) between 1 and 300),
  sha256 text not null check (sha256 ~ '^[0-9a-f]{64}$'),
  tool text not null default '',
  result text not null check (result in ('pass', 'warn', 'fail', 'none')),
  summary jsonb not null check (jsonb_typeof(summary) = 'object'),
  created_at timestamptz not null default clock_timestamp(),
  constraint hw_evidence_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade,
  constraint hw_evidence_block foreign key (owner_id, custody_tier, system_id, block_id)
    references hw_pbs_blocks (owner_id, custody_tier, system_id, block_id) on delete set null (block_id)
);
create index hw_evidence_latest on hw_evidence (system_id, kind, name, created_at desc);

create table hw_bench_runs (
  run_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  revision text not null check (revision ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$'),
  serial text not null check (serial ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$'),
  -- [{"kind", "name", "unit", "expected", "tolerance_pct", "observed", "expected_text", "observed_text", "instrument_id", "evidence_id", "outcome"}];
  -- the server writes the outcome.
  steps_json jsonb not null default '[]' check (jsonb_typeof(steps_json) = 'array'),
  result text not null default 'open' check (result in ('open', 'pass', 'fail')),
  notes text not null default '',
  started_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_run_scope unique (owner_id, custody_tier, system_id, run_id),
  constraint hw_run_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade
);

create table hw_revision_errata (
  erratum_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  board text not null default '',
  found_in_rev text not null check (found_in_rev ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$'),
  target_fix_rev text not null check (target_fix_rev ~ '^[A-Za-z0-9][A-Za-z0-9._-]{0,15}$'),
  severity text not null default 'bodge_workable' check (severity in ('critical_respin', 'bodge_workable', 'silk_minor')),
  title text not null check (length(title) between 1 and 300),
  bench_bodge_notes text not null default '',
  fix_verified_in_cad boolean not null default false,
  linked_bench_run_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_erratum_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade,
  constraint hw_erratum_run foreign key (owner_id, custody_tier, system_id, linked_bench_run_id)
    references hw_bench_runs (owner_id, custody_tier, system_id, run_id) on delete set null (linked_bench_run_id)
);

create table hw_dfmea_items (
  dfmea_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  block_id uuid,
  failure_mode text not null check (length(failure_mode) between 1 and 300),
  failure_effect text not null default '',
  severity_1_10 smallint not null check (severity_1_10 between 1 and 10),
  occurrence_1_10 smallint not null check (occurrence_1_10 between 1 and 10),
  detection_1_10 smallint not null check (detection_1_10 between 1 and 10),
  rpn_score integer generated always as (severity_1_10 * occurrence_1_10 * detection_1_10) stored,
  design_mitigation text not null default '',
  verification_test_ref text not null default '',
  status text not null default 'open' check (status in ('open', 'mitigated_verified', 'waived_signed')),
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_dfmea_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade,
  constraint hw_dfmea_block foreign key (owner_id, custody_tier, system_id, block_id)
    references hw_pbs_blocks (owner_id, custody_tier, system_id, block_id) on delete set null (block_id),
  constraint hw_dfmea_closed_with_proof check (status = 'open' or length(trim(verification_test_ref)) > 0)
);

-- Work, and spans in which only a fab, a distributor or a carrier works. Both in calendar days.
create table hw_tasks (
  task_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  title text not null check (length(title) between 1 and 300),
  task_kind text not null default 'work' check (task_kind in ('work', 'fab', 'distributor', 'shipping')),
  optimistic_days numeric(7, 2) not null default 1 check (optimistic_days >= 0),
  likely_days numeric(7, 2) not null default 2 check (likely_days >= optimistic_days),
  pessimistic_days numeric(7, 2) not null default 4 check (pessimistic_days >= likely_days and pessimistic_days <= 3650),
  done_on date,
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_task_scope unique (owner_id, custody_tier, system_id, task_id),
  constraint hw_task_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade
);

create table hw_task_links (
  link_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  predecessor_id uuid not null,
  successor_id uuid not null,
  relation_type text not null default 'FS' check (relation_type in ('FS', 'SS', 'FF', 'SF')),
  lag_days numeric(7, 2) not null default 0 check (lag_days between -3650 and 3650),
  constraint hw_link_pair unique (predecessor_id, successor_id),
  constraint hw_link_not_itself check (predecessor_id <> successor_id),
  constraint hw_link_predecessor foreign key (owner_id, custody_tier, system_id, predecessor_id)
    references hw_tasks (owner_id, custody_tier, system_id, task_id) on delete cascade,
  constraint hw_link_successor foreign key (owner_id, custody_tier, system_id, successor_id)
    references hw_tasks (owner_id, custody_tier, system_id, task_id) on delete cascade
);
create index hw_link_successor_idx on hw_task_links (successor_id);

-- A gate that was passed, with everything it was judged by. There is no way to change one.
create table hw_gate_reviews (
  review_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  system_id uuid not null,
  revision text not null,
  gate text not null check (gate in ('SRR', 'PDR', 'CDR', 'GERBER_FREEZE', 'PRR')),
  package_json jsonb not null check (jsonb_typeof(package_json) = 'object'),
  package_sha256 text not null check (package_sha256 ~ '^[0-9a-f]{64}$'),
  -- {"unmet item": "why it may pass"}
  waivers_json jsonb not null default '{}' check (jsonb_typeof(waivers_json) = 'object'),
  -- The Ed25519 envelope over the package, or null while the server has no key.
  receipt_json jsonb,
  decided_at timestamptz not null default clock_timestamp(),
  constraint hw_gate_once unique (system_id, revision, gate),
  constraint hw_gate_system foreign key (owner_id, custody_tier, system_id) references hw_systems (owner_id, custody_tier, system_id) on delete cascade
);

create table hw_instruments (
  instrument_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null check (custody_tier in ('personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap')),
  name text not null check (length(name) between 1 and 200),
  kind text not null default 'other' check (kind in ('oscilloscope', 'logic_analyzer', 'multimeter', 'power_supply', 'generator', 'analyzer', 'esd', 'oven', 'other')),
  serial text not null default '',
  -- Null: this one needs no calibration.
  interval_days integer check (interval_days between 1 and 3650),
  notes text not null default '',
  updated_at timestamptz not null default clock_timestamp(),
  constraint hw_instrument_scope unique (owner_id, custody_tier, instrument_id)
);

create table hw_instrument_checks (
  check_id uuid primary key,
  owner_id bigint not null references users(id) on delete cascade,
  custody_tier text not null,
  instrument_id uuid not null,
  checked_on date not null default current_date,
  kind text not null default 'calibration' check (kind in ('calibration', 'esd', 'bake')),
  passed boolean not null,
  note text not null default '',
  constraint hw_check_instrument foreign key (owner_id, custody_tier, instrument_id)
    references hw_instruments (owner_id, custody_tier, instrument_id) on delete cascade
);
create index hw_instrument_checks_latest on hw_instrument_checks (instrument_id, checked_on desc);

do $$
declare
  t text;
begin
  foreach t in array array['hw_systems', 'hw_pbs_blocks', 'hw_evidence', 'hw_bench_runs', 'hw_revision_errata', 'hw_dfmea_items', 'hw_tasks',
      'hw_task_links', 'hw_gate_reviews', 'hw_instruments', 'hw_instrument_checks'] loop
    if t not in ('hw_systems', 'hw_instruments', 'hw_instrument_checks') then
      execute format('create index %s on %I (owner_id, custody_tier, system_id)', t || '_scope_idx', t);
    end if;
    execute format('alter table %I enable row level security', t);
    execute format('alter table %I force row level security', t);
    execute format($policy$create policy %I on %I using ((select application.is_system()) or (owner_id = (select application.current_owner_id())
      and (nullif(current_setting('modulo.active_enclave', true), '') is null or custody_tier = current_setting('modulo.active_enclave', true))))$policy$,
      t || '_enclave_isolation', t);
  end loop;
end $$;
