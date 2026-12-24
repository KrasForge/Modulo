-- Search in the text of notes (#46). A row policy keeps PostgreSQL from using a text index: LIKE could
-- tell something about rows the policy hides, so it only runs after the policy, on every note of the
-- owner. The text is therefore here a second time, in a table without a policy. It is read through
-- application.search_notes alone, which checks the owner itself.
create extension if not exists pg_trgm;

create table application.note_search (
  note_id bigint primary key references application.notes(note_id) on delete cascade,
  owner_id bigint not null,
  updated_at timestamp,
  body text not null
);
comment on table application.note_search is 'Copy of the text of notes. No row policy: read it through application.search_notes only.';

-- The parts are separated by a character that no query contains, so nothing matches across them.
create function application.note_search_body(title text, content text, markdown text) returns text
language sql immutable parallel safe as $$
  select lower(coalesce(title, '') || E'\x01' || coalesce(content, '')
    || case when markdown is null or markdown = content then '' else E'\x01' || markdown end)
$$;

insert into application.note_search (note_id, owner_id, updated_at, body)
  select note_id, user_id, updated_at, application.note_search_body(title, content, markdown_content)
  from application.notes where user_id is not null;

create index note_search_text on application.note_search using gin (body gin_trgm_ops);
create index note_search_recent on application.note_search (owner_id, updated_at desc nulls last, note_id desc);

create function application.copy_note_to_search() returns trigger
language plpgsql security definer set search_path = application, public, pg_temp as $$
begin
  if tg_op = 'UPDATE' and (new.user_id, new.updated_at, new.title, new.content, new.markdown_content)
      is not distinct from (old.user_id, old.updated_at, old.title, old.content, old.markdown_content) then
    return null;
  end if;
  if new.user_id is null then
    delete from application.note_search where note_id = new.note_id;
    return null;
  end if;
  insert into application.note_search (note_id, owner_id, updated_at, body)
    values (new.note_id, new.user_id, new.updated_at, application.note_search_body(new.title, new.content, new.markdown_content))
    on conflict (note_id) do update set owner_id = excluded.owner_id, updated_at = excluded.updated_at, body = excluded.body;
  return null;
end $$;
-- Without a list of columns, which would keep later migrations from changing their type.
create trigger copy_note_to_search after insert or update on application.notes for each row execute function application.copy_note_to_search();

-- The notes of one owner that contain the text, last changed first. p_most null means all of them.
create function application.search_notes(p_owner bigint, p_text text, p_most integer) returns table (note_id bigint)
language plpgsql stable security definer
set search_path = application, public, pg_temp set plan_cache_mode = force_custom_plan as $$
declare
  pattern text := '%' || replace(replace(replace(lower(p_text), '\', '\\'), '%', '\%'), '_', '\_') || '%';
  recent bigint[];
begin
  if p_owner is null or coalesce(p_text, '') = '' then return; end if;
  if not application.is_system() and p_owner is distinct from application.current_owner_id() then return; end if;
  -- A common text is in enough of the last notes, and the index would find far too many.
  if p_most is not null then
    recent := array(
      select last.note_id from (
        select s.note_id, s.updated_at, s.body from application.note_search s
        where s.owner_id = p_owner order by s.updated_at desc nulls last, s.note_id desc limit 2000) last
      where last.body like pattern order by last.updated_at desc nulls last, last.note_id desc limit p_most);
    if cardinality(recent) = p_most then return query select unnest(recent); return; end if;
  end if;
  return query select s.note_id from application.note_search s
    where s.owner_id = p_owner and s.body like pattern
    order by s.updated_at desc nulls last, s.note_id desc limit p_most;
end $$;
