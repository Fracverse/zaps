//! Receipt generation for completed split payments (#1333).
//!
//! Generates digital receipts from verified financial records. Receipts
//! include expense details, total amount, participant allocations, verified
//! contributions, and transaction references. Identifiers are unique.
//! Protected participant information is not exposed beyond what the
//! authorized viewer is entitled to see.

use chrono::{NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum ReceiptError {
    SplitNotFound,
    NotAuthorized,
    ReceiptNotFound,
    Db(sqlx::Error),
}

impl From<sqlx::Error> for ReceiptError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, ReceiptError>;

// ── Models ────────────────────────────────────────────────────────────────────

/// A participant's allocation and contribution visible on the receipt.
/// Does not include private data not relevant to the viewer.
#[derive(Debug, Serialize)]
pub struct ReceiptParticipant {
    pub user_id: Uuid,
    pub assigned_amount: i64,
    pub paid_amount: i64,
    pub status: String,
}

/// A transaction reference included on the receipt.
#[derive(Debug, Serialize)]
pub struct ReceiptTxRef {
    pub installment_id: Uuid,
    pub amount: i64,
    pub asset: String,
    pub tx_reference: String,
    pub status: String,
    pub created_at: NaiveDateTime,
}

/// A generated receipt for a completed split payment.
#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SplitReceipt {
    pub id: Uuid,
    pub split_id: Uuid,
    pub generated_at: NaiveDateTime,
    pub title: String,
    pub description: String,
    pub total_amount: i64,
    pub currency: String,
    pub split_status: String,
    #[sqlx(skip)]
    pub participants: Vec<ReceiptParticipant>,
    #[sqlx(skip)]
    pub transactions: Vec<ReceiptTxRef>,
}

/// Stored receipt row (without embedded participant/tx data).
#[derive(Debug, sqlx::FromRow)]
struct ReceiptRow {
    pub id: Uuid,
    pub split_id: Uuid,
    pub generated_at: NaiveDateTime,
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1333 — Generate a receipt for a split payment.
///
/// Receipts are built from verified financial records. The caller must be
/// the split creator or a participant. Receipt identifiers are unique UUIDs.
/// If a receipt for this split already exists, the existing one is returned
/// (idempotent).
pub async fn generate_receipt(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
) -> Result<SplitReceipt> {
    // Load split details.
    let split = sqlx::query!(
        "SELECT id, creator_id, title, description, total_amount, currency, status FROM split_payments WHERE id = $1",
        split_id
    )
    .fetch_optional(pool)
    .await?
    .ok_or(ReceiptError::SplitNotFound)?;

    // Authorization: creator or participant.
    let authorized: bool = split.creator_id == actor_id || {
        sqlx::query_scalar!(
            "SELECT EXISTS(SELECT 1 FROM split_payment_shares WHERE split_id = $1 AND user_id = $2)",
            split_id,
            actor_id
        )
        .fetch_one(pool)
        .await?
        .unwrap_or(false)
    };

    if !authorized {
        return Err(ReceiptError::NotAuthorized);
    }

    // Idempotency: return existing receipt if already generated.
    if let Some(existing) = sqlx::query_as::<_, ReceiptRow>(
        "SELECT id, split_id, generated_at FROM split_receipts WHERE split_id = $1",
    )
    .bind(split_id)
    .fetch_optional(pool)
    .await?
    {
        return load_receipt_by_id(pool, existing.id, actor_id).await;
    }

    // Generate new receipt.
    let receipt_row: ReceiptRow = sqlx::query_as(
        "INSERT INTO split_receipts (split_id) VALUES ($1) RETURNING id, split_id, generated_at",
    )
    .bind(split_id)
    .fetch_one(pool)
    .await?;

    let participants = load_participants(pool, split_id).await?;
    let transactions = load_transactions(pool, split_id).await?;

    Ok(SplitReceipt {
        id: receipt_row.id,
        split_id,
        generated_at: receipt_row.generated_at,
        title: split.title,
        description: split.description,
        total_amount: split.total_amount,
        currency: split.currency,
        split_status: split.status,
        participants,
        transactions,
    })
}

/// #1333 — Retrieve a previously generated receipt by its ID.
pub async fn get_receipt(
    pool: &PgPool,
    receipt_id: Uuid,
    actor_id: Uuid,
) -> Result<SplitReceipt> {
    load_receipt_by_id(pool, receipt_id, actor_id).await
}

async fn load_receipt_by_id(pool: &PgPool, receipt_id: Uuid, actor_id: Uuid) -> Result<SplitReceipt> {
    let row: Option<ReceiptRow> = sqlx::query_as(
        "SELECT id, split_id, generated_at FROM split_receipts WHERE id = $1",
    )
    .bind(receipt_id)
    .fetch_optional(pool)
    .await?;

    let row = row.ok_or(ReceiptError::ReceiptNotFound)?;

    let split = sqlx::query!(
        "SELECT creator_id, title, description, total_amount, currency, status FROM split_payments WHERE id = $1",
        row.split_id
    )
    .fetch_optional(pool)
    .await?
    .ok_or(ReceiptError::SplitNotFound)?;

    let authorized: bool = split.creator_id == actor_id || {
        sqlx::query_scalar!(
            "SELECT EXISTS(SELECT 1 FROM split_payment_shares WHERE split_id = $1 AND user_id = $2)",
            row.split_id,
            actor_id
        )
        .fetch_one(pool)
        .await?
        .unwrap_or(false)
    };

    if !authorized {
        return Err(ReceiptError::NotAuthorized);
    }

    let participants = load_participants(pool, row.split_id).await?;
    let transactions = load_transactions(pool, row.split_id).await?;

    Ok(SplitReceipt {
        id: row.id,
        split_id: row.split_id,
        generated_at: row.generated_at,
        title: split.title,
        description: split.description,
        total_amount: split.total_amount,
        currency: split.currency,
        split_status: split.status,
        participants,
        transactions,
    })
}

async fn load_participants(pool: &PgPool, split_id: Uuid) -> Result<Vec<ReceiptParticipant>> {
    let rows = sqlx::query!(
        "SELECT user_id, assigned_amount, paid_amount, status FROM split_payment_shares WHERE split_id = $1 ORDER BY created_at ASC",
        split_id
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| ReceiptParticipant {
            user_id: r.user_id,
            assigned_amount: r.assigned_amount,
            paid_amount: r.paid_amount,
            status: r.status,
        })
        .collect())
}

async fn load_transactions(pool: &PgPool, split_id: Uuid) -> Result<Vec<ReceiptTxRef>> {
    // Only include confirmed installments in the receipt.
    let rows = sqlx::query!(
        r#"
        SELECT id, amount, asset, tx_reference, status, created_at
        FROM split_payment_installments
        WHERE split_id = $1 AND status = 'confirmed'
        ORDER BY created_at ASC
        "#,
        split_id
    )
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| ReceiptTxRef {
            installment_id: r.id,
            amount: r.amount,
            asset: r.asset,
            tx_reference: r.tx_reference,
            status: r.status,
            created_at: r.created_at,
        })
        .collect())
}
