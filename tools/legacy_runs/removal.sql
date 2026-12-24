-- Removes the runner's data. NOT a migration yet: it becomes the next V<number>__Remove_blueprints.sql in the change that
-- deletes the code (see README.md), after `modulo legacy-runs export` and 14 recorded days of parity.
-- It refuses to run otherwise. A server where no Blueprint ever ran by itself passes.
--
-- What stays: workflow_runs, workflow_steps and workflow_checkpoints with the runs that approvals belong to, and the
-- definitions that approvals refer to. Receipts and evidence bundles are made from them, and report reviews still write there.
do $$
declare
  good int := 0;
  bad int := 0;
  last_run date;
begin
  select max((created_at at time zone 'UTC')::date) into last_run from workflow_runs
    where trigger_type <> 'trigger.manual' and trigger_key not like 'review:%';
  if last_run is null then return; end if;
  if to_regclass('legacy_removal.parity') is null then
    raise exception 'No parity is recorded. Run: modulo legacy-runs parity';
  end if;
  select count(*) filter (where fine), count(*) filter (where not fine) into good, bad from (
    select bool_and(result = 'same' or accepted is not null) as fine from legacy_removal.parity where day > last_run group by day) d;
  if good < 14 or bad > 0 then
    raise exception 'Only % of 14 days after % are the same or accepted, % are not', good, last_run, bad;
  end if;
end $$;

create temporary table kept_runs on commit drop as
  select id from workflow_runs where trigger_key like 'review:%' or id in (select run_id from approval_requests where run_id is not null);
create temporary table kept_blueprints on commit drop as
  select blueprint_id as id from approval_requests where blueprint_id is not null
  union select blueprint_id from workflow_runs where id in (select id from kept_runs) and blueprint_id is not null
  union select id from plugin_registry where runtime = 'BLUEPRINT' and blueprint_name = 'com.modulo.audit-practice.review';

drop table workflow_schedule_jobs, workflow_schedules, workflow_ops_policies;
alter table notifications drop column workflow_alert_id;
drop table workflow_alerts;
delete from workflow_runs where id not in (select id from kept_runs);
delete from plugin_registry where runtime = 'BLUEPRINT' and id not in (select id from kept_blueprints);
drop schema if exists legacy_removal cascade;
