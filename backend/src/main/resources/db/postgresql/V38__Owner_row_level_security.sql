-- MODULO-INV-01: PostgreSQL itself keeps the rows of one owner from another (#39).
--
-- The backend names the caller on every connection it takes from the pool:
--   app.current_owner = '<issuer>|<subject>'   an authenticated request
--   app.current_owner = '*'                    the backend's own work (workers, migrations, token routes)
-- Anything else, including a connection that sets nothing, sees no rows.
--
-- FORCE makes the policies hold for the owner of the tables too. They never hold for a superuser;
-- for such a login the backend switches requests to the role modulo_request (RowSecurityGuard).

create function application.current_owner_id() returns bigint
language plpgsql stable as $$
declare
  principal text := current_setting('app.current_owner', true);
  issuer text;
  subject text;
begin
  if principal is null or position('|' in principal) = 0 then return null; end if;
  issuer := split_part(principal, '|', 1);
  subject := substr(principal, length(issuer) + 2);
  if subject = '' then return null; end if;
  if issuer = 'local' then return (select u.id from public.users u where u.username = subject); end if;
  if issuer = 'google' then return (select u.id from public.users u where u.google_sub = subject); end if;
  if issuer = 'azure' then return (select u.id from public.users u where u.azure_sub = subject); end if;
  -- The backend accepts tokens of one issuer only and checks it before it binds the principal.
  return (select u.id from public.users u where u.oidc_sub = subject);
end $$;

create function application.is_system() returns boolean
language sql stable as $$ select coalesce(current_setting('app.current_owner', true), '') = '*' $$;

-- "(select f())" is evaluated once per statement instead of once per row.
do $$
declare
  t text;
begin
  -- The row carries its owner.
  foreach t in array array[
    'application.knowledge_index_queue', 'application.knowledge_preferences', 'application.note_embeddings',
    'application.suggested_note_links', 'bank_auth_requests', 'bank_session_accounts', 'bank_sessions',
    'cti_changes', 'cti_notes', 'cti_objects', 'cti_relationships', 'cti_sightings', 'cti_taxii_collections',
    'cti_taxii_feeds', 'cti_taxii_tokens', 'embedded_database_note_imports', 'embedded_database_query_imports',
    'gmail_newsletter_connections', 'gmail_newsletter_oauth', 'note_property_definitions', 'note_property_values',
    'plugin_state', 'plugin_state_events', 'plugin_state_grants', 'plugin_state_schemas', 'plugin_state_workloads',
    'praxis_effect_decisions', 'praxis_stream_cursors', 'praxis_stream_events', 'praxis_submissions',
    'remote_service_credentials', 'saved_property_queries', 'workspace_files', 'workspace_pack_drafts',
    'workspace_pack_installations', 'workspace_pack_operations', 'workspace_pack_publications',
    'workspace_pack_resources'
  ] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %s using ((select application.is_system()) or owner_id = (select application.current_owner_id()))', t);
  end loop;

  foreach t in array array['application.notes', 'application.tags', 'tasks', 'offline_notes'] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %s using ((select application.is_system()) or user_id = (select application.current_owner_id()))', t);
  end loop;

  -- The row belongs to a note; the policy on notes decides inside the subquery.
  foreach t in array array[
    'application.attachments', 'application.note_comments', 'application.note_metadata',
    'application.note_tags', 'application.note_tasks'
  ] loop
    execute format('alter table %s enable row level security', t);
    execute format('alter table %s force row level security', t);
    execute format('create policy owner_only on %1$s using ((select application.is_system()) or exists (select 1 from application.notes n where n.note_id = %1$s.note_id))', t);
  end loop;
end $$;

alter table application.note_links enable row level security;
alter table application.note_links force row level security;
create policy owner_only on application.note_links using (
  (select application.is_system())
  or (exists (select 1 from application.notes n where n.note_id = source_note_id)
      and exists (select 1 from application.notes n where n.note_id = target_note_id)));

alter table application.comment_mentions enable row level security;
alter table application.comment_mentions force row level security;
create policy owner_only on application.comment_mentions using (
  (select application.is_system())
  or exists (select 1 from application.note_comments c where c.id = comment_id));

-- These two store the owner as text.
alter table application.share_tokens enable row level security;
alter table application.share_tokens force row level security;
create policy owner_only on application.share_tokens using (
  (select application.is_system()) or owner_id = (select application.current_owner_id())::text);

-- The owner of a template used to be whatever name the client sent. Give each one to the account
-- it names, or to the only account there is; anything else stays hidden, like notes without owner.
update note_templates t set owner_id = u.id::text from users u
  where t.owner_id is not null and t.owner_id !~ '^[0-9]+$' and t.owner_id in (u.username, u.email, u.oidc_sub);
update note_templates set owner_id = (select min(id)::text from users)
  where owner_id is not null and owner_id !~ '^[0-9]+$' and (select count(*) from users) = 1;

-- Templates without an owner are the built-in ones: everybody reads them.
alter table note_templates enable row level security;
alter table note_templates force row level security;
create policy read_own_and_shared on note_templates for select using (
  (select application.is_system()) or owner_id is null or owner_id = (select application.current_owner_id())::text);
create policy owner_only on note_templates using (
  (select application.is_system()) or owner_id = (select application.current_owner_id())::text);
