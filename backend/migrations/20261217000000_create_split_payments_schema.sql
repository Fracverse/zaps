-- Split Payments Module Database Architecture
--
-- Entities implemented:
--   1. expense_categories
--   2. split_financial_retention_policies
--   3. split_payments
--   4. split_participants
--   5. split_bill_items
--   6. split_participant_allocations
--   7. split_invitations & split_invitation_redemptions
--   8. split_contributions (supports partial / multi-installment payments)
--   9. split_payment_transactions
--  10. split_refunds
--  11. split_payment_reminders
--  12. split_notifications
--  13. split_payment_audit_logs (append-only, hash-chained)
--
-- Integrity & Retention Protections:
--   - All monetary quantities are stored as BIGINT in lowest currency unit.
--   - Composite foreign keys guarantee child rows (allocations, contributions,
--     refunds, reminders) belong to the same split_payment_id.
--   - Confirmed financial records cannot have core ledger fields mutated.
--   - Refund triggers prevent cumulative refunds from exceeding contribution amounts.
--   - Financial tables enforce retention policies and legal holds on DELETE.
--   - Audit logs are strictly append-only (REVOKE + trigger).

-- ── Shared Helper Trigger Functions ──────────────────────────────────────────

CREATE OR REPLACE FUNCTION split_touch_updated_at()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

