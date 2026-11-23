-- Bank connections through Enable Banking (PSD2 account information).
-- Only connection metadata is kept: which bank session and account ids belong
-- to which user, and when the consent expires. Balances and transactions are
-- relayed to the client and never stored here; no bank credentials exist.
CREATE TABLE bank_auth_requests (
    state VARCHAR(64) PRIMARY KEY,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    aspsp_name VARCHAR(256) NOT NULL,
    aspsp_country VARCHAR(2) NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE bank_sessions (
    session_id VARCHAR(64) PRIMARY KEY,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    aspsp_name VARCHAR(256) NOT NULL,
    aspsp_country VARCHAR(2) NOT NULL,
    valid_until TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX bank_sessions_owner_idx ON bank_sessions(owner_id);

CREATE TABLE bank_session_accounts (
    account_uid VARCHAR(64) PRIMARY KEY,
    session_id VARCHAR(64) NOT NULL REFERENCES bank_sessions(session_id) ON DELETE CASCADE,
    owner_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX bank_session_accounts_owner_idx ON bank_session_accounts(owner_id);
