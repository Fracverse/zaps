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
