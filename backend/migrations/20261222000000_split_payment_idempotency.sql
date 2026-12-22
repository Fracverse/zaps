CREATE TABLE IF NOT EXISTS split_idempotency_records (
    id UUID PRIMARY KEY,
    scope TEXT NOT NULL,
    operation TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    request_hash TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'in_progress',
    response_status INTEGER,
    response_body TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    completed_at TIMESTAMPTZ,
    UNIQUE (scope, operation, idempotency_key)
);

CREATE INDEX IF NOT EXISTS split_idempotency_retention_idx
    ON split_idempotency_records (created_at);
