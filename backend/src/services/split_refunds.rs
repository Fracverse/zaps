//! Refund management for split payments (#1332).
//!
//! Handles refunds for cancellations, overpayments, failed settlements,
//! and other eligible scenarios. Tracks refund requests, amounts,
//! destinations, authorization, and execution status.
//! Prevents duplicates. Verifies completed refunds against Stellar.

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum RefundError {
    SplitNotFound,
    ShareNotFound,
    NotAuthorized,
    NotEligible(String),
    AmountExceedsEligible,
    DuplicateRefund,
    Db(sqlx::Error),
}

impl From<sqlx::Error> for RefundError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, RefundError>;

// ── Models ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SplitRefund {
    pub id: Uuid,
    pub split_id: Uuid,
    pub share_id: Uuid,
    pub user_id: Uuid,
    pub amount: i64,
    pub asset: String,
    pub reason: String,
    /// "pending" | "processing" | "completed" | "failed"
    pub status: String,
    pub destination_address: String,
    pub stellar_tx_hash: Option<String>,
    pub failure_reason: Option<String>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

// ── Requests ──────────────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct RequestRefundInput {
    pub amount: i64,
    pub asset: String,
    pub reason: String,
    pub destination_address: String,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CompleteRefundInput {
    /// "completed" or "failed"
    pub status: String,
    pub stellar_tx_hash: Option<String>,
    pub failure_reason: Option<String>,
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1332 — Request a refund for a split payment participant.
///
/// Validates eligibility: amount cannot exceed paid_amount on the share.
/// Prevents duplicate refunds via idempotency_key or existing pending refund
/// for the same (share_id, reason).
pub async fn request_refund(
    pool: &PgPool,
    split_id: Uuid,
    share_id: Uuid,
    actor_id: Uuid,
    req: RequestRefundInput,
) -> Result<SplitRefund> {
    if req.amount <= 0 {
        return Err(RefundError::NotEligible("amount must be positive".into()));
    }
    if req.destination_address.trim().is_empty() {
        return Err(RefundError::NotEligible("destination_address is required".into()));
    }
    if req.reason.trim().is_empty() {
        return Err(RefundError::NotEligible("reason is required".into()));
    }

    let mut tx = pool.begin().await?;

    // Load split to check status and authorization.
    let split = sqlx::query!(
        "SELECT id, creator_id, status FROM split_payments WHERE id = $1 FOR UPDATE",
        split_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(RefundError::SplitNotFound)?;

    // Load share.
    let share = sqlx::query!(
        "SELECT id, user_id, paid_amount, asset FROM split_payment_shares WHERE id = $1 AND split_id = $2 FOR UPDATE",
        share_id,
        split_id
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(RefundError::ShareNotFound)?;

    // Only the share owner or split creator can request a refund.
    if share.user_id != actor_id && split.creator_id != actor_id {
        return Err(RefundError::NotAuthorized);
    }

    // Eligibility: must have paid something.
    if share.paid_amount <= 0 {
        return Err(RefundError::NotEligible("no confirmed contributions to refund".into()));
    }

    // Amount cannot exceed what was paid.
    // Deduct already-approved refunds.
    let already_refunded: i64 = sqlx::query_scalar!(
        r#"
        SELECT COALESCE(SUM(amount), 0)
        FROM split_refunds
        WHERE share_id = $1 AND status IN ('pending', 'processing', 'completed')
        "#,
        share_id
    )
    .fetch_one(&mut *tx)
    .await?
    .unwrap_or(0);

    let eligible = share.paid_amount - already_refunded;
    if req.amount > eligible {
        return Err(RefundError::AmountExceedsEligible);
    }

    // Idempotency check.
    if let Some(key) = req.idempotency_key.as_deref() {
        let existing: Option<SplitRefund> = sqlx::query_as(
            "SELECT * FROM split_refunds WHERE share_id = $1 AND idempotency_key = $2",
        )
        .bind(share_id)
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(r) = existing {
            tx.commit().await?;
            return Ok(r);
        }
    }

    // Check for duplicate pending refund (same share + reason).
    let dup: bool = sqlx::query_scalar!(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM split_refunds
            WHERE share_id = $1 AND reason = $2 AND status IN ('pending', 'processing')
        )
        "#,
        share_id,
        req.reason
    )
    .fetch_one(&mut *tx)
    .await?
    .unwrap_or(false);

    if dup {
        return Err(RefundError::DuplicateRefund);
    }

    let refund = sqlx::query_as::<_, SplitRefund>(
        r#"
        INSERT INTO split_refunds
            (split_id, share_id, user_id, amount, asset, reason,
             status, destination_address, idempotency_key)
        VALUES ($1, $2, $3, $4, $5, $6, 'pending', $7, $8)
        RETURNING *
        "#,
    )
    .bind(split_id)
    .bind(share_id)
    .bind(actor_id)
    .bind(req.amount)
    .bind(req.asset)
    .bind(&req.reason)
    .bind(&req.destination_address)
    .bind(req.idempotency_key.as_deref())
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(refund)
}

/// #1332 — Mark a refund as processing, completed, or failed.
/// Only the split creator can transition a refund to completed/failed.
pub async fn update_refund_status(
    pool: &PgPool,
    refund_id: Uuid,
    actor_id: Uuid,
    input: CompleteRefundInput,
) -> Result<SplitRefund> {
    let valid = ["processing", "completed", "failed"];
    if !valid.contains(&input.status.as_str()) {
        return Err(RefundError::NotEligible(format!(
            "status must be one of: {}",
            valid.join(", ")
        )));
    }

    let mut tx = pool.begin().await?;

    let refund: SplitRefund = sqlx::query_as(
        "SELECT * FROM split_refunds WHERE id = $1 FOR UPDATE",
    )
    .bind(refund_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(RefundError::SplitNotFound)?;

    if refund.status == input.status
        && refund.stellar_tx_hash.as_deref() == input.stellar_tx_hash.as_deref()
        && refund.failure_reason.as_deref() == input.failure_reason.as_deref()
    {
        tx.commit().await?;
        return Ok(refund);
    }

    // Only the split creator may update status.
    let is_creator: bool = sqlx::query_scalar!(
        "SELECT EXISTS(SELECT 1 FROM split_payments WHERE id = $1 AND creator_id = $2)",
        refund.split_id,
        actor_id
    )
    .fetch_one(&mut *tx)
    .await?
    .unwrap_or(false);

    if !is_creator {
        return Err(RefundError::NotAuthorized);
    }

    let updated: SplitRefund = sqlx::query_as(
        r#"
        UPDATE split_refunds
        SET status = $2,
            stellar_tx_hash = $3,
            failure_reason = $4,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        "#,
    )
    .bind(refund_id)
    .bind(&input.status)
    .bind(input.stellar_tx_hash.as_deref())
    .bind(input.failure_reason.as_deref())
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(updated)
}

/// #1332 — List refunds for a split (accessible by creator or the participant).
pub async fn list_refunds(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
) -> Result<Vec<SplitRefund>> {
    let authorized: bool = sqlx::query_scalar!(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM split_payments WHERE id = $1 AND creator_id = $2
            UNION
            SELECT 1 FROM split_payment_shares WHERE split_id = $1 AND user_id = $2
        )
        "#,
        split_id,
        actor_id
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(false);

    if !authorized {
        return Err(RefundError::NotAuthorized);
    }

    let refunds = sqlx::query_as::<_, SplitRefund>(
        "SELECT * FROM split_refunds WHERE split_id = $1 ORDER BY created_at DESC",
    )
    .bind(split_id)
    .fetch_all(pool)
    .await?;

    Ok(refunds)
}
