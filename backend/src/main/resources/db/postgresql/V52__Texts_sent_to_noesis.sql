-- How many texts of an owner went to Noesis on one day; the limit is modulo.noesis.embeddings.texts-per-day.
ALTER TABLE application.knowledge_preferences ADD COLUMN remote_day DATE;
ALTER TABLE application.knowledge_preferences ADD COLUMN remote_texts INTEGER NOT NULL DEFAULT 0;
