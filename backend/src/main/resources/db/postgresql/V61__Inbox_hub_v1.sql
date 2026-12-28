-- Modulo Inbox Hub & Boundary Command Center v1.0 (PR #170-#172)
-- Server-enforced PostgreSQL RLS, tamper-evident Merkle decision ledger (#054),
-- and zero-leak cross-enclave opaque urgency counter function (INBOX-INV-02 / INBOX-INV-06).

-- 1. Unified Boundary Queue (Inbound Captures, Comms Threads, Reviewer Gates & Outbound Holds)
create table if not exists public.inbox_boundary_items (
  item_id              text primary key,
  owner_id             bigint not null references public.users(id) on delete cascade,
  custody_tier         text not null check (custody_tier in (
                         'personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap'
                       )),
  tlp                  text not null check (tlp in ('TLP:RED', 'TLP:AMBER', 'TLP:CLEAR')),
  stream_kind          text not null check (stream_kind in (
                         'reviewer_gate', 'outbound_quarantine', 'raw_capture', 'comms_message', 'waiting_clock'
                       )),
  source_plugin_id     text not null,
  status               text not null check (status in (
                         'triage', 'snoozed', 'buffered_quiet', 'waiting_external', 'signed_released', 'routed', 'archived'
                       )),
  title                text not null,
  summary_preview      text not null default '',
  artifact_sha256      text,
  praxis_blocker_count integer not null default 0,
  clingo_priority_rank integer not null default 1000,
  contact_id           text,
  mission_id           text,
  opsec_preflight      text not null default '{}',
  extracted_entities   text not null default '{}',
  gate_payload         text not null default '{}',
  sla_due_at           timestamp,
  snoozed_until        timestamp,
  created_at           timestamp not null default now(),
  updated_at           timestamp not null default now()
);

create index if not exists idx_inbox_boundary_owner_enclave_status
  on public.inbox_boundary_items (owner_id, custody_tier, status);

create index if not exists idx_inbox_boundary_owner_enclave_sla
  on public.inbox_boundary_items (owner_id, custody_tier, sla_due_at);

alter table public.inbox_boundary_items enable row level security;
alter table public.inbox_boundary_items force row level security;

create policy inbox_boundary_enclave_isolation on public.inbox_boundary_items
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

-- 2. Tamper-Evident Merkle Decision Ledger (#054 inbox.audit_decision_ledger)
create table if not exists public.inbox_decision_ledger (
  seq_no               bigserial primary key,
  receipt_id           text unique not null,
  owner_id             bigint not null references public.users(id) on delete cascade,
  custody_tier         text not null check (custody_tier in (
                         'personal_vault', 'internal_eng', 'engagement_airgap', 'pdk_nda_airgap'
                       )),
  gate_plugin_id       text not null,
  boundary_item_id     text references public.inbox_boundary_items(item_id) on delete set null,
  verdict              text not null check (verdict in (
                         'approved_signed', 'waived_signed', 'changes_requested', 'quarantine_aborted', 'enclave_purged'
                       )),
  artifact_sha256      text not null,
  canonical_payload    text not null default '{}',
  signer_key_id        text not null,
  ed25519_signature    text not null,
  prev_merkle_root     text not null,
  entry_merkle_root    text not null,
  signed_at            timestamp not null default now()
);

create index if not exists idx_inbox_ledger_owner_enclave_seq
  on public.inbox_decision_ledger (owner_id, custody_tier, seq_no);

alter table public.inbox_decision_ledger enable row level security;
alter table public.inbox_decision_ledger force row level security;

create policy inbox_ledger_enclave_isolation on public.inbox_decision_ledger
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

-- 3. Opaque Foreign-Enclave Urgency Counter Function (INBOX-INV-02 / SAB-INBOX-02)
-- Exposes strictly opaque aggregate counts per foreign enclave with zero plaintext leakage.
create or replace function public.get_opaque_foreign_inbox_counts(
  p_owner_id       bigint,
  p_active_enclave text
) returns table (
  custody_tier        text,
  pending_gates_count bigint,
  urgent_sla_count    bigint
) language sql security definer set search_path = public as $$
  select
    i.custody_tier,
    count(*) filter (
      where i.stream_kind in ('reviewer_gate', 'outbound_quarantine')
        and i.status = 'triage'
    ) as pending_gates_count,
    count(*) filter (
      where i.sla_due_at is not null
        and i.sla_due_at <= now() + interval '24 hours'
        and i.status in ('triage', 'waiting_external')
    ) as urgent_sla_count
  from public.inbox_boundary_items i
  where i.owner_id = p_owner_id
    and i.custody_tier <> p_active_enclave
  group by i.custody_tier;
$$;
