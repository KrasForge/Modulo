-- Signed decisions on staged Praxis effects (MODULO-02). The envelope is stored before it is
-- sent, so a lost response is retried with the same statement (Praxis answers a replay with
-- its stored receipt); praxis_response is the host's answer once it has accepted the decision.
-- Envelope and response together are the portable evidence attached to the task.
CREATE TABLE praxis_effect_decisions (
    id UUID PRIMARY KEY,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    process_id VARCHAR(128) NOT NULL,
    effect_process_id VARCHAR(128) NOT NULL,
    effect_id VARCHAR(128) NOT NULL,
    effect_version BIGINT NOT NULL,
    attempt_id VARCHAR(128) NOT NULL,
    outcome VARCHAR(16) NOT NULL CHECK (outcome IN ('APPROVE', 'REJECT')),
    envelope JSONB NOT NULL,
    status VARCHAR(16) NOT NULL DEFAULT 'signed' CHECK (status IN ('signed', 'accepted', 'refused')),
    praxis_response JSONB,
    refusal_code VARCHAR(100),
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (owner_id, effect_id, effect_version),
    FOREIGN KEY (owner_id, process_id) REFERENCES praxis_submissions(owner_id, process_id) ON DELETE CASCADE
);
CREATE INDEX idx_praxis_effect_decisions_process ON praxis_effect_decisions (owner_id, process_id, created_at DESC);
