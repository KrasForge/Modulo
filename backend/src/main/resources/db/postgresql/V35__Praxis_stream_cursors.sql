-- Durable Praxis event bridge (MODULO-01). Modulo consumes each submitted process's
-- SSE stream from praxis.host and keeps its position in praxis_stream_cursors. Every
-- event is written to the praxis_stream_events outbox in the same transaction that
-- advances last_cursor, so a crash at any point resumes after the last committed event:
-- nothing is skipped, and the (owner_id, process_id, cursor) key keeps a replayed event
-- from being stored twice. Clients receive outbox rows on /user/queue/praxis and catch
-- up with GET /api/praxis/stream?after=<id> after a reconnect.
CREATE TABLE praxis_stream_cursors (
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    process_id VARCHAR(128) NOT NULL,
    on_behalf_of VARCHAR(200) NOT NULL,
    last_cursor BIGINT NOT NULL DEFAULT 0 CHECK (last_cursor >= 0),
    state VARCHAR(16) NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'finished', 'failed')),
    attempts INT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    lease_owner VARCHAR(64),
    leased_until TIMESTAMPTZ,
    last_error VARCHAR(100),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (owner_id, process_id)
);
CREATE INDEX idx_praxis_stream_cursors_due ON praxis_stream_cursors (next_attempt_at) WHERE state = 'active';

CREATE TABLE praxis_stream_events (
    id BIGSERIAL PRIMARY KEY,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    process_id VARCHAR(128) NOT NULL,
    cursor BIGINT NOT NULL,
    event_type VARCHAR(100) NOT NULL,
    event JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    delivered_at TIMESTAMPTZ,
    delivery_attempts INT NOT NULL DEFAULT 0,
    next_attempt_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE (owner_id, process_id, cursor)
);
CREATE INDEX idx_praxis_stream_events_undelivered ON praxis_stream_events (next_attempt_at) WHERE delivered_at IS NULL;
CREATE INDEX idx_praxis_stream_events_owner ON praxis_stream_events (owner_id, id);
