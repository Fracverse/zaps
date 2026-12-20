//! Contribution history API for split payments (#1328).
//!
//! Retrieves payment history for a split or individual participant.
//! Supports filters by date, participant, asset, and transaction status.
//! Access is permission-controlled. Results are paginated. Partial
//! installments are listed separately. Transaction references are included.
//! Historical records remain consistent (read-only).

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum HistoryError {
    SplitNotFound,
    NotAuthorized,
    InvalidFilter(String),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for HistoryError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, HistoryError>;

// ── Models ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct ContributionRecord {
    pub installment_id: Uuid,
    pub split_id: Uuid,
    pub share_id: Uuid,
    pub payer_id: Uuid,
    pub amount: i64,
    pub asset: String,
    pub tx_reference: String,
    /// "pending" | "confirmed" | "failed"
    pub status: String,
    pub failure_reason: Option<String>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

#[derive(Debug, Serialize)]
pub struct PaginatedHistory {
    pub items: Vec<ContributionRecord>,
    pub total: i64,
    pub limit: i64,
    pub offset: i64,
}

// ── Filters ───────────────────────────────────────────────────────────────────

#[derive(Debug, Deserialize)]
pub struct HistoryFilters {
    /// Filter by specific participant user_id.
    pub participant_id: Option<Uuid>,
    /// Filter by asset code (e.g. "USDC").
    pub asset: Option<String>,
    /// Filter by installment status.
    pub status: Option<String>,
    /// Only installments created on or after this timestamp.
    pub from: Option<NaiveDateTime>,
    /// Only installments created before this timestamp.
    pub to: Option<NaiveDateTime>,
    #[serde(default = "default_limit")]
    pub limit: i64,
    #[serde(default)]
    pub offset: i64,
}

fn default_limit() -> i64 {
    20
}

impl HistoryFilters {
    fn validate(&self) -> Result<()> {
        let valid_statuses = ["pending", "confirmed", "failed"];
        if let Some(s) = &self.status {
            if !valid_statuses.contains(&s.as_str()) {
                return Err(HistoryError::InvalidFilter(format!(
                    "status must be one of: {}",
                    valid_statuses.join(", ")
                )));
            }
        }
        if self.limit <= 0 || self.limit > 200 {
            return Err(HistoryError::InvalidFilter(
                "limit must be between 1 and 200".into(),
            ));
        }
        if self.offset < 0 {
            return Err(HistoryError::InvalidFilter("offset must be non-negative".into()));
        }
        Ok(())
    }
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1328 — Retrieve contribution history for a split.
///
/// Access: creator or participants only. Results paginated.
/// Each installment (including partial ones) is a separate record.
pub async fn list_contribution_history(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
    filters: HistoryFilters,
) -> Result<PaginatedHistory> {
    filters.validate()?;

    // Authorization check.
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
        return Err(HistoryError::NotAuthorized);
    }

    // Build the query dynamically using sqlx's approach of building a condition list.
    // We use a parameterised approach compatible with sqlx's query! macro.
    let rows = sqlx::query!(
        r#"
        SELECT
            i.id              AS installment_id,
            i.split_id,
            i.share_id,
            i.payer_id,
            i.amount,
            i.asset,
            i.tx_reference,
            i.status,
            i.failure_reason,
            i.created_at,
            i.updated_at
        FROM split_payment_installments i
        WHERE i.split_id = $1
          AND ($2::uuid IS NULL OR i.payer_id = $2)
          AND ($3::text IS NULL OR upper(i.asset) = upper($3))
          AND ($4::text IS NULL OR i.status = $4)
          AND ($5::timestamp IS NULL OR i.created_at >= $5)
          AND ($6::timestamp IS NULL OR i.created_at < $6)
        ORDER BY i.created_at DESC
        LIMIT $7 OFFSET $8
        "#,
        split_id,
        filters.participant_id as Option<Uuid>,
        filters.asset as Option<String>,
        filters.status as Option<String>,
        filters.from as Option<NaiveDateTime>,
        filters.to as Option<NaiveDateTime>,
        filters.limit,
        filters.offset
    )
    .fetch_all(pool)
    .await?;

    let total: i64 = sqlx::query_scalar!(
        r#"
        SELECT COUNT(*)
        FROM split_payment_installments i
        WHERE i.split_id = $1
          AND ($2::uuid IS NULL OR i.payer_id = $2)
          AND ($3::text IS NULL OR upper(i.asset) = upper($3))
          AND ($4::text IS NULL OR i.status = $4)
          AND ($5::timestamp IS NULL OR i.created_at >= $5)
          AND ($6::timestamp IS NULL OR i.created_at < $6)
        "#,
        split_id,
        filters.participant_id as Option<Uuid>,
        filters.asset as Option<String>,
        filters.status as Option<String>,
        filters.from as Option<NaiveDateTime>,
        filters.to as Option<NaiveDateTime>
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(0);

    let items = rows
        .into_iter()
        .map(|r| ContributionRecord {
            installment_id: r.installment_id,
            split_id: r.split_id,
            share_id: r.share_id,
            payer_id: r.payer_id,
            amount: r.amount,
            asset: r.asset,
            tx_reference: r.tx_reference,
            status: r.status,
            failure_reason: r.failure_reason,
            created_at: r.created_at,
            updated_at: r.updated_at,
        })
        .collect();

    Ok(PaginatedHistory {
        items,
        total,
        limit: filters.limit,
        offset: filters.offset,
    })
}
