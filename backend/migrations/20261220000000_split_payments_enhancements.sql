-- Split payments enhancements: privacy/access, settlement, search, and real-time events
-- Covers issues #1331, #1334, #1335, #1336

-- Add optional category column for split payment search & filtering (#1335)
ALTER TABLE IF EXISTS split_payments
    ADD COLUMN IF NOT EXISTS category VARCHAR(64);

CREATE INDEX IF NOT EXISTS idx_split_payments_category
    ON split_payments (category)
    WHERE category IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_payments_created_at_desc
    ON split_payments (created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_payments_title_lower
    ON split_payments (LOWER(title));

CREATE INDEX IF NOT EXISTS idx_split_payment_installments_tx_ref
    ON split_payment_installments (tx_reference);

-- Settlement records (#1334)
CREATE TABLE IF NOT EXISTS split_payment_settlements (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    split_id UUID NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    total_allocated BIGINT NOT NULL CHECK (total_allocated >= 0),
    total_verified_paid BIGINT NOT NULL CHECK (total_verified_paid >= 0),
    total_outstanding BIGINT NOT NULL CHECK (total_outstanding >= 0),
    total_overpaid BIGINT NOT NULL CHECK (total_overpaid >= 0),
    status VARCHAR(20) NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending', 'finalized')),
    settled_by UUID REFERENCES users(id) ON DELETE SET NULL,
    reconciliation JSONB NOT NULL DEFAULT '[]'::jsonb,
    is_immutable BOOLEAN NOT NULL DEFAULT FALSE,
    settled_at TIMESTAMP NOT NULL DEFAULT NOW(),
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_payment_settlements_finalized_split
    ON split_payment_settlements (split_id)
    WHERE status = 'finalized';

CREATE INDEX IF NOT EXISTS idx_split_payment_settlements_split
    ON split_payment_settlements (split_id, created_at DESC);

-- Settlement events log (#1334)
CREATE TABLE IF NOT EXISTS split_payment_settlement_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    split_id UUID NOT NULL REFERENCES split_payments(id) ON DELETE CASCADE,
    settlement_id UUID REFERENCES split_payment_settlements(id) ON DELETE RESTRICT,
    event_type VARCHAR(50) NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_split_settlement_events_split
    ON split_payment_settlement_events (split_id, created_at DESC);

-- Enforce immutability of finalized settlement records at the DB level (#1334)
CREATE OR REPLACE FUNCTION prevent_finalized_settlement_mutation()
RETURNS TRIGGER AS $$
BEGIN
    IF OLD.is_immutable = TRUE OR OLD.status = 'finalized' THEN
        RAISE EXCEPTION 'finalized split settlement records are immutable';
    END IF;
    IF TG_OP = 'DELETE' THEN
        RETURN OLD;
    END IF;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_split_settlements_immutable ON split_payment_settlements;
CREATE TRIGGER trg_split_settlements_immutable
    BEFORE UPDATE OR DELETE ON split_payment_settlements
    FOR EACH ROW EXECUTE FUNCTION prevent_finalized_settlement_mutation();

-- Real-time event log for SSE reconnection, deduplication & fallback sync (#1331)
CREATE TABLE IF NOT EXISTS split_payment_realtime_events (
    seq BIGSERIAL PRIMARY KEY,
    event_id UUID NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    split_id UUID NOT NULL REFERENCES split_payments(id) ON DELETE CASCADE,
    event_type VARCHAR(64) NOT NULL,
    actor_id UUID REFERENCES users(id) ON DELETE SET NULL,
    target_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    dedupe_key VARCHAR(160) UNIQUE,
    sensitive BOOLEAN NOT NULL DEFAULT FALSE,
    payload JSONB NOT NULL DEFAULT '{}'::jsonb,
    created_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_split_realtime_events_split_seq
    ON split_payment_realtime_events (split_id, seq ASC);
