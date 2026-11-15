-- Findings become their own kind.
--
-- An investigation produces conclusions that are not objects in the threat estate: a reusable
-- method, a negative result, a correction that withdraws an earlier reading, an assessment that
-- rests on several records at once. Until now those lived in an object's description or in a note,
-- which made them unsearchable, uncountable and invisible to anyone reading the graph — and a
-- withdrawn reading in particular has to be findable, or it gets re-derived.
ALTER TABLE cti_objects DROP CONSTRAINT cti_objects_kind_check;
ALTER TABLE cti_objects ADD CONSTRAINT cti_objects_kind_check CHECK (kind IN (
    'actor','identity','infrastructure','malware','indicator','campaign','victim',
    'lead','watch','enrichment','disclosure','transaction','task','finding'));

-- Nothing is migrated into the new kind. Existing findings are prose inside descriptions and notes,
-- and no flag marks them, so there is no safe automatic rule: moving them is analyst work.
-- The change journal keeps each entry's kind, so older rows stay readable as what they were.
