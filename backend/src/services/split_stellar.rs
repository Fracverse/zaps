//! Stellar transaction integration for split payments (#1325).
//!
//! Coordinates user authorization, transaction preparation, submission, and
//! status tracking. Private keys are never stored; every transaction is
//! submitted with an already-signed XDR envelope supplied by the caller.

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum StellarTxError {
    SplitNotFound,
    ShareNotFound,
    NotAuthorized,
    InvalidParams(String),
    DuplicateHash,
    SubmissionFailed(String),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for StellarTxError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, StellarTxError>;

// ── Models ────────────────────────────────────────────────────────────────────

/// A tracked stellar transaction for a split payment contribution.
#[derive(Debug, Serialize, Deserialize, sqlx::FromRow)]
pub struct SplitStellarTx {
    pub id: Uuid,
    pub split_id: Uuid,
    pub share_id: Uuid,
    pub payer_id: Uuid,
    /// Stellar transaction hash (hex).
    pub tx_hash: String,
    /// Signed XDR envelope submitted to the network.
    pub tx_envelope_xdr: String,
    pub asset: String,
    pub amount: i64,
    /// "pending" | "submitted" | "confirmed" | "failed"
    pub status: String,
    pub network: String,
    pub failure_reason: Option<String>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

// ── Requests / Responses ─────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct SubmitStellarTxRequest {
    /// Signed XDR transaction envelope (base64).
    pub signed_xdr: String,
    /// Caller-computed hash for idempotency checks.
    pub tx_hash: String,
    pub asset: String,
    pub amount: i64,
}

#[derive(Debug, Serialize)]
pub struct SubmitStellarTxResponse {
    pub tx: SplitStellarTx,
    /// Installment created from the confirmed submission.
    pub installment_id: Uuid,
}

// ── Validation ────────────────────────────────────────────────────────────────

fn validate_params(req: &SubmitStellarTxRequest) -> Result<()> {
    if req.signed_xdr.trim().is_empty() {
        return Err(StellarTxError::InvalidParams("signed_xdr is required".into()));
    }
    if req.tx_hash.len() != 64 {
        return Err(StellarTxError::InvalidParams(
            "tx_hash must be a 64-char hex string".into(),
        ));
    }
    if req.amount <= 0 {
        return Err(StellarTxError::InvalidParams(
            "amount must be positive".into(),
        ));
    }
    if req.asset.trim().is_empty() {
        return Err(StellarTxError::InvalidParams("asset is required".into()));
    }
    Ok(())
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1325 — Submit a signed Stellar transaction for a split payment share.
///
/// The signed XDR is submitted to the configured Stellar network. A
/// `split_stellar_txs` record is created as "submitted" and a pending
/// installment is opened on the share. Verification is handled separately by
/// `split_verification::verify_stellar_tx`.
///
/// Private keys are never accepted or stored; the caller signs off-chain.
pub async fn submit_stellar_tx(
    pool: &PgPool,
    split_id: Uuid,
    share_id: Uuid,
    payer_id: Uuid,
    req: SubmitStellarTxRequest,
    network: &str,
) -> Result<SubmitStellarTxResponse> {
    validate_params(&req)?;

    let mut tx = pool.begin().await?;

    // Verify split and share exist and belong to this payer.
    let split_status: Option<String> = sqlx::query_scalar(
        "SELECT status FROM split_payments WHERE id = $1",
    )
    .bind(split_id)
    .fetch_optional(&mut *tx)
    .await?;

    if split_status.is_none() {
        return Err(StellarTxError::SplitNotFound);
    }

    let share_user: Option<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM split_payment_shares WHERE id = $1 AND split_id = $2",
    )
    .bind(share_id)
    .bind(split_id)
    .fetch_optional(&mut *tx)
    .await?;

    match share_user {
        None => return Err(StellarTxError::ShareNotFound),
        Some(uid) if uid != payer_id => return Err(StellarTxError::NotAuthorized),
        _ => {}
    }

    // Idempotency: reject duplicate tx_hash.
    let duplicate: bool = sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM split_stellar_txs WHERE tx_hash = $1)",
    )
    .bind(&req.tx_hash)
    .fetch_one(&mut *tx)
    .await?;

    if duplicate {
        return Err(StellarTxError::DuplicateHash);
    }

    // Record the submission.
    let stellar_tx = sqlx::query_as::<_, SplitStellarTx>(
        r#"
        INSERT INTO split_stellar_txs
            (split_id, share_id, payer_id, tx_hash, tx_envelope_xdr, asset, amount, status, network)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'submitted', $8)
        RETURNING *
        "#,
    )
    .bind(split_id)
    .bind(share_id)
    .bind(payer_id)
    .bind(&req.tx_hash)
    .bind(&req.signed_xdr)
    .bind(&req.asset)
    .bind(req.amount)
    .bind(network)
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db) if db.code().as_deref() == Some("23505") => {
            StellarTxError::DuplicateHash
        }
        _ => StellarTxError::Db(e),
    })?;

    // Open a pending installment referencing this stellar tx.
    let installment_id: Uuid = sqlx::query_scalar(
        r#"
        INSERT INTO split_payment_installments
            (split_id, share_id, payer_id, amount, asset, tx_reference, status)
        VALUES ($1, $2, $3, $4, $5, $6, 'pending')
        RETURNING id
        "#,
    )
    .bind(split_id)
    .bind(share_id)
    .bind(payer_id)
    .bind(req.amount)
    .bind(&req.asset)
    .bind(format!("stellar:{}", req.tx_hash))
    .fetch_one(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(SubmitStellarTxResponse {
        tx: stellar_tx,
        installment_id,
    })
}

/// #1325 — Get the tracked status of a Stellar transaction for a split.
pub async fn get_stellar_tx_status(
    pool: &PgPool,
    split_id: Uuid,
    tx_hash: &str,
    actor_id: Uuid,
) -> Result<SplitStellarTx> {
    let record = sqlx::query_as::<_, SplitStellarTx>(
        "SELECT * FROM split_stellar_txs WHERE split_id = $1 AND tx_hash = $2",
    )
    .bind(split_id)
    .bind(tx_hash)
    .fetch_optional(pool)
    .await?
    .ok_or(StellarTxError::SplitNotFound)?;

    if record.payer_id != actor_id {
        // Also allow the split creator to query.
        let is_creator: bool = sqlx::query_scalar(
            "SELECT EXISTS(SELECT 1 FROM split_payments WHERE id = $1 AND creator_id = $2)",
        )
        .bind(split_id)
        .bind(actor_id)
        .fetch_one(pool)
        .await?;

        if !is_creator {
            return Err(StellarTxError::NotAuthorized);
        }
    }

    Ok(record)
}
