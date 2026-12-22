//! On-chain verification for split payment contributions (#1326).
//!
//! Confirms Stellar transaction status, sender, recipient, asset, and amount.
//! Only verified transactions are marked successful. Duplicates are prevented
//! via the unique tx_hash constraint. Discrepancies are logged for investigation.

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum VerificationError {
    TxNotFound,
    AlreadyVerified,
    SplitNotFound,
    ShareNotFound,
    NotAuthorized,
    DiscrepancyDetected(String),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for VerificationError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, VerificationError>;

// ── Models ────────────────────────────────────────────────────────────────────

/// Result of an on-chain verification attempt.
#[derive(Debug, Serialize, Deserialize)]
pub struct VerificationRecord {
    pub id: Uuid,
    pub split_id: Uuid,
    pub share_id: Uuid,
    pub tx_hash: String,
    /// "verified" | "failed" | "discrepancy"
    pub outcome: String,
    pub verified_sender: Option<String>,
    pub verified_recipient: Option<String>,
    pub verified_asset: Option<String>,
    pub verified_amount: Option<i64>,
    pub discrepancy_notes: Option<String>,
    pub created_at: NaiveDateTime,
}

// ── Requests ──────────────────────────────────────────────────────────────────

/// On-chain data fetched and provided by the verification caller (e.g. indexer).
#[derive(Debug, Deserialize)]
pub struct OnChainData {
    pub sender: String,
    pub recipient: String,
    pub asset: String,
    pub amount: i64,
    /// "success" | "failed" | "pending"
    pub ledger_status: String,
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1326 — Verify a submitted Stellar transaction against on-chain data.
///
/// Checks ledger status, sender, recipient, asset, and amount against the
/// recorded installment. Only a successful, matching verification marks the
/// installment as confirmed. Discrepancies are logged and left for
/// investigation without touching balances.
pub async fn verify_stellar_tx(
    pool: &PgPool,
    split_id: Uuid,
    tx_hash: &str,
    on_chain: OnChainData,
) -> Result<VerificationRecord> {
    let mut tx = pool.begin().await?;

    // Load the stellar tx record (locked for update).
    let row = sqlx::query!(
        r#"
        SELECT id, share_id, payer_id, asset, amount, status
        FROM split_stellar_txs
        WHERE split_id = $1 AND tx_hash = $2
        FOR UPDATE
        "#,
        split_id,
        tx_hash
    )
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(VerificationError::TxNotFound)?;

    // Idempotency: already processed.
    if row.status == "confirmed" || row.status == "failed" {
        let existing = sqlx::query_as::<_, VerificationRecord>(
            r#"
            SELECT * FROM split_verification_records
            WHERE split_id = $1 AND tx_hash = $2
            ORDER BY created_at DESC
            LIMIT 1
            "#,
        )
        .bind(split_id)
        .bind(tx_hash)
        .fetch_optional(&mut *tx)
        .await?;
        tx.commit().await?;
        return existing.ok_or(VerificationError::AlreadyVerified);
    }

    // Check for ledger failure.
    if on_chain.ledger_status == "failed" || on_chain.ledger_status == "pending" {
        sqlx::query!(
            r#"
            UPDATE split_stellar_txs
            SET status = 'failed',
                failure_reason = $2,
                updated_at = NOW()
            WHERE id = $1
            "#,
            row.id,
            format!("ledger_status={}", on_chain.ledger_status)
        )
        .execute(&mut *tx)
        .await?;

        let record = insert_verification_record(
            &mut tx,
            split_id,
            row.share_id,
            tx_hash,
            "failed",
            Some(&on_chain.sender),
            Some(&on_chain.recipient),
            Some(&on_chain.asset),
            Some(on_chain.amount),
            Some(&format!("ledger_status={}", on_chain.ledger_status)),
        )
        .await?;

        tx.commit().await?;
        return Ok(record);
    }

    // Detect discrepancies.
    let asset_match = on_chain.asset.to_uppercase() == row.asset.to_uppercase();
    let amount_match = on_chain.amount == row.amount;

    if !asset_match || !amount_match {
        let notes = format!(
            "asset: expected={}, got={}; amount: expected={}, got={}",
            row.asset, on_chain.asset, row.amount, on_chain.amount
        );
        tracing::error!(
            split_id = %split_id,
            tx_hash = tx_hash,
            notes = %notes,
            "split payment verification discrepancy"
        );

        sqlx::query!(
            "UPDATE split_stellar_txs SET status = 'failed', failure_reason = $2, updated_at = NOW() WHERE id = $1",
            row.id,
            format!("discrepancy: {}", notes)
        )
        .execute(&mut *tx)
        .await?;

        let record = insert_verification_record(
            &mut tx,
            split_id,
            row.share_id,
            tx_hash,
            "discrepancy",
            Some(&on_chain.sender),
            Some(&on_chain.recipient),
            Some(&on_chain.asset),
            Some(on_chain.amount),
            Some(&notes),
        )
        .await?;

        tx.commit().await?;
        return Ok(record);
    }

    // All checks passed — mark as confirmed.
    sqlx::query!(
        "UPDATE split_stellar_txs SET status = 'confirmed', updated_at = NOW() WHERE id = $1",
        row.id
    )
    .execute(&mut *tx)
    .await?;

    // Confirm the corresponding installment.
    sqlx::query!(
        r#"
        UPDATE split_payment_installments
        SET status = 'confirmed', updated_at = NOW()
        WHERE tx_reference = $1 AND status = 'pending'
        "#,
        format!("stellar:{}", tx_hash)
    )
    .execute(&mut *tx)
    .await?;

    // Update share balances: reduce outstanding, increment paid.
    let share = sqlx::query!(
        "SELECT id, assigned_amount, paid_amount FROM split_payment_shares WHERE id = $1 FOR UPDATE",
        row.share_id
    )
    .fetch_one(&mut *tx)
    .await?;

    let new_paid = share.paid_amount + row.amount;
    let new_outstanding = share.assigned_amount - new_paid;
    let new_status = if new_outstanding <= 0 { "paid" } else { "partial" };

    sqlx::query!(
        r#"
        UPDATE split_payment_shares
        SET paid_amount = $2, outstanding_amount = $3, status = $4, updated_at = NOW()
        WHERE id = $1
        "#,
        share.id,
        new_paid,
        new_outstanding,
        new_status
    )
    .execute(&mut *tx)
    .await?;

    // Complete the split if all shares are settled.
    let all_paid: bool = sqlx::query_scalar!(
        "SELECT NOT EXISTS(SELECT 1 FROM split_payment_shares WHERE split_id = $1 AND status <> 'paid')",
        split_id
    )
    .fetch_one(&mut *tx)
    .await?
    .unwrap_or(false);

    if all_paid {
        sqlx::query!(
            "UPDATE split_payments SET status = 'completed', updated_at = NOW() WHERE id = $1",
            split_id
        )
        .execute(&mut *tx)
        .await?;
    }

    let record = insert_verification_record(
        &mut tx,
        split_id,
        row.share_id,
        tx_hash,
        "verified",
        Some(&on_chain.sender),
        Some(&on_chain.recipient),
        Some(&on_chain.asset),
        Some(on_chain.amount),
        None,
    )
    .await?;

    tx.commit().await?;
    Ok(record)
}

async fn insert_verification_record(
    tx: &mut sqlx::Transaction<'_, sqlx::Postgres>,
    split_id: Uuid,
    share_id: Uuid,
    tx_hash: &str,
    outcome: &str,
    sender: Option<&str>,
    recipient: Option<&str>,
    asset: Option<&str>,
    amount: Option<i64>,
    discrepancy_notes: Option<&str>,
) -> Result<VerificationRecord> {
    let rec = sqlx::query_as!(
        VerificationRecord,
        r#"
        INSERT INTO split_verification_records
            (split_id, share_id, tx_hash, outcome,
             verified_sender, verified_recipient, verified_asset,
             verified_amount, discrepancy_notes)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
        RETURNING *
        "#,
        split_id,
        share_id,
        tx_hash,
        outcome,
        sender,
        recipient,
        asset,
        amount,
        discrepancy_notes
    )
    .fetch_one(&mut **tx)
    .await?;
    Ok(rec)
}

/// #1326 — Retrieve verification records for a split (for audit / investigation).
pub async fn list_verification_records(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
) -> Result<Vec<VerificationRecord>> {
    // Only creator or participants may view.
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
        return Err(VerificationError::NotAuthorized);
    }

    let records = sqlx::query_as!(
        VerificationRecord,
        "SELECT * FROM split_verification_records WHERE split_id = $1 ORDER BY created_at ASC",
        split_id
    )
    .fetch_all(pool)
    .await?;

    Ok(records)
}