-- ── 1. Expense Categories ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS expense_categories (
    id          UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    created_by  UUID         REFERENCES users(id) ON DELETE SET NULL,
    slug        VARCHAR(64)  NOT NULL,
    name        VARCHAR(100) NOT NULL,
    description TEXT,
    icon        VARCHAR(64),
    color       VARCHAR(16),
    is_system   BOOLEAN      NOT NULL DEFAULT FALSE,
    is_active   BOOLEAN      NOT NULL DEFAULT TRUE,
    sort_order  INTEGER      NOT NULL DEFAULT 0,
    created_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT expense_categories_non_empty_name
        CHECK (length(trim(slug)) > 0 AND length(trim(name)) > 0),
    CONSTRAINT expense_categories_system_owner_check
        CHECK ((is_system = TRUE AND created_by IS NULL) OR is_system = FALSE)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_categories_system_slug
    ON expense_categories (lower(slug))
    WHERE is_system = TRUE;

CREATE UNIQUE INDEX IF NOT EXISTS idx_expense_categories_user_slug
    ON expense_categories (created_by, lower(slug))
    WHERE created_by IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_expense_categories_active_sort
    ON expense_categories (is_active, is_system DESC, sort_order ASC, name ASC);

CREATE INDEX IF NOT EXISTS idx_expense_categories_created_by
    ON expense_categories (created_by)
    WHERE created_by IS NOT NULL;

DROP TRIGGER IF EXISTS trg_expense_categories_updated_at ON expense_categories;
CREATE TRIGGER trg_expense_categories_updated_at
    BEFORE UPDATE ON expense_categories
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

INSERT INTO expense_categories (slug, name, description, icon, color, is_system, sort_order)
VALUES
    ('dining',        'Dining & Drinks',   'Restaurants, cafes, bars, and takeout',        'utensils',      '#F97316', TRUE, 10),
    ('groceries',     'Groceries',         'Supermarket and household food runs',          'shopping-cart', '#22C55E', TRUE, 20),
    ('travel',        'Travel & Rides',    'Flights, hotels, fuel, and ride-shares',       'plane',         '#3B82F6', TRUE, 30),
    ('utilities',     'Utilities & Bills', 'Electricity, internet, water, and telecoms',   'zap',           '#EAB308', TRUE, 40),
    ('rent',          'Rent & Housing',    'Shared rent, deposits, and home maintenance',  'home',          '#8B5CF6', TRUE, 50),
    ('entertainment', 'Entertainment',     'Tickets, streaming, games, and events',        'film',          '#EC4899', TRUE, 60),
    ('shopping',      'Shopping',          'Shared gifts, supplies, and retail purchases', 'shopping-bag',  '#14B8A6', TRUE, 70),
    ('healthcare',    'Healthcare',        'Medical, pharmacy, and wellness expenses',     'heart',         '#EF4444', TRUE, 80),
    ('other',         'Other',             'General uncategorized split expenses',         'grid',          '#64748B', TRUE, 999)
ON CONFLICT DO NOTHING;

-- ── 2. Financial Record Retention Policies ───────────────────────────────────

CREATE TABLE IF NOT EXISTS split_financial_retention_policies (
    entity_name        VARCHAR(64) PRIMARY KEY,
    retention_days     INTEGER     NOT NULL CHECK (retention_days >= 365),
    archive_after_days INTEGER     NOT NULL CHECK (archive_after_days > 0 AND archive_after_days <= retention_days),
    deletion_mode      VARCHAR(24) NOT NULL
                                   CHECK (deletion_mode IN ('NEVER_DELETE', 'ARCHIVE_ONLY', 'PURGE_AFTER_RETENTION')),
    allow_hard_delete  BOOLEAN     NOT NULL DEFAULT FALSE,
    legal_basis        TEXT        NOT NULL,
    created_at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

DROP TRIGGER IF EXISTS trg_split_retention_policies_updated_at ON split_financial_retention_policies;
CREATE TRIGGER trg_split_retention_policies_updated_at
    BEFORE UPDATE ON split_financial_retention_policies
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

INSERT INTO split_financial_retention_policies (
    entity_name, retention_days, archive_after_days, deletion_mode, allow_hard_delete, legal_basis
)
VALUES
    ('split_payments',             2555, 365, 'ARCHIVE_ONLY', FALSE, '7-year statutory financial & tax ledger retention'),
    ('split_contributions',        2555, 365, 'ARCHIVE_ONLY', FALSE, '7-year payment & partial-settlement evidentiary record'),
    ('split_payment_transactions', 2555, 365, 'NEVER_DELETE', FALSE, '7-year immutable settlement & blockchain reconciliation record'),
    ('split_refunds',              2555, 365, 'NEVER_DELETE', FALSE, '7-year dispute, chargeback, and refund compliance record'),
    ('split_payment_audit_logs',   2555, 730, 'NEVER_DELETE', FALSE, '7-year tamper-evident financial audit trail')
ON CONFLICT (entity_name) DO NOTHING;

-- ── 3. Split Payments ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_payments (
    id                       UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    creator_id               UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    category_id              UUID         REFERENCES expense_categories(id) ON DELETE SET NULL,
    circle_id                UUID         REFERENCES circles(id) ON DELETE SET NULL,
    title                    VARCHAR(160) NOT NULL,
    description              TEXT,
    reference                VARCHAR(64)  NOT NULL UNIQUE,
    idempotency_key          VARCHAR(128) UNIQUE,
    currency                 VARCHAR(16)  NOT NULL DEFAULT 'NGN',
    asset_issuer             VARCHAR(56),
    currency_scale           SMALLINT     NOT NULL DEFAULT 2 CHECK (currency_scale BETWEEN 0 AND 18),
    split_method             VARCHAR(24)  NOT NULL DEFAULT 'EQUAL'
                                          CHECK (split_method IN ('EQUAL', 'EXACT', 'PERCENTAGE', 'SHARES', 'ITEMIZED')),
    subtotal_amount          BIGINT       NOT NULL CHECK (subtotal_amount >= 0),
    tax_amount               BIGINT       NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    tip_amount               BIGINT       NOT NULL DEFAULT 0 CHECK (tip_amount >= 0),
    fee_amount               BIGINT       NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    discount_amount          BIGINT       NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    total_amount             BIGINT       NOT NULL CHECK (total_amount > 0),
    collected_amount         BIGINT       NOT NULL DEFAULT 0 CHECK (collected_amount >= 0),
    refunded_amount          BIGINT       NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
    allow_partial_payments   BOOLEAN      NOT NULL DEFAULT TRUE,
    min_partial_amount       BIGINT       CHECK (min_partial_amount IS NULL OR min_partial_amount > 0),
    max_partial_installments SMALLINT     CHECK (max_partial_installments IS NULL OR max_partial_installments > 0),
    destination_address      VARCHAR(56)  NOT NULL,
    status                   VARCHAR(24)  NOT NULL DEFAULT 'DRAFT'
                                          CHECK (status IN (
                                              'DRAFT',
                                              'ACTIVE',
                                              'PARTIALLY_PAID',
                                              'PAID',
                                              'SETTLED',
                                              'CANCELLED',
                                              'EXPIRED',
                                              'DISPUTED'
                                          )),
    due_at                   TIMESTAMPTZ,
    expires_at               TIMESTAMPTZ,
    settled_at               TIMESTAMPTZ,
    cancelled_at             TIMESTAMPTZ,
    receipt_url              TEXT,
    metadata                 JSONB        NOT NULL DEFAULT '{}'::jsonb,
    retention_until          TIMESTAMPTZ  NOT NULL DEFAULT (NOW() + INTERVAL '2555 days'),
    legal_hold               BOOLEAN      NOT NULL DEFAULT FALSE,
    archived_at              TIMESTAMPTZ,
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_payments_title_non_empty
        CHECK (length(trim(title)) > 0 AND length(trim(reference)) > 0),
    CONSTRAINT split_payments_total_breakdown_check
        CHECK (total_amount = subtotal_amount + tax_amount + tip_amount + fee_amount - discount_amount),
    CONSTRAINT split_payments_refund_within_collected
        CHECK (refunded_amount <= collected_amount),
    CONSTRAINT split_payments_min_partial_within_total
        CHECK (min_partial_amount IS NULL OR min_partial_amount <= total_amount),
    CONSTRAINT split_payments_expiry_after_due
        CHECK (expires_at IS NULL OR due_at IS NULL OR expires_at >= due_at)
);

CREATE INDEX IF NOT EXISTS idx_split_payments_creator_status_created
    ON split_payments (creator_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_payments_circle
    ON split_payments (circle_id, created_at DESC)
    WHERE circle_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_payments_category
    ON split_payments (category_id)
    WHERE category_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_payments_status_due
    ON split_payments (status, due_at)
    WHERE due_at IS NOT NULL AND status IN ('ACTIVE', 'PARTIALLY_PAID');

CREATE INDEX IF NOT EXISTS idx_split_payments_status_expires
    ON split_payments (status, expires_at)
    WHERE expires_at IS NOT NULL AND status IN ('DRAFT', 'ACTIVE', 'PARTIALLY_PAID');

CREATE INDEX IF NOT EXISTS idx_split_payments_retention_archive
    ON split_payments (retention_until, archived_at)
    WHERE archived_at IS NULL;

CREATE INDEX IF NOT EXISTS idx_split_payments_created_at
    ON split_payments (created_at DESC);

DROP TRIGGER IF EXISTS trg_split_payments_updated_at ON split_payments;
CREATE TRIGGER trg_split_payments_updated_at
    BEFORE UPDATE ON split_payments
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 4. Split Participants ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_participants (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id UUID         NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    user_id          UUID         REFERENCES users(id) ON DELETE RESTRICT,
    wallet_address   VARCHAR(56),
    display_name     VARCHAR(120),
    email            VARCHAR(255),
    phone            VARCHAR(32),
    role             VARCHAR(20)  NOT NULL DEFAULT 'PARTICIPANT'
                                  CHECK (role IN ('CREATOR', 'PAYER', 'PARTICIPANT', 'VIEWER')),
    share_type       VARCHAR(20)  NOT NULL DEFAULT 'EXACT'
                                  CHECK (share_type IN ('EQUAL', 'EXACT', 'PERCENTAGE', 'SHARES', 'ITEMIZED')),
    share_value      BIGINT       NOT NULL DEFAULT 0 CHECK (share_value >= 0),
    owed_amount      BIGINT       NOT NULL DEFAULT 0 CHECK (owed_amount >= 0),
    paid_amount      BIGINT       NOT NULL DEFAULT 0 CHECK (paid_amount >= 0),
    refunded_amount  BIGINT       NOT NULL DEFAULT 0 CHECK (refunded_amount >= 0),
    status           VARCHAR(24)  NOT NULL DEFAULT 'PENDING'
                                  CHECK (status IN (
                                      'INVITED',
                                      'PENDING',
                                      'PARTIALLY_PAID',
                                      'PAID',
                                      'OVERPAID',
                                      'REFUNDED',
                                      'DECLINED',
                                      'REMOVED'
                                  )),
    is_creator       BOOLEAN      NOT NULL DEFAULT FALSE,
    auto_settled     BOOLEAN      NOT NULL DEFAULT FALSE,
    joined_at        TIMESTAMPTZ,
    last_paid_at     TIMESTAMPTZ,
    settled_at       TIMESTAMPTZ,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_participants_identity_present
        CHECK (user_id IS NOT NULL OR wallet_address IS NOT NULL OR email IS NOT NULL OR phone IS NOT NULL),
    CONSTRAINT split_participants_refund_within_paid
        CHECK (refunded_amount <= paid_amount),
    CONSTRAINT split_participants_percentage_bps_bounds
        CHECK (share_type <> 'PERCENTAGE' OR share_value <= 10000),
    CONSTRAINT split_participants_split_id_pair_unique
        UNIQUE (split_payment_id, id)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_participants_unique_user
    ON split_participants (split_payment_id, user_id)
    WHERE user_id IS NOT NULL AND status <> 'REMOVED';

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_participants_unique_wallet
    ON split_participants (split_payment_id, lower(wallet_address))
    WHERE wallet_address IS NOT NULL AND status <> 'REMOVED';

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_participants_unique_email
    ON split_participants (split_payment_id, lower(email))
    WHERE email IS NOT NULL AND user_id IS NULL AND status <> 'REMOVED';

CREATE INDEX IF NOT EXISTS idx_split_participants_split_status
    ON split_participants (split_payment_id, status);

CREATE INDEX IF NOT EXISTS idx_split_participants_user_status
    ON split_participants (user_id, status, created_at DESC)
    WHERE user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_participants_wallet
    ON split_participants (lower(wallet_address), status)
    WHERE wallet_address IS NOT NULL;

DROP TRIGGER IF EXISTS trg_split_participants_updated_at ON split_participants;
CREATE TRIGGER trg_split_participants_updated_at
    BEFORE UPDATE ON split_participants
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 5. Bill Items ────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_bill_items (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id UUID         NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    category_id      UUID         REFERENCES expense_categories(id) ON DELETE SET NULL,
    name             VARCHAR(160) NOT NULL,
    description      TEXT,
    quantity         INTEGER      NOT NULL DEFAULT 1 CHECK (quantity > 0),
    unit_price       BIGINT       NOT NULL CHECK (unit_price >= 0),
    tax_amount       BIGINT       NOT NULL DEFAULT 0 CHECK (tax_amount >= 0),
    discount_amount  BIGINT       NOT NULL DEFAULT 0 CHECK (discount_amount >= 0),
    total_amount     BIGINT       NOT NULL CHECK (total_amount >= 0),
    sort_order       INTEGER      NOT NULL DEFAULT 0,
    metadata         JSONB        NOT NULL DEFAULT '{}'::jsonb,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_bill_items_name_non_empty
        CHECK (length(trim(name)) > 0),
    CONSTRAINT split_bill_items_total_check
        CHECK (total_amount = (quantity::bigint * unit_price) + tax_amount - discount_amount),
    CONSTRAINT split_bill_items_split_id_pair_unique
        UNIQUE (split_payment_id, id)
);

CREATE INDEX IF NOT EXISTS idx_split_bill_items_split_sort
    ON split_bill_items (split_payment_id, sort_order ASC, created_at ASC);

CREATE INDEX IF NOT EXISTS idx_split_bill_items_category
    ON split_bill_items (category_id)
    WHERE category_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_split_bill_items_updated_at ON split_bill_items;
CREATE TRIGGER trg_split_bill_items_updated_at
    BEFORE UPDATE ON split_bill_items
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 6. Participant Allocations ───────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_participant_allocations (
    id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id  UUID        NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    bill_item_id      UUID,
    participant_id    UUID        NOT NULL,
    allocation_type   VARCHAR(20) NOT NULL DEFAULT 'EQUAL'
                                  CHECK (allocation_type IN ('EQUAL', 'EXACT', 'PERCENTAGE', 'SHARES')),
    share_numerator   BIGINT      NOT NULL DEFAULT 1 CHECK (share_numerator >= 0),
    share_denominator BIGINT      NOT NULL DEFAULT 1 CHECK (share_denominator > 0),
    percentage_bps    INTEGER     CHECK (percentage_bps IS NULL OR (percentage_bps >= 0 AND percentage_bps <= 10000)),
    allocated_amount  BIGINT      NOT NULL CHECK (allocated_amount >= 0),
    notes             TEXT,
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT split_allocations_participant_fk
        FOREIGN KEY (split_payment_id, participant_id)
        REFERENCES split_participants(split_payment_id, id) ON DELETE RESTRICT,
    CONSTRAINT split_allocations_bill_item_fk
        FOREIGN KEY (split_payment_id, bill_item_id)
        REFERENCES split_bill_items(split_payment_id, id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_allocations_item_participant
    ON split_participant_allocations (bill_item_id, participant_id)
    WHERE bill_item_id IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_allocations_split_participant
    ON split_participant_allocations (split_payment_id, participant_id)
    WHERE bill_item_id IS NULL;

CREATE INDEX IF NOT EXISTS idx_split_allocations_split_participant_lookup
    ON split_participant_allocations (split_payment_id, participant_id);

DROP TRIGGER IF EXISTS trg_split_participant_allocations_updated_at ON split_participant_allocations;
CREATE TRIGGER trg_split_participant_allocations_updated_at
    BEFORE UPDATE ON split_participant_allocations
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 7. Invitations ───────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_invitations (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id UUID         NOT NULL REFERENCES split_payments(id) ON DELETE CASCADE,
    participant_id   UUID,
    inviter_id       UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    invite_type      VARCHAR(16)  NOT NULL DEFAULT 'direct'
                                  CHECK (invite_type IN ('direct', 'link')),
    invitee_user_id  UUID         REFERENCES users(id) ON DELETE SET NULL,
    invitee_address  VARCHAR(56),
    invitee_contact  VARCHAR(255),
    token_hash       VARCHAR(128),
    max_uses         INTEGER,
    use_count        INTEGER      NOT NULL DEFAULT 0,
    status           VARCHAR(20)  NOT NULL DEFAULT 'pending'
                                  CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'revoked')),
    message          TEXT,
    expires_at       TIMESTAMPTZ,
    responded_by     UUID         REFERENCES users(id) ON DELETE SET NULL,
    responded_at     TIMESTAMPTZ,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_invitations_participant_fk
        FOREIGN KEY (split_payment_id, participant_id)
        REFERENCES split_participants(split_payment_id, id) ON DELETE RESTRICT,
    CONSTRAINT split_invitations_type_target_check
        CHECK (
            (invite_type = 'direct' AND (invitee_user_id IS NOT NULL OR invitee_address IS NOT NULL OR invitee_contact IS NOT NULL) AND token_hash IS NULL)
            OR (invite_type = 'link' AND token_hash IS NOT NULL)
        ),
    CONSTRAINT split_invitations_uses_check
        CHECK (use_count >= 0 AND (max_uses IS NULL OR max_uses > 0) AND (max_uses IS NULL OR use_count <= max_uses))
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_invitations_token_hash
    ON split_invitations (token_hash)
    WHERE token_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_invitations_active_direct_user
    ON split_invitations (split_payment_id, invitee_user_id)
    WHERE invite_type = 'direct' AND invitee_user_id IS NOT NULL AND status = 'pending';

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_invitations_active_direct_address
    ON split_invitations (split_payment_id, lower(invitee_address))
    WHERE invite_type = 'direct' AND invitee_address IS NOT NULL AND status = 'pending';

CREATE INDEX IF NOT EXISTS idx_split_invitations_split_status
    ON split_invitations (split_payment_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_invitations_invitee_user
    ON split_invitations (invitee_user_id, status)
    WHERE invitee_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_invitations_status_expiry
    ON split_invitations (status, expires_at)
    WHERE status = 'pending' AND expires_at IS NOT NULL;

DROP TRIGGER IF EXISTS trg_split_invitations_updated_at ON split_invitations;
CREATE TRIGGER trg_split_invitations_updated_at
    BEFORE UPDATE ON split_invitations
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

CREATE TABLE IF NOT EXISTS split_invitation_redemptions (
    invitation_id UUID        NOT NULL REFERENCES split_invitations(id) ON DELETE CASCADE,
    user_id       UUID        NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    redeemed_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (invitation_id, user_id)
);

-- ── 8. Contributions (Supports Partial Payments) ─────────────────────────────

CREATE TABLE IF NOT EXISTS split_contributions (
    id                       UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id         UUID         NOT NULL,
    participant_id           UUID         NOT NULL,
    payer_user_id            UUID         REFERENCES users(id) ON DELETE RESTRICT,
    payer_address            VARCHAR(56),
    idempotency_key          VARCHAR(128) UNIQUE,
    reference                VARCHAR(64)  NOT NULL UNIQUE,
    amount                   BIGINT       NOT NULL CHECK (amount > 0),
    currency                 VARCHAR(16)  NOT NULL,
    is_partial               BOOLEAN      NOT NULL DEFAULT FALSE,
    installment_number       INTEGER      NOT NULL DEFAULT 1 CHECK (installment_number >= 1),
    remaining_balance_before BIGINT       CHECK (remaining_balance_before IS NULL OR remaining_balance_before >= 0),
    remaining_balance_after  BIGINT       CHECK (remaining_balance_after IS NULL OR remaining_balance_after >= 0),
    payment_method           VARCHAR(24)  NOT NULL DEFAULT 'STELLAR'
                                          CHECK (payment_method IN ('STELLAR', 'INTERNAL_BALANCE', 'CARD', 'BANK_TRANSFER', 'MANUAL_CASH')),
    status                   VARCHAR(24)  NOT NULL DEFAULT 'PENDING'
                                          CHECK (status IN (
                                              'PENDING',
                                              'PROCESSING',
                                              'CONFIRMED',
                                              'FAILED',
                                              'CANCELLED',
                                              'EXPIRED',
                                              'REFUNDED',
                                              'PARTIALLY_REFUNDED'
                                          )),
    failure_reason           TEXT,
    initiated_at             TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    confirmed_at             TIMESTAMPTZ,
    expires_at               TIMESTAMPTZ,
    metadata                 JSONB        NOT NULL DEFAULT '{}'::jsonb,
    retention_until          TIMESTAMPTZ  NOT NULL DEFAULT (NOW() + INTERVAL '2555 days'),
    created_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at               TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_contributions_participant_fk
        FOREIGN KEY (split_payment_id, participant_id)
        REFERENCES split_participants(split_payment_id, id) ON DELETE RESTRICT,
    CONSTRAINT split_contributions_payer_present
        CHECK (payer_user_id IS NOT NULL OR payer_address IS NOT NULL),
    CONSTRAINT split_contributions_confirmed_timestamp
        CHECK (status NOT IN ('CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED') OR confirmed_at IS NOT NULL),
    CONSTRAINT split_contributions_remaining_balance_monotonic
        CHECK (remaining_balance_before IS NULL OR remaining_balance_after IS NULL OR remaining_balance_after <= remaining_balance_before)
);

CREATE INDEX IF NOT EXISTS idx_split_contributions_split_created
    ON split_contributions (split_payment_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_contributions_participant_status
    ON split_contributions (participant_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_contributions_payer_user
    ON split_contributions (payer_user_id, created_at DESC)
    WHERE payer_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_contributions_open_expiry
    ON split_contributions (status, expires_at)
    WHERE status IN ('PENDING', 'PROCESSING') AND expires_at IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_contributions_retention
    ON split_contributions (retention_until);

DROP TRIGGER IF EXISTS trg_split_contributions_updated_at ON split_contributions;
CREATE TRIGGER trg_split_contributions_updated_at
    BEFORE UPDATE ON split_contributions
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 9. Payment Transactions ──────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_payment_transactions (
    id                  UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id    UUID         NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    contribution_id     UUID         REFERENCES split_contributions(id) ON DELETE RESTRICT,
    participant_id      UUID,
    payment_id          UUID         REFERENCES payments(id) ON DELETE RESTRICT,
    direction           VARCHAR(24)  NOT NULL DEFAULT 'INBOUND'
                                     CHECK (direction IN ('INBOUND', 'OUTBOUND_SETTLEMENT', 'REFUND')),
    rail                VARCHAR(24)  NOT NULL DEFAULT 'STELLAR'
                                     CHECK (rail IN ('STELLAR', 'INTERNAL_LEDGER', 'FIAT_GATEWAY', 'OFFCHAIN')),
    tx_hash             VARCHAR(128),
    external_reference  VARCHAR(128),
    source_address      VARCHAR(56),
    destination_address VARCHAR(56),
    amount              BIGINT       NOT NULL CHECK (amount > 0),
    fee_amount          BIGINT       NOT NULL DEFAULT 0 CHECK (fee_amount >= 0),
    currency            VARCHAR(16)  NOT NULL,
    asset_issuer        VARCHAR(56),
    stellar_ledger      BIGINT       CHECK (stellar_ledger IS NULL OR stellar_ledger > 0),
    status              VARCHAR(24)  NOT NULL DEFAULT 'PENDING'
                                     CHECK (status IN ('PENDING', 'SUBMITTED', 'CONFIRMED', 'FAILED', 'REVERSED')),
    error_code          VARCHAR(64),
    error_message       TEXT,
    raw_payload         JSONB        NOT NULL DEFAULT '{}'::jsonb,
    submitted_at        TIMESTAMPTZ,
    confirmed_at        TIMESTAMPTZ,
    retention_until     TIMESTAMPTZ  NOT NULL DEFAULT (NOW() + INTERVAL '2555 days'),
    created_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_transactions_participant_fk
        FOREIGN KEY (split_payment_id, participant_id)
        REFERENCES split_participants(split_payment_id, id) ON DELETE RESTRICT,
    CONSTRAINT split_transactions_inbound_requires_contribution
        CHECK (direction <> 'INBOUND' OR contribution_id IS NOT NULL),
    CONSTRAINT split_transactions_confirmed_timestamp
        CHECK (status <> 'CONFIRMED' OR confirmed_at IS NOT NULL)
);

-- Only one CONFIRMED transaction may claim a given on-chain/gateway tx_hash.
CREATE UNIQUE INDEX IF NOT EXISTS idx_split_transactions_confirmed_tx_hash
    ON split_payment_transactions (lower(tx_hash))
    WHERE tx_hash IS NOT NULL AND status = 'CONFIRMED';

CREATE INDEX IF NOT EXISTS idx_split_transactions_tx_hash_lookup
    ON split_payment_transactions (lower(tx_hash))
    WHERE tx_hash IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_transactions_split_created
    ON split_payment_transactions (split_payment_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_transactions_contribution
    ON split_payment_transactions (contribution_id, created_at DESC)
    WHERE contribution_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_transactions_participant
    ON split_payment_transactions (participant_id, created_at DESC)
    WHERE participant_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_transactions_pending
    ON split_payment_transactions (status, created_at ASC)
    WHERE status IN ('PENDING', 'SUBMITTED');

CREATE INDEX IF NOT EXISTS idx_split_transactions_payment_id
    ON split_payment_transactions (payment_id)
    WHERE payment_id IS NOT NULL;

DROP TRIGGER IF EXISTS trg_split_payment_transactions_updated_at ON split_payment_transactions;
CREATE TRIGGER trg_split_payment_transactions_updated_at
    BEFORE UPDATE ON split_payment_transactions
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 10. Refunds ──────────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_refunds (
    id                    UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id      UUID         NOT NULL,
    participant_id        UUID         NOT NULL,
    contribution_id       UUID         NOT NULL REFERENCES split_contributions(id) ON DELETE RESTRICT,
    refund_transaction_id UUID         REFERENCES split_payment_transactions(id) ON DELETE RESTRICT,
    requested_by          UUID         NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    approved_by           UUID         REFERENCES users(id) ON DELETE RESTRICT,
    idempotency_key       VARCHAR(128) UNIQUE,
    amount                BIGINT       NOT NULL CHECK (amount > 0),
    currency              VARCHAR(16)  NOT NULL,
    reason_code           VARCHAR(32)  NOT NULL
                                       CHECK (reason_code IN (
                                           'OVERPAYMENT',
                                           'SPLIT_CANCELLED',
                                           'ITEM_ADJUSTMENT',
                                           'DUPLICATE_PAYMENT',
                                           'DISPUTE_RESOLUTION',
                                           'USER_REQUEST',
                                           'OTHER'
                                       )),
    reason_detail         TEXT,
    destination_address   VARCHAR(56),
    tx_hash               VARCHAR(128),
    status                VARCHAR(24)  NOT NULL DEFAULT 'REQUESTED'
                                       CHECK (status IN (
                                           'REQUESTED',
                                           'APPROVED',
                                           'PROCESSING',
                                           'COMPLETED',
                                           'FAILED',
                                           'REJECTED',
                                           'CANCELLED'
                                       )),
    failure_reason        TEXT,
    requested_at          TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    approved_at           TIMESTAMPTZ,
    completed_at          TIMESTAMPTZ,
    retention_until       TIMESTAMPTZ  NOT NULL DEFAULT (NOW() + INTERVAL '2555 days'),
    created_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at            TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_refunds_participant_fk
        FOREIGN KEY (split_payment_id, participant_id)
        REFERENCES split_participants(split_payment_id, id) ON DELETE RESTRICT,
    CONSTRAINT split_refunds_completed_timestamp
        CHECK (status <> 'COMPLETED' OR completed_at IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS idx_split_refunds_split_status
    ON split_refunds (split_payment_id, status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_refunds_contribution
    ON split_refunds (contribution_id, status);

CREATE INDEX IF NOT EXISTS idx_split_refunds_participant
    ON split_refunds (participant_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_split_refunds_pending_work
    ON split_refunds (status, requested_at ASC)
    WHERE status IN ('REQUESTED', 'APPROVED', 'PROCESSING');

CREATE INDEX IF NOT EXISTS idx_split_refunds_requested_by
    ON split_refunds (requested_by, created_at DESC);

DROP TRIGGER IF EXISTS trg_split_refunds_updated_at ON split_refunds;
CREATE TRIGGER trg_split_refunds_updated_at
    BEFORE UPDATE ON split_refunds
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 11. Payment Reminders ────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_payment_reminders (
    id               UUID         PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id UUID         NOT NULL,
    participant_id   UUID         NOT NULL,
    created_by       UUID         REFERENCES users(id) ON DELETE SET NULL,
    reminder_type    VARCHAR(24)  NOT NULL DEFAULT 'UPCOMING'
                                  CHECK (reminder_type IN ('MANUAL', 'UPCOMING', 'DUE_TODAY', 'OVERDUE', 'PARTIAL_FOLLOWUP')),
    channel          VARCHAR(24)  NOT NULL DEFAULT 'IN_APP'
                                  CHECK (channel IN ('IN_APP', 'PUSH', 'EMAIL', 'SMS')),
    dedupe_key       VARCHAR(160),
    message          TEXT,
    scheduled_for    TIMESTAMPTZ  NOT NULL,
    sent_at          TIMESTAMPTZ,
    status           VARCHAR(20)  NOT NULL DEFAULT 'SCHEDULED'
                                  CHECK (status IN ('SCHEDULED', 'SENT', 'FAILED', 'CANCELLED', 'SKIPPED')),
    attempt_count    INTEGER      NOT NULL DEFAULT 0 CHECK (attempt_count >= 0),
    last_error       TEXT,
    created_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    updated_at       TIMESTAMPTZ  NOT NULL DEFAULT NOW(),
    CONSTRAINT split_reminders_participant_fk
        FOREIGN KEY (split_payment_id, participant_id)
        REFERENCES split_participants(split_payment_id, id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_reminders_dedupe
    ON split_payment_reminders (dedupe_key)
    WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_reminders_due_schedule
    ON split_payment_reminders (status, scheduled_for ASC)
    WHERE status = 'SCHEDULED';

CREATE INDEX IF NOT EXISTS idx_split_reminders_split_participant
    ON split_payment_reminders (split_payment_id, participant_id, created_at DESC);

DROP TRIGGER IF EXISTS trg_split_payment_reminders_updated_at ON split_payment_reminders;
CREATE TRIGGER trg_split_payment_reminders_updated_at
    BEFORE UPDATE ON split_payment_reminders
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 12. Notifications ────────────────────────────────────────────────────────

CREATE TABLE IF NOT EXISTS split_notifications (
    id                UUID        PRIMARY KEY DEFAULT gen_random_uuid(),
    split_payment_id  UUID        REFERENCES split_payments(id) ON DELETE CASCADE,
    participant_id    UUID        REFERENCES split_participants(id) ON DELETE SET NULL,
    recipient_user_id UUID        REFERENCES users(id) ON DELETE CASCADE,
    recipient_address VARCHAR(56),
    notification_type VARCHAR(40) NOT NULL
                                  CHECK (notification_type IN (
                                      'SPLIT_CREATED',
                                      'INVITATION_RECEIVED',
                                      'INVITATION_ACCEPTED',
                                      'INVITATION_DECLINED',
                                      'PARTIAL_PAYMENT_RECEIVED',
                                      'PAYMENT_RECEIVED',
                                      'SPLIT_SETTLED',
                                      'REFUND_REQUESTED',
                                      'REFUND_COMPLETED',
                                      'PAYMENT_REMINDER',
                                      'SPLIT_CANCELLED',
                                      'ALLOCATION_UPDATED'
                                  )),
    title             TEXT        NOT NULL,
    body              TEXT        NOT NULL,
    metadata          JSONB       NOT NULL DEFAULT '{}'::jsonb,
    dedupe_key        TEXT,
    is_read           BOOLEAN     NOT NULL DEFAULT FALSE,
    read_at           TIMESTAMPTZ,
    delivery_status   VARCHAR(20) NOT NULL DEFAULT 'PENDING'
                                  CHECK (delivery_status IN ('PENDING', 'DELIVERED', 'FAILED')),
    created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    CONSTRAINT split_notifications_recipient_present
        CHECK (recipient_user_id IS NOT NULL OR recipient_address IS NOT NULL)
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_split_notifications_dedupe
    ON split_notifications (dedupe_key)
    WHERE dedupe_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_notifications_user_unread
    ON split_notifications (recipient_user_id, is_read, created_at DESC)
    WHERE recipient_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_notifications_address_unread
    ON split_notifications (lower(recipient_address), is_read, created_at DESC)
    WHERE recipient_address IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_notifications_split
    ON split_notifications (split_payment_id, created_at DESC)
    WHERE split_payment_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_notifications_delivery_pending
    ON split_notifications (delivery_status, created_at ASC)
    WHERE delivery_status = 'PENDING';

DROP TRIGGER IF EXISTS trg_split_notifications_updated_at ON split_notifications;
CREATE TRIGGER trg_split_notifications_updated_at
    BEFORE UPDATE ON split_notifications
    FOR EACH ROW EXECUTE FUNCTION split_touch_updated_at();

-- ── 13. Split Payment Audit Logs (Append-Only, Tamper-Evident) ───────────────

CREATE TABLE IF NOT EXISTS split_payment_audit_logs (
    seq              BIGSERIAL   PRIMARY KEY,
    id               UUID        NOT NULL UNIQUE DEFAULT gen_random_uuid(),
    split_payment_id UUID        NOT NULL REFERENCES split_payments(id) ON DELETE RESTRICT,
    actor_user_id    UUID        REFERENCES users(id) ON DELETE RESTRICT,
    actor_address    TEXT        NOT NULL,
    action           VARCHAR(64) NOT NULL,
    entity_type      VARCHAR(48) NOT NULL,
    entity_id        UUID,
    before_state     JSONB,
    after_state      JSONB,
    details          JSONB       NOT NULL DEFAULT '{}'::jsonb,
    occurred_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    previous_hash    TEXT        NOT NULL,
    entry_hash       TEXT        NOT NULL,
    retention_until  TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '2555 days'),
    CONSTRAINT split_audit_logs_hashes_non_empty
        CHECK (entry_hash <> '' AND previous_hash <> '')
);

CREATE INDEX IF NOT EXISTS idx_split_audit_logs_split_seq
    ON split_payment_audit_logs (split_payment_id, seq DESC);

CREATE INDEX IF NOT EXISTS idx_split_audit_logs_actor
    ON split_payment_audit_logs (actor_user_id, occurred_at DESC)
    WHERE actor_user_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_audit_logs_entity
    ON split_payment_audit_logs (entity_type, entity_id, occurred_at DESC)
    WHERE entity_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_split_audit_logs_action
    ON split_payment_audit_logs (action, occurred_at DESC);

REVOKE UPDATE, DELETE, TRUNCATE ON split_payment_audit_logs FROM PUBLIC;

CREATE OR REPLACE FUNCTION split_payment_audit_logs_immutable()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'split_payment_audit_logs is append-only and immutable';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_split_payment_audit_logs_immutable ON split_payment_audit_logs;
CREATE TRIGGER trg_split_payment_audit_logs_immutable
    BEFORE UPDATE OR DELETE OR TRUNCATE ON split_payment_audit_logs
    FOR EACH STATEMENT EXECUTE FUNCTION split_payment_audit_logs_immutable();

-- ── Financial Integrity & Retention Enforcement Triggers ─────────────────────

-- Prevent hard-deleting financial records protected by retention policy or legal hold.
CREATE OR REPLACE FUNCTION split_enforce_financial_retention()
RETURNS TRIGGER AS $$
DECLARE
    v_allow_delete BOOLEAN := FALSE;
    v_has_hold     BOOLEAN := FALSE;
BEGIN
    IF TG_TABLE_NAME = 'split_payments' THEN
        v_has_hold := COALESCE(OLD.legal_hold, FALSE);
    END IF;

    IF v_has_hold THEN
        RAISE EXCEPTION 'Cannot delete % record % while legal_hold is active', TG_TABLE_NAME, OLD.id;
    END IF;

    SELECT allow_hard_delete
      INTO v_allow_delete
      FROM split_financial_retention_policies
     WHERE entity_name = TG_TABLE_NAME;

    IF NOT COALESCE(v_allow_delete, FALSE) THEN
        RAISE EXCEPTION 'Hard deletion of % record % is prohibited by financial retention policy', TG_TABLE_NAME, OLD.id;
    END IF;

    IF OLD.retention_until > NOW() THEN
        RAISE EXCEPTION 'Cannot delete % record % before retention_until (%)', TG_TABLE_NAME, OLD.id, OLD.retention_until;
    END IF;

    RETURN OLD;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_split_payments_retention ON split_payments;
CREATE TRIGGER trg_split_payments_retention
    BEFORE DELETE ON split_payments
    FOR EACH ROW EXECUTE FUNCTION split_enforce_financial_retention();

DROP TRIGGER IF EXISTS trg_split_contributions_retention ON split_contributions;
CREATE TRIGGER trg_split_contributions_retention
    BEFORE DELETE ON split_contributions
    FOR EACH ROW EXECUTE FUNCTION split_enforce_financial_retention();

DROP TRIGGER IF EXISTS trg_split_transactions_retention ON split_payment_transactions;
CREATE TRIGGER trg_split_transactions_retention
    BEFORE DELETE ON split_payment_transactions
    FOR EACH ROW EXECUTE FUNCTION split_enforce_financial_retention();

DROP TRIGGER IF EXISTS trg_split_refunds_retention ON split_refunds;
CREATE TRIGGER trg_split_refunds_retention
    BEFORE DELETE ON split_refunds
    FOR EACH ROW EXECUTE FUNCTION split_enforce_financial_retention();

-- Protect confirmed/completed ledger records from retroactive amount/entity tampering.
CREATE OR REPLACE FUNCTION split_protect_confirmed_financial_record()
RETURNS TRIGGER AS $$
BEGIN
    IF TG_TABLE_NAME = 'split_contributions' THEN
        IF OLD.status IN ('CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED') THEN
            IF NEW.split_payment_id IS DISTINCT FROM OLD.split_payment_id
               OR NEW.participant_id IS DISTINCT FROM OLD.participant_id
               OR NEW.amount IS DISTINCT FROM OLD.amount
               OR NEW.currency IS DISTINCT FROM OLD.currency
               OR NEW.reference IS DISTINCT FROM OLD.reference THEN
                RAISE EXCEPTION 'Confirmed split_contribution % ledger fields are immutable', OLD.id;
            END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'split_payment_transactions' THEN
        IF OLD.status = 'CONFIRMED' THEN
            IF NEW.split_payment_id IS DISTINCT FROM OLD.split_payment_id
               OR NEW.contribution_id IS DISTINCT FROM OLD.contribution_id
               OR NEW.direction IS DISTINCT FROM OLD.direction
               OR NEW.rail IS DISTINCT FROM OLD.rail
               OR NEW.amount IS DISTINCT FROM OLD.amount
               OR NEW.currency IS DISTINCT FROM OLD.currency
               OR NEW.tx_hash IS DISTINCT FROM OLD.tx_hash THEN
                RAISE EXCEPTION 'Confirmed split_payment_transaction % ledger fields are immutable', OLD.id;
            END IF;
        END IF;
    ELSIF TG_TABLE_NAME = 'split_refunds' THEN
        IF OLD.status = 'COMPLETED' THEN
            IF NEW.split_payment_id IS DISTINCT FROM OLD.split_payment_id
               OR NEW.participant_id IS DISTINCT FROM OLD.participant_id
               OR NEW.contribution_id IS DISTINCT FROM OLD.contribution_id
               OR NEW.amount IS DISTINCT FROM OLD.amount
               OR NEW.currency IS DISTINCT FROM OLD.currency THEN
                RAISE EXCEPTION 'Completed split_refund % ledger fields are immutable', OLD.id;
            END IF;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_split_contributions_immutable_confirmed ON split_contributions;
CREATE TRIGGER trg_split_contributions_immutable_confirmed
    BEFORE UPDATE ON split_contributions
    FOR EACH ROW EXECUTE FUNCTION split_protect_confirmed_financial_record();

DROP TRIGGER IF EXISTS trg_split_transactions_immutable_confirmed ON split_payment_transactions;
CREATE TRIGGER trg_split_transactions_immutable_confirmed
    BEFORE UPDATE ON split_payment_transactions
    FOR EACH ROW EXECUTE FUNCTION split_protect_confirmed_financial_record();

DROP TRIGGER IF EXISTS trg_split_refunds_immutable_completed ON split_refunds;
CREATE TRIGGER trg_split_refunds_immutable_completed
    BEFORE UPDATE ON split_refunds
    FOR EACH ROW EXECUTE FUNCTION split_protect_confirmed_financial_record();

-- Guarantee refunds belong to the contribution's split/participant/currency
-- and cumulative active/completed refunds never exceed the contribution amount.
CREATE OR REPLACE FUNCTION split_validate_refund_amount()
RETURNS TRIGGER AS $$
DECLARE
    v_contrib_amount      BIGINT;
    v_contrib_currency    VARCHAR(16);
    v_contrib_split_id    UUID;
    v_contrib_part_id     UUID;
    v_contrib_status      VARCHAR(24);
    v_existing_refund_sum BIGINT;
BEGIN
    SELECT amount, currency, split_payment_id, participant_id, status
      INTO v_contrib_amount, v_contrib_currency, v_contrib_split_id, v_contrib_part_id, v_contrib_status
      FROM split_contributions
     WHERE id = NEW.contribution_id
       FOR UPDATE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Contribution % not found for refund', NEW.contribution_id;
    END IF;

    IF v_contrib_status NOT IN ('CONFIRMED', 'PARTIALLY_REFUNDED', 'REFUNDED') THEN
        RAISE EXCEPTION 'Cannot create refund for contribution % in status %', NEW.contribution_id, v_contrib_status;
    END IF;

    IF NEW.split_payment_id <> v_contrib_split_id OR NEW.participant_id <> v_contrib_part_id THEN
        RAISE EXCEPTION 'Refund split_payment_id/participant_id does not match contribution %', NEW.contribution_id;
    END IF;

    IF NEW.currency <> v_contrib_currency THEN
        RAISE EXCEPTION 'Refund currency % does not match contribution currency %', NEW.currency, v_contrib_currency;
    END IF;

    IF NEW.status NOT IN ('REJECTED', 'CANCELLED', 'FAILED') THEN
        SELECT COALESCE(SUM(amount), 0)
          INTO v_existing_refund_sum
          FROM split_refunds
         WHERE contribution_id = NEW.contribution_id
           AND id <> NEW.id
           AND status NOT IN ('REJECTED', 'CANCELLED', 'FAILED');

        IF v_existing_refund_sum + NEW.amount > v_contrib_amount THEN
            RAISE EXCEPTION 'Cumulative refund amount (% + %) exceeds contribution amount (%)',
                v_existing_refund_sum, NEW.amount, v_contrib_amount;
        END IF;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_split_refunds_validate_amount ON split_refunds;
CREATE TRIGGER trg_split_refunds_validate_amount
    BEFORE INSERT OR UPDATE ON split_refunds
    FOR EACH ROW EXECUTE FUNCTION split_validate_refund_amount();

-- View identifying settled/closed splits eligible for cold archival under policy.
CREATE OR REPLACE VIEW v_split_payments_archival_candidates AS
SELECT
    sp.id,
    sp.reference,
    sp.creator_id,
    sp.status,
    sp.total_amount,
    sp.collected_amount,
    sp.refunded_amount,
    sp.currency,
    sp.settled_at,
    sp.cancelled_at,
    sp.retention_until,
    p.archive_after_days,
    NOW() >= COALESCE(sp.settled_at, sp.cancelled_at, sp.updated_at) + (p.archive_after_days || ' days')::INTERVAL AS is_archive_due
FROM split_payments sp
JOIN split_financial_retention_policies p
  ON p.entity_name = 'split_payments'
WHERE sp.archived_at IS NULL
  AND sp.legal_hold = FALSE
  AND sp.status IN ('SETTLED', 'CANCELLED', 'EXPIRED');
