-- MODULO-INV-01 (#79):
-- 1. Bind composite (jwt_issuer, oidc_sub) on public.users and in application.current_owner_id().
-- 2. Extend ENABLE + FORCE ROW LEVEL SECURITY to all remaining owner-scoped tables that were
--    previously exempt in OwnerIsolationTest.WITHOUT_POLICY.
--
-- Strictly global/non-RLS tables remaining (2):
--   - public.marketplace_publishers: public marketplace catalog readable across owners.
--   - application.note_search: direct privileges are revoked from modulo_request (RowSecurityGuard);
--     accessed exclusively via SECURITY DEFINER application.search_notes() which enforces
--     application.current_owner_id() while preserving pg_trgm GIN index usage (V43).

alter table public.users add column if not exists jwt_issuer varchar(512);

create unique index if not exists idx_users_jwt_issuer_oidc_sub
  on public.users (jwt_issuer, oidc_sub)
  where jwt_issuer is not null and oidc_sub is not null;

create or replace function application.current_owner_id() returns bigint
language plpgsql stable as $$
declare
  principal text := current_setting('app.current_owner', true);
  issuer text;
  subject text;
begin
  if principal is not null and principal <> '' then
    if position('|' in principal) = 0 then return null; end if;
    issuer := split_part(principal, '|', 1);
    subject := substr(principal, length(issuer) + 2);
  else
    issuer := nullif(current_setting('app.current_jwt_issuer', true), '');
    subject := nullif(current_setting('app.current_jwt_subject', true), '');
  end if;
  if issuer is null or issuer = '' or subject is null or subject = '' then return null; end if;
  if issuer = 'local' then return (select u.id from public.users u where u.username = subject); end if;
  if issuer = 'google' then return (select u.id from public.users u where u.google_sub = subject); end if;
  if issuer = 'azure' then return (select u.id from public.users u where u.azure_sub = subject); end if;
  return (
    select u.id from public.users u
    where u.jwt_issuer = issuer and u.oidc_sub = subject
  );
end $$;

-- ---------------------------------------------------------------------------
-- Approvals (owner + assigned approver/reviewer)
-- ---------------------------------------------------------------------------
alter table public.approval_grants enable row level security;
alter table public.approval_grants force row level security;
create policy approval_grants_select on public.approval_grants for select using (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or approver_id = (select application.current_owner_id()));
create policy approval_grants_write on public.approval_grants for insert with check (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy approval_grants_update on public.approval_grants for update using (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or approver_id = (select application.current_owner_id()))
  with check ((select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy approval_grants_delete on public.approval_grants for delete using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.approval_requests enable row level security;
alter table public.approval_requests force row level security;
create policy approval_requests_owner_or_reviewer on public.approval_requests using (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or approver_id = (select application.current_owner_id()))
  with check (
    (select application.is_system())
    or owner_id = (select application.current_owner_id())
    or approver_id = (select application.current_owner_id()));

alter table public.approval_decisions enable row level security;
alter table public.approval_decisions force row level security;
create policy approval_decisions_owner_or_reviewer on public.approval_decisions using (
  (select application.is_system())
  or exists (select 1 from public.approval_requests r where r.id = request_id))
  with check (
    (select application.is_system())
    or exists (select 1 from public.approval_requests r where r.id = request_id));

alter table public.approval_events enable row level security;
alter table public.approval_events force row level security;
create policy approval_events_owner_or_reviewer on public.approval_events using (
  (select application.is_system())
  or exists (select 1 from public.approval_requests r where r.id = request_id))
  with check (
    (select application.is_system())
    or exists (select 1 from public.approval_requests r where r.id = request_id));

alter table public.approval_signatures enable row level security;
alter table public.approval_signatures force row level security;
create policy approval_signatures_owner_or_reviewer on public.approval_signatures using (
  (select application.is_system())
  or exists (select 1 from public.approval_decisions d where d.id = decision_id))
  with check (
    (select application.is_system())
    or exists (select 1 from public.approval_decisions d where d.id = decision_id));

alter table public.approval_report_artifacts enable row level security;
alter table public.approval_report_artifacts force row level security;
create policy approval_report_artifacts_owner_or_reviewer on public.approval_report_artifacts using (
  (select application.is_system())
  or exists (select 1 from public.approval_requests r where r.id = request_id))
  with check (
    (select application.is_system())
    or exists (select 1 from public.approval_requests r where r.id = request_id));

-- ---------------------------------------------------------------------------
-- Audit pack engagements (owner + reviewer reading bound report artifacts)
-- ---------------------------------------------------------------------------
alter table public.audit_pack_engagements enable row level security;
alter table public.audit_pack_engagements force row level security;
create policy audit_pack_engagements_select on public.audit_pack_engagements for select using (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or exists (select 1 from public.approval_report_artifacts a where a.engagement_id = audit_pack_engagements.id));
create policy audit_pack_engagements_insert on public.audit_pack_engagements for insert with check (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy audit_pack_engagements_update on public.audit_pack_engagements for update using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()))
  with check ((select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy audit_pack_engagements_delete on public.audit_pack_engagements for delete using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.audit_pack_engagement_records enable row level security;
alter table public.audit_pack_engagement_records force row level security;
create policy audit_pack_engagement_records_select on public.audit_pack_engagement_records for select using (
  (select application.is_system())
  or exists (select 1 from public.audit_pack_engagements e where e.id = engagement_id));
create policy audit_pack_engagement_records_insert on public.audit_pack_engagement_records for insert with check (
  (select application.is_system())
  or exists (select 1 from public.audit_pack_engagements e where e.id = engagement_id and e.owner_id = (select application.current_owner_id())));
create policy audit_pack_engagement_records_update on public.audit_pack_engagement_records for update using (
  (select application.is_system())
  or exists (select 1 from public.audit_pack_engagements e where e.id = engagement_id and e.owner_id = (select application.current_owner_id())));
create policy audit_pack_engagement_records_delete on public.audit_pack_engagement_records for delete using (
  (select application.is_system())
  or exists (select 1 from public.audit_pack_engagements e where e.id = engagement_id and e.owner_id = (select application.current_owner_id())));

-- ---------------------------------------------------------------------------
-- Workflows (owner + reviewer waking a waiting run)
-- ---------------------------------------------------------------------------
alter table public.workflow_runs enable row level security;
alter table public.workflow_runs force row level security;
create policy workflow_runs_owner_or_reviewer on public.workflow_runs using (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or exists (
    select 1 from public.approval_requests r
    where (r.run_id = workflow_runs.id or r.run_ref = workflow_runs.id)
      and r.approver_id = (select application.current_owner_id())
  ))
  with check (
    (select application.is_system())
    or owner_id = (select application.current_owner_id())
    or exists (
      select 1 from public.approval_requests r
      where (r.run_id = workflow_runs.id or r.run_ref = workflow_runs.id)
        and r.approver_id = (select application.current_owner_id())
    ));

alter table public.workflow_steps enable row level security;
alter table public.workflow_steps force row level security;
create policy workflow_steps_owner_or_reviewer on public.workflow_steps using (
  (select application.is_system())
  or exists (select 1 from public.workflow_runs r where r.id = run_id))
  with check (
    (select application.is_system())
    or exists (select 1 from public.workflow_runs r where r.id = run_id));

alter table public.workflow_checkpoints enable row level security;
alter table public.workflow_checkpoints force row level security;
create policy workflow_checkpoints_owner_or_reviewer on public.workflow_checkpoints using (
  (select application.is_system())
  or exists (select 1 from public.workflow_runs r where r.id = run_id))
  with check (
    (select application.is_system())
    or exists (select 1 from public.workflow_runs r where r.id = run_id));

alter table public.workflow_alerts enable row level security;
alter table public.workflow_alerts force row level security;
create policy workflow_alerts_select on public.workflow_alerts for select using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy workflow_alerts_insert on public.workflow_alerts for insert with check (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or exists (
    select 1 from public.approval_requests r
    where r.blueprint_id = workflow_alerts.blueprint_id
      and r.approver_id = (select application.current_owner_id())
  ));
create policy workflow_alerts_update on public.workflow_alerts for update using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy workflow_alerts_delete on public.workflow_alerts for delete using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.workflow_ops_policies enable row level security;
alter table public.workflow_ops_policies force row level security;
create policy workflow_ops_policies_select on public.workflow_ops_policies for select using (
  (select application.is_system())
  or owner_id = (select application.current_owner_id())
  or exists (
    select 1 from public.approval_requests r
    where r.blueprint_id = workflow_ops_policies.blueprint_id
      and r.approver_id = (select application.current_owner_id())
  ));
create policy workflow_ops_policies_insert on public.workflow_ops_policies for insert with check (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy workflow_ops_policies_update on public.workflow_ops_policies for update using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));
create policy workflow_ops_policies_delete on public.workflow_ops_policies for delete using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.workflow_schedules enable row level security;
alter table public.workflow_schedules force row level security;
create policy owner_only on public.workflow_schedules using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.workflow_schedule_jobs enable row level security;
alter table public.workflow_schedule_jobs force row level security;
create policy owner_only on public.workflow_schedule_jobs using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

-- ---------------------------------------------------------------------------
-- Plugin registry (shared non-blueprint plugins vs owner-scoped blueprints)
-- ---------------------------------------------------------------------------
alter table public.plugin_registry enable row level security;
alter table public.plugin_registry force row level security;
create policy plugin_registry_select on public.plugin_registry for select using (
  (select application.is_system())
  or (runtime <> 'BLUEPRINT' and owner_id is null)
  or owner_id = (select application.current_owner_id())
  or exists (
    select 1 from public.approval_grants g
    where g.blueprint_id = plugin_registry.id and g.approver_id = (select application.current_owner_id())
  )
  or exists (
    select 1 from public.approval_requests r
    where r.blueprint_id = plugin_registry.id and r.approver_id = (select application.current_owner_id())
  ));
create policy plugin_registry_insert on public.plugin_registry for insert with check (
  (select application.is_system())
  or (runtime <> 'BLUEPRINT' and owner_id is null)
  or owner_id = (select application.current_owner_id()));
create policy plugin_registry_update on public.plugin_registry for update using (
  (select application.is_system())
  or (runtime <> 'BLUEPRINT' and owner_id is null)
  or owner_id = (select application.current_owner_id())
  or exists (
    select 1 from public.approval_grants g
    where g.blueprint_id = plugin_registry.id and g.approver_id = (select application.current_owner_id())
  )
  or exists (
    select 1 from public.approval_requests r
    where r.blueprint_id = plugin_registry.id and r.approver_id = (select application.current_owner_id())
  ))
  with check (
    (select application.is_system())
    or (runtime <> 'BLUEPRINT' and owner_id is null)
    or owner_id = (select application.current_owner_id()));
create policy plugin_registry_delete on public.plugin_registry for delete using (
  (select application.is_system())
  or (runtime <> 'BLUEPRINT' and owner_id is null)
  or owner_id = (select application.current_owner_id()));

-- ---------------------------------------------------------------------------
-- Notifications (recipient reads/updates/deletes; owner may notify assigned reviewer)
-- ---------------------------------------------------------------------------
alter table public.notifications enable row level security;
alter table public.notifications force row level security;
create policy notifications_select on public.notifications for select using (
  (select application.is_system()) or user_id = (select application.current_owner_id())::text);
create policy notifications_insert on public.notifications for insert with check (
  (select application.is_system())
  or user_id = (select application.current_owner_id())::text
  or (approval_request_id is not null and exists (
    select 1 from public.approval_requests r
    where r.id = approval_request_id and r.owner_id = (select application.current_owner_id())
  )));
create policy notifications_update on public.notifications for update using (
  (select application.is_system()) or user_id = (select application.current_owner_id())::text);
create policy notifications_delete on public.notifications for delete using (
  (select application.is_system()) or user_id = (select application.current_owner_id())::text);

-- ---------------------------------------------------------------------------
-- Audit events (append-only insert for any request including anonymous/failed;
-- owner-scoped reads only)
-- ---------------------------------------------------------------------------
alter table public.audit_events enable row level security;
alter table public.audit_events force row level security;
create policy audit_events_select on public.audit_events for select using (
  (select application.is_system()) or user_id = (select application.current_owner_id())::text);
create policy audit_events_insert on public.audit_events for insert with check (true);
create policy audit_events_system_write on public.audit_events for update using (
  (select application.is_system()));
create policy audit_events_system_delete on public.audit_events for delete using (
  (select application.is_system()));

-- ---------------------------------------------------------------------------
-- Owner-scoped marketplace tables & user account detail tables
-- ---------------------------------------------------------------------------
alter table public.marketplace_installations enable row level security;
alter table public.marketplace_installations force row level security;
create policy owner_only on public.marketplace_installations using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.marketplace_trust_reports enable row level security;
alter table public.marketplace_trust_reports force row level security;
create policy owner_only on public.marketplace_trust_reports using (
  (select application.is_system()) or owner_id = (select application.current_owner_id()));

alter table public.user_auth_providers enable row level security;
alter table public.user_auth_providers force row level security;
create policy owner_only on public.user_auth_providers using (
  (select application.is_system()) or user_id = (select application.current_owner_id()));

alter table public.user_custom_attributes enable row level security;
alter table public.user_custom_attributes force row level security;
create policy owner_only on public.user_custom_attributes using (
  (select application.is_system()) or user_id = (select application.current_owner_id()));

alter table public.user_preferences enable row level security;
alter table public.user_preferences force row level security;
create policy owner_only on public.user_preferences using (
  (select application.is_system()) or user_id = (select application.current_owner_id()));
