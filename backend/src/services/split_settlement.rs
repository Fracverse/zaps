//! #1334 — Split payment settlement service.
//!
//! Reconciles participant allocations against **verified** (`status = 'confirmed'`)
//! installment payments only, accounts for partial payments, flags overpayments,
//! marks a split `completed` only when settlement conditions are satisfied, records
//! settlement events, and enforces immutability on finalized settlement records.

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use sqlx::{FromRow, PgPool, Postgres, Transaction};
use uuid::Uuid;

use crate::services::split_access::{self, SplitPermission};
use crate::services::split_payments::{SplitPayment, SplitPaymentError};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ShareReconciliation {
    pub share_id: Uuid,
    pub user_id: Uuid,
    pub assigned_amount: i64,
    /// Sum of confirmed (verified) installments only.
    pub verified_paid_amount: i64,
    /// Sum of pending (unverified) installments; never counts toward settlement.
    pub pending_amount: i64,
    pub outstanding_amount: i64,
    pub overpaid_amount: i64,
    pub is_partial: bool,
    pub is_settled: bool,
    pub share_status: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SettlementReconciliation {
    pub split_id: Uuid,
    pub total_allocated: i64,
    pub total_verified_paid: i64,
    pub total_pending: i64,
    pub total_outstanding: i64,
    pub total_overpaid: i64,
    pub has_partial_payments: bool,
    pub has_overpayments: bool,
    pub all_shares_settled: bool,
    pub is_ready_to_settle: bool,
    pub shares: Vec<ShareReconciliation>,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SettlementRecord {
    pub id: Uuid,
    pub split_id: Uuid,
    pub total_allocated: i64,
    pub total_verified_paid: i64,
    pub total_outstanding: i64,
    pub total_overpaid: i64,
    pub status: String,
    pub settled_by: Option<Uuid>,
    pub reconciliation: Value,
    pub is_immutable: bool,
    pub settled_at: NaiveDateTime,
    pub created_at: NaiveDateTime,
}

#[derive(Debug, Clone, Serialize, Deserialize, FromRow)]
pub struct SettlementEvent {
    pub id: Uuid,
    pub split_id: Uuid,
    pub settlement_id: Option<Uuid>,
    pub event_type: String,
    pub actor_id: Option<Uuid>,
    pub payload: Value,
    pub created_at: NaiveDateTime,
}

#[derive(Debug, Serialize)]
pub struct SettlementResult {
    pub finalized: bool,
    pub split_status: String,
    pub settlement: Option<SettlementRecord>,
    pub reconciliation: SettlementReconciliation,
}

#[derive(Debug, Serialize)]
pub struct SettlementStatusResponse {
    pub split_status: String,
    pub finalized_settlement: Option<SettlementRecord>,
    pub reconciliation: SettlementReconciliation,
}

#[derive(FromRow)]
struct ShareRollupRow {
    share_id: Uuid,
    user_id: Uuid,
    assigned_amount: i64,
    verified_paid_amount: i64,
    pending_amount: i64,
    share_status: String,
}

async fn compute_reconciliation_tx(
    tx: &mut Transaction<'_, Postgres>,
    split_id: Uuid,
) -> Result<SettlementReconciliation, SplitPaymentError> {
    let rows = sqlx::query_as::<_, ShareRollupRow>(
        r#"
        SELECT
            s.id AS share_id,
            s.user_id,
            s.assigned_amount,
            COALESCE(SUM(i.amount) FILTER (WHERE i.status = 'confirmed'), 0)::bigint AS verified_paid_amount,
            COALESCE(SUM(i.amount) FILTER (WHERE i.status = 'pending'), 0)::bigint AS pending_amount,
            s.status AS share_status
        FROM split_payment_shares s
        LEFT JOIN split_payment_installments i ON i.share_id = s.id
        WHERE s.split_id = $1
        GROUP BY s.id, s.user_id, s.assigned_amount, s.status
        ORDER BY s.created_at ASC
        "#,
    )
    .bind(split_id)
    .fetch_all(&mut **tx)
    .await?;

    let mut total_allocated = 0i64;
    let mut total_verified_paid = 0i64;
    let mut total_pending = 0i64;
    let mut total_outstanding = 0i64;
    let mut total_overpaid = 0i64;
    let mut has_partial_payments = false;
    let mut has_overpayments = false;
    let mut shares = Vec::with_capacity(rows.len());

    for row in rows {
        let outstanding = (row.assigned_amount - row.verified_paid_amount).max(0);
        let overpaid = (row.verified_paid_amount - row.assigned_amount).max(0);
        let is_partial = row.verified_paid_amount > 0 && row.verified_paid_amount < row.assigned_amount;
        let is_settled = row.verified_paid_amount >= row.assigned_amount;

        total_allocated += row.assigned_amount;
        total_verified_paid += row.verified_paid_amount;
        total_pending += row.pending_amount;
        total_outstanding += outstanding;
        total_overpaid += overpaid;
        if is_partial {
            has_partial_payments = true;
        }
        if overpaid > 0 {
            has_overpayments = true;
        }

        shares.push(ShareReconciliation {
            share_id: row.share_id,
            user_id: row.user_id,
            assigned_amount: row.assigned_amount,
            verified_paid_amount: row.verified_paid_amount,
            pending_amount: row.pending_amount,
            outstanding_amount: outstanding,
            overpaid_amount: overpaid,
            is_partial,
            is_settled,
            share_status: row.share_status,
        });
    }

    let all_shares_settled = !shares.is_empty() && shares.iter().all(|s| s.is_settled);
    let is_ready_to_settle = all_shares_settled && total_outstanding == 0 && total_verified_paid >= total_allocated;

    Ok(SettlementReconciliation {
        split_id,
        total_allocated,
        total_verified_paid,
        total_pending,
        total_outstanding,
        total_overpaid,
        has_partial_payments,
        has_overpayments,
        all_shares_settled,
        is_ready_to_settle,
        shares,
    })
}

async fn record_settlement_event(
    tx: &mut Transaction<'_, Postgres>,
    split_id: Uuid,
    settlement_id: Option<Uuid>,
    event_type: &str,
    actor_id: Option<Uuid>,
    payload: Value,
) -> Result<(), SplitPaymentError> {
    sqlx::query(
        r#"
        INSERT INTO split_payment_settlement_events
            (split_id, settlement_id, event_type, actor_id, payload)
        VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(split_id)
    .bind(settlement_id)
    .bind(event_type)
    .bind(actor_id)
    .bind(payload)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// View live reconciliation plus any finalized immutable settlement record.
pub async fn get_settlement_status(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<SettlementStatusResponse, SplitPaymentError> {
    let ctx = split_access::authorize(pool, split_id, user_id, SplitPermission::ViewExpenseDetails).await?;

    let mut tx = pool.begin().await?;
    let split = sqlx::query_as::<_, SplitPayment>(
        r#"
        SELECT id, creator_id, title, description, total_amount, currency, status,
               deadline, version, cancelled_at, cancelled_by, cancellation_reason,
               created_at, updated_at
        FROM split_payments
        WHERE id = $1
        "#,
    )
    .bind(split_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    let finalized_settlement = sqlx::query_as::<_, SettlementRecord>(
        r#"
        SELECT * FROM split_payment_settlements
        WHERE split_id = $1 AND status = 'finalized'
        ORDER BY settled_at DESC
        LIMIT 1
        "#,
    )
    .bind(split_id)
    .fetch_optional(&mut *tx)
    .await?;

    let mut reconciliation = compute_reconciliation_tx(&mut tx, split_id).await?;
    tx.commit().await?;

    // Protect other participants' private payment breakdown from non-creators.
    if !ctx.is_creator {
        reconciliation.shares.retain(|s| s.user_id == ctx.user_id);
    }

    Ok(SettlementStatusResponse {
        split_status: split.status,
        finalized_settlement,
        reconciliation,
    })
}

/// Reconcile and finalize settlement for a split payment.
///
/// - Only the split creator may invoke settlement.
/// - Finalized settlement records are immutable and cannot be modified or recreated.
/// - Only verified (`confirmed`) installments count toward settlement.
/// - Overpayments are explicitly recorded as settlement events.
/// - The split is marked `completed` only when every share is settled.
pub async fn settle_split_payment(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
) -> Result<SettlementResult, SplitPaymentError> {
    split_access::authorize(pool, split_id, actor_id, SplitPermission::SettleSplit).await?;

    let mut tx = pool.begin().await?;
    let split = sqlx::query_as::<_, SplitPayment>(
        r#"
        SELECT id, creator_id, title, description, total_amount, currency, status,
               deadline, version, cancelled_at, cancelled_by, cancellation_reason,
               created_at, updated_at
        FROM split_payments
        WHERE id = $1
        FOR UPDATE
        "#,
    )
    .bind(split_id)
    .fetch_optional(&mut *tx)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    if split.status == "cancelled" {
        return Err(SplitPaymentError::NotEligible("split_cancelled"));
    }

    // Refuse any mutation or re-settlement of an already finalized immutable record.
    let existing_finalized = sqlx::query_as::<_, SettlementRecord>(
        r#"
        SELECT * FROM split_payment_settlements
        WHERE split_id = $1 AND (status = 'finalized' OR is_immutable = TRUE)
        LIMIT 1
        "#,
    )
    .bind(split_id)
    .fetch_optional(&mut *tx)
    .await?;

    if existing_finalized.is_some() {
        return Err(SplitPaymentError::NotEligible("settlement_already_finalized"));
    }

    let reconciliation = compute_reconciliation_tx(&mut tx, split_id).await?;

    if reconciliation.has_partial_payments {
        record_settlement_event(
            &mut tx,
            split_id,
            None,
            "partial_payment_accounted",
            Some(actor_id),
            json!({
                "total_verified_paid": reconciliation.total_verified_paid,
                "total_outstanding": reconciliation.total_outstanding,
            }),
        )
        .await?;
    }

    if reconciliation.has_overpayments {
        let overpaid_shares: Vec<_> = reconciliation
            .shares
            .iter()
            .filter(|s| s.overpaid_amount > 0)
            .collect();
        record_settlement_event(
            &mut tx,
            split_id,
            None,
            "overpayment_detected",
            Some(actor_id),
            json!({
                "total_overpaid": reconciliation.total_overpaid,
                "shares": overpaid_shares,
            }),
        )
        .await?;
    }

    if !reconciliation.is_ready_to_settle {
        record_settlement_event(
            &mut tx,
            split_id,
            None,
            "settlement_rejected",
            Some(actor_id),
            json!({
                "reason": "settlement_conditions_not_met",
                "total_allocated": reconciliation.total_allocated,
                "total_verified_paid": reconciliation.total_verified_paid,
                "total_pending": reconciliation.total_pending,
                "total_outstanding": reconciliation.total_outstanding,
            }),
        )
        .await?;
        tx.commit().await?;
        return Ok(SettlementResult {
            finalized: false,
            split_status: split.status,
            settlement: None,
            reconciliation,
        });
    }

    let recon_json = serde_json::to_value(&reconciliation.shares).unwrap_or_else(|_| json!([]));
    let settlement = sqlx::query_as::<_, SettlementRecord>(
        r#"
        INSERT INTO split_payment_settlements (
            split_id, total_allocated, total_verified_paid, total_outstanding,
            total_overpaid, status, settled_by, reconciliation, is_immutable, settled_at
        )
        VALUES ($1, $2, $3, $4, $5, 'finalized', $6, $7, TRUE, NOW())
        RETURNING *
        "#,
    )
    .bind(split_id)
    .bind(reconciliation.total_allocated)
    .bind(reconciliation.total_verified_paid)
    .bind(reconciliation.total_outstanding)
    .bind(reconciliation.total_overpaid)
    .bind(actor_id)
    .bind(recon_json)
    .fetch_one(&mut *tx)
    .await?;

    let split_status: String = sqlx::query_scalar(
        "UPDATE split_payments SET status = 'completed', updated_at = NOW() WHERE id = $1 RETURNING status",
    )
    .bind(split_id)
    .fetch_one(&mut *tx)
    .await?;

    record_settlement_event(
        &mut tx,
        split_id,
        Some(settlement.id),
        "settlement_finalized",
        Some(actor_id),
        json!({
            "settlement_id": settlement.id,
            "total_allocated": settlement.total_allocated,
            "total_verified_paid": settlement.total_verified_paid,
            "total_overpaid": settlement.total_overpaid,
            "immutable": true,
        }),
    )
    .await?;

    sqlx::query(
        r#"
        INSERT INTO split_payment_audit_logs (split_id, actor_id, action, old_values, new_values)
        VALUES ($1, $2, 'split_settled', $3, $4)
        "#,
    )
    .bind(split_id)
    .bind(actor_id)
    .bind(json!({ "status": split.status }))
    .bind(json!({
        "status": split_status,
        "settlement_id": settlement.id,
        "total_verified_paid": settlement.total_verified_paid,
        "total_overpaid": settlement.total_overpaid,
    }))
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;

    Ok(SettlementResult {
        finalized: true,
        split_status,
        settlement: Some(settlement),
        reconciliation,
    })
}

/// List settlement events for a split payment (authorized viewers only).
pub async fn list_settlement_events(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<Vec<SettlementEvent>, SplitPaymentError> {
    split_access::authorize(pool, split_id, user_id, SplitPermission::ViewExpenseDetails).await?;

    sqlx::query_as::<_, SettlementEvent>(
        r#"
        SELECT * FROM split_payment_settlement_events
        WHERE split_id = $1
        ORDER BY created_at DESC
        "#,
    )
    .bind(split_id)
    .fetch_all(pool)
    .await
    .map_err(SplitPaymentError::from)
}
