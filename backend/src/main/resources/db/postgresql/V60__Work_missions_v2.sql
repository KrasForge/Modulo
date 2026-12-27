-- Modulo Work & Missions Workspace Perspective v2.0 (PR #164)
-- Server-enforced PostgreSQL RLS + cross-enclave opaque capacity envelopes (UI-INV-04 / SAB-UI-02-SERVER)

create extension if not exists pgcrypto;

-- 1. Canonical Missions table (1:1 backed by vault Markdown frontmatter `missions/<mission_id>-<slug>.md`)
create table if not exists public.work_missions (
  id                   bigserial primary key,
  owner_id             bigint not null references public.users(id) on delete cascade,
  mission_id           text not null,
  custody_tier         text not null check (custody_tier in (
                         'personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap'
                       )),
  tlp                  text not null check (tlp in ('TLP:RED', 'TLP:AMBER', 'TLP:CLEAR')),
  title                text not null,
  status               text not null check (status in ('active', 'staged', 'blocked', 'completed', 'archived')),
  wip_slot             smallint check (wip_slot between 1 and 4),
  blueprint_id         text not null default 'custom',
  okr_parent_link      text,
  weekly_hours_target  numeric(5, 2) not null default 12.00,
  target_date          date,
  resource_bindings    text not null default '{}',
  pinned_tool_ids      text not null default '[]',
  chora_forecast       text not null default '{}',
  charter_markdown     text not null default '',
  vault_note_path      text not null default '',
  vault_content_sha256 text not null default '',
  revision             bigint not null default 1,
  updated_at           timestamp not null default now(),
  constraint uq_work_missions_owner_mission unique (owner_id, mission_id)
);

create index if not exists idx_work_missions_owner_enclave
  on public.work_missions (owner_id, custody_tier, status);

create unique index if not exists uq_work_missions_owner_active_wip_slot
  on public.work_missions (owner_id, wip_slot)
  where wip_slot is not null and status = 'active';

alter table public.work_missions enable row level security;
alter table public.work_missions force row level security;

create policy work_missions_enclave_isolation on public.work_missions
  using (
    (select application.is_system())
    or (
      owner_id = (select application.current_owner_id())
      and (
        nullif(current_setting('modulo.active_enclave', true), '') is null
        or custody_tier = current_setting('modulo.active_enclave', true)
      )
    )
  )
  with check (
    (select application.is_system())
    or (
      owner_id = (select application.current_owner_id())
      and (
        nullif(current_setting('modulo.active_enclave', true), '') is null
        or custody_tier = current_setting('modulo.active_enclave', true)
      )
    )
  );

-- 2. Epistemic Mission Log (Decisions #039, Risks #040, Waiting-On #042)
create table if not exists public.work_mission_epistemic_items (
  item_id             text primary key,
  owner_id            bigint not null references public.users(id) on delete cascade,
  mission_id          text not null,
  custody_tier        text not null check (custody_tier in (
                        'personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap'
                      )),
  kind                text not null check (kind in ('decision', 'risk', 'waiting_on')),
  title               text not null,
  status              text not null,
  confidence_pct      smallint check (confidence_pct between 0 and 100),
  brier_review_date   date,
  due_at              timestamp,
  counterparty        text,
  artifact_anchor_ref text,
  payload             text not null default '{}',
  updated_at          timestamp not null default now()
);

create index if not exists idx_work_mission_epistemic_owner_mission
  on public.work_mission_epistemic_items (owner_id, custody_tier, mission_id);

alter table public.work_mission_epistemic_items enable row level security;
alter table public.work_mission_epistemic_items force row level security;

create policy work_mission_epistemic_isolation on public.work_mission_epistemic_items
  using (
    (select application.is_system())
    or (
      owner_id = (select application.current_owner_id())
      and (
        nullif(current_setting('modulo.active_enclave', true), '') is null
        or custody_tier = current_setting('modulo.active_enclave', true)
      )
    )
  )
  with check (
    (select application.is_system())
    or (
      owner_id = (select application.current_owner_id())
      and (
        nullif(current_setting('modulo.active_enclave', true), '') is null
        or custody_tier = current_setting('modulo.active_enclave', true)
      )
    )
  );

-- 3. Unified Mission Tasks & Automated Gate Nodes (synchronized with Hub #1 PARA tasks)
create table if not exists public.work_mission_tasks (
  task_id             text primary key,
  owner_id            bigint not null references public.users(id) on delete cascade,
  mission_id          text not null,
  custody_tier        text not null check (custody_tier in (
                        'personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap'
                      )),
  kind                text not null check (kind in ('human_task', 'system_gate')),
  title               text not null,
  start_hhmm          text not null default '09:00',
  duration_min        integer not null default 45,
  scheduled_start_utc timestamp,
  scheduled_end_utc   timestamp,
  priority            smallint not null default 2,
  energy              text not null default 'Medium',
  completed           boolean not null default false,
  is_hard_commitment  boolean not null default true,
  deferred_next_cycle boolean not null default false,
  para_task_id        text,
  logged_minutes      integer not null default 0,
  payload             text not null default '{}',
  revision            bigint not null default 1,
  updated_at          timestamp not null default now()
);

create index if not exists idx_work_mission_tasks_owner_enclave
  on public.work_mission_tasks (owner_id, custody_tier, mission_id);

alter table public.work_mission_tasks enable row level security;
alter table public.work_mission_tasks force row level security;

create policy work_mission_tasks_isolation on public.work_mission_tasks
  using (
    (select application.is_system())
    or (
      owner_id = (select application.current_owner_id())
      and (
        nullif(current_setting('modulo.active_enclave', true), '') is null
        or custody_tier = current_setting('modulo.active_enclave', true)
      )
    )
  )
  with check (
    (select application.is_system())
    or (
      owner_id = (select application.current_owner_id())
      and (
        nullif(current_setting('modulo.active_enclave', true), '') is null
        or custody_tier = current_setting('modulo.active_enclave', true)
      )
    )
  );

-- 4. Zero-Leak Cross-Enclave Capacity Envelope Function (UI-INV-04 / SAB-UI-02-SERVER)
-- Exposes ONLY HMAC-redacted occupied WIP slots & busy intervals across foreign enclaves.
create or replace function public.get_opaque_foreign_enclave_envelopes(
  p_owner_id       bigint,
  p_active_enclave text,
  p_window_start   timestamp,
  p_window_end     timestamp
) returns table (
  slot_hmac          text,
  kind               text,
  custody_tier       text,
  wip_slot           smallint,
  start_utc          timestamp,
  end_utc            timestamp,
  start_hhmm         text,
  duration_min       integer,
  weekly_hours       numeric(5, 2),
  is_hard_commitment boolean
) language sql security definer set search_path = public as $$
  select
    encode(
      hmac(
        m.mission_id,
        coalesce(nullif(current_setting('modulo.hmac_salt', true), ''), 'modulo-enclave-v2-salt'),
        'sha256'
      ),
      'hex'
    ) as slot_hmac,
    'foreign_wip_slot'::text as kind,
    m.custody_tier,
    m.wip_slot,
    null::timestamp as start_utc,
    null::timestamp as end_utc,
    '00:00'::text as start_hhmm,
    round(m.weekly_hours_target * 60)::integer as duration_min,
    m.weekly_hours_target as weekly_hours,
    true as is_hard_commitment
  from public.work_missions m
  where m.owner_id = p_owner_id
    and m.status = 'active'
    and m.wip_slot is not null
    and m.custody_tier <> p_active_enclave
  union all
  select
    encode(
      hmac(
        t.task_id,
        coalesce(nullif(current_setting('modulo.hmac_salt', true), ''), 'modulo-enclave-v2-salt'),
        'sha256'
      ),
      'hex'
    ) as slot_hmac,
    'foreign_timeblock'::text as kind,
    t.custody_tier,
    null::smallint as wip_slot,
    t.scheduled_start_utc as start_utc,
    t.scheduled_end_utc as end_utc,
    t.start_hhmm,
    t.duration_min,
    round((t.duration_min / 60.0)::numeric, 2) as weekly_hours,
    t.is_hard_commitment
  from public.work_mission_tasks t
  where t.owner_id = p_owner_id
    and t.custody_tier <> p_active_enclave
    and t.completed = false
    and t.deferred_next_cycle = false
    and (
      t.scheduled_start_utc is null
      or (t.scheduled_start_utc < p_window_end and coalesce(t.scheduled_end_utc, t.scheduled_start_utc + make_interval(mins => t.duration_min)) > p_window_start)
    );
$$;
