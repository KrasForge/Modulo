-- Found by the latency gate (#46) with 100,000 notes of one owner: every lookup of a note's links read
-- the whole table, and every page of the note list sorted all notes of the owner.
create index if not exists note_links_source on application.note_links (source_note_id);
create index if not exists note_links_target on application.note_links (target_note_id);
create index if not exists note_tags_tag on application.note_tags (tag_id);
create index if not exists notes_owner_list on application.notes (user_id, last_viewed_at desc nulls last, updated_at desc);
