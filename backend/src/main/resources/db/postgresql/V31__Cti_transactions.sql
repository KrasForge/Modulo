-- Value movement as a first-class CTI record.
--
-- Wallets were already identities, but a transfer between them had nowhere to live, so funding
-- chains, sweeps and exchange touchpoints could only be written as prose. A transaction record
-- carries the chain, the transaction id, the amount and the counterparty, and links to the wallet
-- at each end, which makes a money trail something you can query and draw instead of read.
--
-- The kind list is a CHECK constraint, so a new kind needs this migration even though the rest of
-- the vocabulary is data-driven from shared/cti/cti-taxonomy.v1.json.
ALTER TABLE cti_objects DROP CONSTRAINT cti_objects_kind_check;
ALTER TABLE cti_objects ADD CONSTRAINT cti_objects_kind_check CHECK (kind IN (
    'actor','identity','infrastructure','malware','indicator','campaign','victim',
    'lead','watch','enrichment','disclosure','transaction'));

-- Transactions are workflow records: STIX 2.1 has no object for a value transfer, so they are
-- never exported. They are still drawn in the graph by default, because unlike a lead a transfer
-- is a real link between two wallets rather than analyst bookkeeping.

-- The exchange-touchpoints and unlinked-transactions saved views read these two attributes, and
-- a case accumulates far more transfers than any other kind, so index them.
CREATE INDEX idx_cti_objects_transaction_movement ON cti_objects ((attributes ->> 'movement'))
    WHERE kind = 'transaction';
CREATE INDEX idx_cti_objects_transaction_chain ON cti_objects ((attributes ->> 'chain'))
    WHERE kind = 'transaction';

-- open-leads and stale-leads now exclude rows marked as a task, and open-tasks selects them.
CREATE INDEX idx_cti_objects_lead_type ON cti_objects ((attributes ->> 'leadType'))
    WHERE kind = 'lead';
