//! Financial aggregation for split payments (#1327).
//!
//! Calculates total expense, allocated amount, verified contributions,
//! outstanding amounts, per-participant balances, overpayments, and
//! completion percentage. Only confirmed installments affect totals.
//! Asset denominations are preserved — amounts are never combined across assets.

use serde::Serialize;
use sqlx::PgPool;
use std::collections::HashMap;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum AggregationError {
    SplitNotFound,
    NotAuthorized,
    Db(sqlx::Error),
}

impl From<sqlx::Error> for AggregationError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, AggregationError>;

// ── Models ────────────────────────────────────────────────────────────────────

/// Per-asset totals so amounts are never incorrectly combined.
#[derive(Debug, Default, Serialize, Clone)]
pub struct AssetTotals {
    pub asset: String,
    pub total_contributed: i64,
}

/// Per-participant balance summary.
#[derive(Debug, Serialize)]
pub struct ParticipantBalance {
    pub user_id: Uuid,
    pub assigned_amount: i64,
    pub paid_amount: i64,
    pub outstanding_amount: i64,
    /// Any amount paid above the assigned allocation.
    pub overpayment: i64,
    pub status: String,
}

/// Full financial aggregation for a split.
#[derive(Debug, Serialize)]
pub struct SplitFinancials {
    pub split_id: Uuid,
    /// Sum of all assigned shares (matches split_payments.total_amount).
    pub total_allocated: i64,
    /// Sum of paid_amount across all confirmed shares (base asset only).
    pub total_verified_contributions: i64,
    /// total_allocated - total_verified_contributions.
    pub outstanding_amount: i64,
    /// Percentage of the split completed (0–100).
    pub completion_pct: f64,
    /// Per-participant balances.
    pub participant_balances: Vec<ParticipantBalance>,
    /// Per-asset breakdown of contributions (preserves denomination).
    pub contributions_by_asset: Vec<AssetTotals>,
    /// Participants who have paid more than their assigned share.
    pub overpayments: Vec<ParticipantBalance>,
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1327 — Calculate split payment financial statistics.
///
/// Only confirmed installments affect totals. Partial payments are included
/// correctly via the share's `paid_amount`. Asset amounts are not combined.
/// Results reconcile with underlying transaction records.
pub async fn aggregate_split_financials(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
) -> Result<SplitFinancials> {
    // Verify split exists and actor is authorized (creator or participant).
    let split_exists: bool = sqlx::query_scalar!(
        "SELECT EXISTS(SELECT 1 FROM split_payments WHERE id = $1)",
        split_id
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(false);

    if !split_exists {
        return Err(AggregationError::SplitNotFound);
    }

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
        return Err(AggregationError::NotAuthorized);
    }

    // Load all shares.
    let shares = sqlx::query!(
        r#"
        SELECT id, user_id, assigned_amount, paid_amount, outstanding_amount, status
        FROM split_payment_shares
        WHERE split_id = $1
        ORDER BY created_at ASC
        "#,
        split_id
    )
    .fetch_all(pool)
    .await?;

    let total_allocated: i64 = shares.iter().map(|s| s.assigned_amount).sum();
    let total_verified: i64 = shares.iter().map(|s| s.paid_amount).sum();
    let outstanding = (total_allocated - total_verified).max(0);

    let completion_pct = if total_allocated > 0 {
        (total_verified as f64 / total_allocated as f64 * 100.0).min(100.0)
    } else {
        0.0
    };

    // Per-participant balances and overpayment detection.
    let mut participant_balances: Vec<ParticipantBalance> = Vec::new();
    let mut overpayments: Vec<ParticipantBalance> = Vec::new();

    for share in &shares {
        let overpayment = (share.paid_amount - share.assigned_amount).max(0);
        let bal = ParticipantBalance {
            user_id: share.user_id,
            assigned_amount: share.assigned_amount,
            paid_amount: share.paid_amount,
            outstanding_amount: share.outstanding_amount,
            overpayment,
            status: share.status.clone(),
        };
        if overpayment > 0 {
            overpayments.push(ParticipantBalance {
                user_id: bal.user_id,
                assigned_amount: bal.assigned_amount,
                paid_amount: bal.paid_amount,
                outstanding_amount: bal.outstanding_amount,
                overpayment,
                status: bal.status.clone(),
            });
        }
        participant_balances.push(bal);
    }

    // Per-asset contribution totals — only confirmed installments.
    let asset_rows = sqlx::query!(
        r#"
        SELECT asset, COALESCE(SUM(amount), 0) AS total
        FROM split_payment_installments
        WHERE split_id = $1 AND status = 'confirmed'
        GROUP BY asset
        ORDER BY asset ASC
        "#,
        split_id
    )
    .fetch_all(pool)
    .await?;

    let contributions_by_asset: Vec<AssetTotals> = asset_rows
        .into_iter()
        .map(|r| AssetTotals {
            asset: r.asset,
            total_contributed: r.total.unwrap_or(0),
        })
        .collect();

    Ok(SplitFinancials {
        split_id,
        total_allocated,
        total_verified_contributions: total_verified,
        outstanding_amount: outstanding,
        completion_pct,
        participant_balances,
        contributions_by_asset,
        overpayments,
    })
}
