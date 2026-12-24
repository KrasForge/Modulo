-- The same rule as in V38: both notes of a link have to be readable. PostgreSQL answered the two EXISTS
-- by reading all notes into a hash table first, 0.2 s with 100,000 notes even for one page of links. It
-- does not do that with a scalar subquery, which looks up the two notes of each link. NULL hides the row.
alter policy owner_only on application.note_links using (
  (select application.is_system())
  or ((select true from application.notes n where n.note_id = source_note_id)
      and (select true from application.notes n where n.note_id = target_note_id)));
