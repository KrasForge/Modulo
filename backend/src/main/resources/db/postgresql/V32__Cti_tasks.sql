-- Tasks become their own kind.
--
-- An action and an open question are different work, but both were stored as a lead with a
-- leadType flag. That gave them one tab, one set of counts and one queue, so the investigation
-- list was crowded by things that were really a to-do list.
ALTER TABLE cti_objects DROP CONSTRAINT cti_objects_kind_check;
ALTER TABLE cti_objects ADD CONSTRAINT cti_objects_kind_check CHECK (kind IN (
    'actor','identity','infrastructure','malware','indicator','campaign','victim',
    'lead','watch','enrichment','disclosure','transaction','task'));

-- Carry the existing rows over. The dedupe key is the name for both kinds, and uniqueness is
-- per (owner, kind, natural_key), so changing the kind cannot collide with another lead.
UPDATE cti_objects
   SET kind = 'task',
       attributes = attributes - 'leadType'
 WHERE kind = 'lead'
   AND attributes ->> 'leadType' = 'task';

-- Any lead that kept the flag for another reason loses it: the kind now carries that meaning.
UPDATE cti_objects
   SET attributes = attributes - 'leadType'
 WHERE kind = 'lead'
   AND attributes ? 'leadType';

-- The change journal keeps each entry's kind, so old rows stay readable as the lead they were.

DROP INDEX IF EXISTS idx_cti_objects_lead_type;
