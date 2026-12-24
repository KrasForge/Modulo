-- A capture made without a connection is sent again until its answer arrives. Its key makes that one note and one file.
ALTER TABLE application.notes ADD COLUMN client_key VARCHAR(64);
CREATE UNIQUE INDEX notes_owner_client_key ON application.notes (user_id, client_key) WHERE client_key IS NOT NULL;

ALTER TABLE application.attachments ADD COLUMN client_key VARCHAR(64);
CREATE UNIQUE INDEX attachments_note_client_key ON application.attachments (note_id, client_key) WHERE client_key IS NOT NULL;
