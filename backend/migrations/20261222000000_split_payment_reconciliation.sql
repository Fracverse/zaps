CREATE TABLE IF NOT EXISTS split_reconciliation_records (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    split_id UUID NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    record_type VARCHAR(32) NOT NULL,
    local_record_id UUID NOT NULL,
    tx_hash VARCHAR(128),
    local_state VARCHAR(32) NOT NULL,
    on_chain_state VARCHAR(32) NOT NULL,
    discrepancy VARCHAR(32) NOT NULL
        CHECK (discrepancy IN ('none', 'missing', 'delayed', 'duplicate', 'failed', 'inconsistent')),
    details TEXT NOT NULL DEFAULT '',
    checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (record_type, local_record_id)
);

CREATE INDEX IF NOT EXISTS idx_split_reconciliation_split_checked
    ON split_reconciliation_records (split_id, checked_at DESC);
