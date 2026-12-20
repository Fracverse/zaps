use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Postgres, Row, Transaction};
use uuid::Uuid;

const SUPPORTED_ASSETS: &[&str] = &["NGN", "USDC", "XLM"];
const OPEN_SPLIT_STATUSES: &[&str] = &["active", "pending"];

#[derive(Debug)]
pub enum SplitPaymentError {
    SplitNotFound,
    ShareNotFound,
    NotParticipant,
    NotCreator,
    NotEligible(&'static str),
    InvalidAmount,
    UnsupportedAsset,
    AmountExceedsOutstanding,
    DuplicateInitiation,
    SplitNotEditable,
    SplitNotCancellable,
    InvalidField(&'static str),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for SplitPaymentError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, SplitPaymentError>;

#[derive(Debug, Serialize, Deserialize, sqlx::FromRow, Clone)]
pub struct SplitPayment {
    pub id: Uuid,
    pub creator_id: Uuid,
    pub title: String,
    pub description: String,
    pub total_amount: i64,
    pub currency: String,
    pub status: String,
    pub deadline: Option<NaiveDateTime>,
    pub version: i32,
    pub cancelled_at: Option<NaiveDateTime>,
    pub cancelled_by: Option<Uuid>,
    pub cancellation_reason: Option<String>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

#[derive(Debug, Serialize, Deserialize, sqlx::FromRow, Clone)]
pub struct SplitShare {
    pub id: Uuid,
    pub split_id: Uuid,
    pub user_id: Uuid,
    pub assigned_amount: i64,
    pub paid_amount: i64,
    pub outstanding_amount: i64,
    pub status: String,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

#[derive(Debug, Serialize, Deserialize, sqlx::FromRow, Clone)]
pub struct Installment {
    pub id: Uuid,
    pub split_id: Uuid,
    pub share_id: Uuid,
    pub payer_id: Uuid,
    pub amount: i64,
    pub asset: String,
    pub tx_reference: String,
    pub idempotency_key: Option<String>,
    pub status: String,
    pub failure_reason: Option<String>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

#[derive(Debug, Deserialize)]
pub struct InitiateSharePaymentRequest {
    pub amount: i64,
    pub asset: String,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct InitiateSharePaymentResponse {
    pub installment: Installment,
    pub share: SplitShare,
}

fn normalize_asset(asset: &str) -> String {
    asset.trim().to_uppercase()
}

fn ensure_supported_asset(asset: &str) -> Result<()> {
    if SUPPORTED_ASSETS.iter().any(|a| *a == asset) {
        Ok(())
    } else {
        Err(SplitPaymentError::UnsupportedAsset)
    }
}

fn generate_tx_reference(split_id: Uuid, share_id: Uuid, payer_id: Uuid) -> String {
    // Unique, traceable reference. UUIDv4 suffix prevents collisions on retries.
    format!("sp-{}-{}-{}-{}", split_id, share_id, payer_id, Uuid::new_v4())
}

async fn lock_share(
    tx: &mut Transaction<'_, Postgres>,
    split_id: Uuid,
    payer_id: Uuid,
) -> Result<(SplitPayment, SplitShare)> {
    let split = sqlx::query_as::<_, SplitPayment>(
        "SELECT * FROM split_payments WHERE id = $1 FOR UPDATE",
    )
    .bind(split_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    let share = sqlx::query_as::<_, SplitShare>(
        "SELECT * FROM split_payment_shares WHERE split_id = $1 AND user_id = $2 FOR UPDATE",
    )
    .bind(split_id)
    .bind(payer_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(SplitPaymentError::ShareNotFound)?;

    Ok((split, share))
}

fn ensure_can_pay(split: &SplitPayment, share: &SplitShare, payer_id: Uuid) -> Result<()> {
    if share.user_id != payer_id {
        return Err(SplitPaymentError::NotParticipant);
    }
    if split.status == "cancelled" {
        return Err(SplitPaymentError::NotEligible("split_cancelled"));
    }
    if !OPEN_SPLIT_STATUSES.contains(&split.status.as_str()) {
        return Err(SplitPaymentError::NotEligible("split_not_open"));
    }
    if share.status == "paid" || share.outstanding_amount <= 0 {
        return Err(SplitPaymentError::NotEligible("share_already_settled"));
    }
    Ok(())
}

/// #1323 - Initiate an individual participant's contribution toward a split payment.
/// Creates a pending installment with a unique transaction reference. The installment
/// is only applied to balances when confirmed (see confirm_installment).
pub async fn initiate_share_payment(
    pool: &PgPool,
    split_id: Uuid,
    payer_id: Uuid,
    req: InitiateSharePaymentRequest,
) -> Result<InitiateSharePaymentResponse> {
    if req.amount <= 0 {
        return Err(SplitPaymentError::InvalidAmount);
    }
    let asset = normalize_asset(&req.asset);
    ensure_supported_asset(&asset)?;

    let mut tx = pool.begin().await?;
    let (split, share) = lock_share(&mut tx, split_id, payer_id).await?;
    ensure_can_pay(&split, &share, payer_id)?;

    if req.amount > share.outstanding_amount {
        return Err(SplitPaymentError::AmountExceedsOutstanding);
    }

    if let Some(key) = req.idempotency_key.as_deref() {
        let existing = sqlx::query_as::<_, Installment>(
            "SELECT * FROM split_payment_installments WHERE share_id = $1 AND idempotency_key = $2",
        )
        .bind(share.id)
        .bind(key)
        .fetch_optional(&mut *tx)
        .await?;
        if let Some(inst) = existing {
            // Duplicate initiation returns the original record instead of creating a second payment.
            tx.commit().await?;
            return Ok(InitiateSharePaymentResponse { installment: inst, share });
        }
    }

    let tx_reference = generate_tx_reference(split_id, share.id, payer_id);
    let installment = sqlx::query_as::<_, Installment>(
        r#"
        INSERT INTO split_payment_installments
            (split_id, share_id, payer_id, amount, asset, tx_reference, idempotency_key, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending')
        RETURNING *
        "#,
    )
    .bind(split_id)
    .bind(share.id)
    .bind(payer_id)
    .bind(req.amount)
    .bind(&asset)
    .bind(&tx_reference)
    .bind(req.idempotency_key.as_deref())
    .fetch_one(&mut *tx)
    .await
    .map_err(|e| match &e {
        sqlx::Error::Database(db_err) if db_err.code().as_deref() == Some("23505") => {
            SplitPaymentError::DuplicateInitiation
        }
        _ => SplitPaymentError::Db(e),
    })?;

    tx.commit().await?;
    Ok(InitiateSharePaymentResponse { installment, share })
}

#[derive(Debug, Deserialize)]
pub struct ProcessInstallmentRequest {
    /// "confirmed" or "failed"
    pub status: String,
    pub failure_reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct ProcessInstallmentResponse {
    pub installment: Installment,
    pub share: SplitShare,
    pub split_status: String,
}

fn ensure_can_process(split: &SplitPayment) -> Result<()> {
    if split.status == "cancelled" {
        return Err(SplitPaymentError::NotEligible("split_cancelled"));
    }
    Ok(())
}

/// #1324 - Process a pending installment (confirm or fail).
/// - Confirmed installments reduce outstanding balance and accumulate paid amount.
/// - Failed installments do not reduce outstanding balances.
/// - Full payment status is assigned only when the share is fully settled.
pub async fn process_installment(
    pool: &PgPool,
    split_id: Uuid,
    installment_id: Uuid,
    actor_id: Uuid,
    req: ProcessInstallmentRequest,
) -> Result<ProcessInstallmentResponse> {
    let outcome = req.status.trim().to_lowercase();
    if outcome != "confirmed" && outcome != "failed" {
        return Err(SplitPaymentError::InvalidField("invalid_status"));
    }
    if outcome == "failed" && req.failure_reason.as_deref().unwrap_or("").trim().is_empty() {
        return Err(SplitPaymentError::InvalidField("failure_reason_required"));
    }

    let mut tx = pool.begin().await?;
    let split = sqlx::query_as::<_, SplitPayment>(
        "SELECT * FROM split_payments WHERE id = $1 FOR UPDATE",
    )
    .bind(split_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;
    ensure_can_process(&split)?;

    let installment = sqlx::query_as::<_, Installment>(
        "SELECT * FROM split_payment_installments WHERE id = $1 AND split_id = $2 FOR UPDATE",
    )
    .bind(installment_id)
    .bind(split_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(SplitPaymentError::NotEligible("installment_not_found"))?;

    // Only the payer or the split creator can record the outcome (service/system hook).
    if actor_id != installment.payer_id && actor_id != split.creator_id {
        return Err(SplitPaymentError::NotParticipant);
    }

    if installment.status != "pending" {
        // Idempotent: return current state without double-applying.
        let share = sqlx::query_as::<_, SplitShare>(
            "SELECT * FROM split_payment_shares WHERE id = $1",
        )
        .bind(installment.share_id)
        .fetch_one(&mut *tx)
        .await?;
        tx.commit().await?;
        return Ok(ProcessInstallmentResponse {
            installment,
            share,
            split_status: split.status,
        });
    }

    let share = sqlx::query_as::<_, SplitShare>(
        "SELECT * FROM split_payment_shares WHERE id = $1 FOR UPDATE",
    )
    .bind(installment.share_id)
    .fetch_one(&mut *tx)
    .await?;

    let updated_installment = if outcome == "confirmed" {
        // Guard against overpayment at confirmation time as well.
        if installment.amount > share.outstanding_amount {
            return Err(SplitPaymentError::AmountExceedsOutstanding);
        }
        sqlx::query_as::<_, Installment>(
            r#"
            UPDATE split_payment_installments
            SET status = 'confirmed', failure_reason = NULL, updated_at = NOW()
            WHERE id = $1
            RETURNING *
            "#,
        )
        .bind(installment.id)
        .fetch_one(&mut *tx)
        .await?
    } else {
        sqlx::query_as::<_, Installment>(
            r#"
            UPDATE split_payment_installments
            SET status = 'failed', failure_reason = $2, updated_at = NOW()
            WHERE id = $1
            RETURNING *
            "#,
        )
        .bind(installment.id)
        .bind(req.failure_reason.as_deref())
        .fetch_one(&mut *tx)
        .await?
    };

    // Only confirmed installments affect balances. Failed ones leave balances unchanged.
    let updated_share = if outcome == "confirmed" {
        let new_paid = share.paid_amount + installment.amount;
        let new_outstanding = share.assigned_amount - new_paid;
        let new_status = if new_outstanding == 0 { "paid" } else { "partial" };
        sqlx::query_as::<_, SplitShare>(
            r#"
            UPDATE split_payment_shares
            SET paid_amount = $2,
                outstanding_amount = $3,
                status = $4,
                updated_at = NOW()
            WHERE id = $1
            RETURNING *
            "#,
        )
        .bind(share.id)
        .bind(new_paid)
        .bind(new_outstanding)
        .bind(new_status)
        .fetch_one(&mut *tx)
        .await?
    } else {
        share
    };

    // Mark the split completed only when every share is fully settled.
    let all_settled: bool = sqlx::query_scalar(
        "SELECT NOT EXISTS (
            SELECT 1 FROM split_payment_shares
            WHERE split_id = $1 AND status <> 'paid'
        )",
    )
    .bind(split_id)
    .fetch_one(&mut *tx)
    .await?;

    let split_status = if all_settled {
        sqlx::query_scalar::<_, String>(
            "UPDATE split_payments SET status = 'completed', updated_at = NOW() WHERE id = $1 RETURNING status",
        )
        .bind(split_id)
        .fetch_one(&mut *tx)
        .await?
    } else {
        // If it was previously completed (shouldn't happen) keep consistent; otherwise preserve active/pending.
        split.status.clone()
    };

    tx.commit().await?;
    Ok(ProcessInstallmentResponse {
        installment: updated_installment,
        share: updated_share,
        split_status,
    })
}
