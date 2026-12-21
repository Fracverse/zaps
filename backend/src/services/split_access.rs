//! #1336 — Centralized privacy and access control for split payments.
//!
//! Resolves a caller's role (`Creator`, `Participant`, or `None`) for a given
//! split payment, enforces permission checks, sanitizes shareable summaries and
//! participant-scoped financial records, and logs every unauthorized access
//! attempt to both structured tracing logs and `split_payment_audit_logs`.

use chrono::NaiveDateTime;
use serde::Serialize;
use serde_json::json;
use sqlx::{FromRow, PgPool};
use uuid::Uuid;

use crate::services::split_payments::{Installment, SplitPayment, SplitPaymentError, SplitShare};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
pub enum SplitRole {
    Creator,
    Participant,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SplitPermission {
    ViewExpenseDetails,
    ViewParticipantList,
    ViewAllAllocations,
    ViewOwnAllocation,
    ViewAllPaymentRecords,
    ViewOwnPaymentRecords,
    ViewReceipts,
    EditSplit,
    CancelSplit,
    SettleSplit,
    SubscribeEvents,
    ViewShareableSummary,
}

impl SplitPermission {
    pub fn as_str(&self) -> &'static str {
        match self {
            Self::ViewExpenseDetails => "view_expense_details",
            Self::ViewParticipantList => "view_participant_list",
            Self::ViewAllAllocations => "view_all_allocations",
            Self::ViewOwnAllocation => "view_own_allocation",
            Self::ViewAllPaymentRecords => "view_all_payment_records",
            Self::ViewOwnPaymentRecords => "view_own_payment_records",
            Self::ViewReceipts => "view_receipts",
            Self::EditSplit => "edit_split",
            Self::CancelSplit => "cancel_split",
            Self::SettleSplit => "settle_split",
            Self::SubscribeEvents => "subscribe_events",
            Self::ViewShareableSummary => "view_shareable_summary",
        }
    }
}

#[derive(Debug, Clone)]
pub struct SplitAccessContext {
    pub split_id: Uuid,
    pub user_id: Uuid,
    pub role: SplitRole,
    pub is_creator: bool,
    pub is_participant: bool,
    pub has_share: bool,
}

impl SplitAccessContext {
    pub fn can(&self, permission: SplitPermission) -> bool {
        match permission {
            SplitPermission::ViewShareableSummary => true,
            SplitPermission::ViewExpenseDetails
            | SplitPermission::ViewParticipantList
            | SplitPermission::ViewReceipts
            | SplitPermission::SubscribeEvents => self.is_creator || self.is_participant || self.has_share,
            SplitPermission::ViewOwnAllocation | SplitPermission::ViewOwnPaymentRecords => {
                self.is_creator || self.has_share || self.is_participant
            }
            SplitPermission::ViewAllAllocations
            | SplitPermission::ViewAllPaymentRecords
            | SplitPermission::EditSplit
            | SplitPermission::CancelSplit
            | SplitPermission::SettleSplit => self.is_creator,
        }
    }
}

#[derive(Debug, Serialize, FromRow)]
pub struct ParticipantSummary {
    pub user_id: Uuid,
    pub username: Option<String>,
    pub joined_at: NaiveDateTime,
}

/// Shareable summary deliberately excludes creator/participant identities,
/// individual allocations, payment records, tx references, receipts, and
/// audit/cancellation metadata.
#[derive(Debug, Serialize)]
pub struct ShareableSplitSummary {
    pub id: Uuid,
    pub title: String,
    pub description: String,
    pub category: Option<String>,
    pub total_amount: i64,
    pub currency: String,
    pub status: String,
    pub deadline: Option<NaiveDateTime>,
    pub participant_count: i64,
    pub paid_participant_count: i64,
    pub total_paid_amount: i64,
    pub progress_percent: f64,
}

#[derive(Debug, Serialize)]
pub struct ScopedSplitDetails {
    pub split: SplitPayment,
    pub role: SplitRole,
    pub shares: Vec<SplitShare>,
    pub installments: Vec<Installment>,
}

#[derive(Debug, Serialize)]
pub struct SplitReceipt {
    pub installment_id: Uuid,
    pub split_id: Uuid,
    pub share_id: Uuid,
    pub amount: i64,
    pub asset: String,
    pub status: String,
    pub tx_reference: String,
    pub recorded_at: NaiveDateTime,
}

async fn log_unauthorized_access(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
    permission: SplitPermission,
    reason: &'static str,
) {
    tracing::warn!(
        event = "split_unauthorized_access",
        split_id = %split_id,
        user_id = %user_id,
        permission = permission.as_str(),
        reason = reason,
        "unauthorized access attempt on split payment"
    );

    // Best-effort audit record; never mask the 403 error if audit logging fails.
    let _ = sqlx::query(
        r#"
        INSERT INTO split_payment_audit_logs (split_id, actor_id, action, old_values, new_values)
        VALUES ($1, $2, 'unauthorized_access_attempt', NULL, $3)
        "#,
    )
    .bind(split_id)
    .bind(user_id)
    .bind(json!({
        "permission": permission.as_str(),
        "reason": reason,
    }))
    .execute(pool)
    .await;
}

/// Resolve caller's role for a split payment. Returns `SplitNotFound` if the
/// split itself does not exist.
pub async fn resolve_access(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<SplitAccessContext, SplitPaymentError> {
    let creator_id: Option<Uuid> =
        sqlx::query_scalar("SELECT creator_id FROM split_payments WHERE id = $1")
            .bind(split_id)
            .fetch_optional(pool)
            .await?;

    let creator_id = creator_id.ok_or(SplitPaymentError::SplitNotFound)?;
    let is_creator = creator_id == user_id;

    let is_participant: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM split_participants WHERE split_id = $1 AND user_id = $2)",
    )
    .bind(split_id)
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let has_share: bool = sqlx::query_scalar(
        "SELECT EXISTS (SELECT 1 FROM split_payment_shares WHERE split_id = $1 AND user_id = $2)",
    )
    .bind(split_id)
    .bind(user_id)
    .fetch_one(pool)
    .await?;

    let role = if is_creator {
        SplitRole::Creator
    } else if is_participant || has_share {
        SplitRole::Participant
    } else {
        SplitRole::None
    };

    Ok(SplitAccessContext {
        split_id,
        user_id,
        role,
        is_creator,
        is_participant,
        has_share,
    })
}

/// Authorize a user for a specific permission on a split payment. Rejects and
/// logs unauthorized attempts.
pub async fn authorize(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
    permission: SplitPermission,
) -> Result<SplitAccessContext, SplitPaymentError> {
    let ctx = resolve_access(pool, split_id, user_id).await?;
    if !ctx.can(permission) {
        let reason = match permission {
            SplitPermission::EditSplit
            | SplitPermission::CancelSplit
            | SplitPermission::SettleSplit
            | SplitPermission::ViewAllAllocations
            | SplitPermission::ViewAllPaymentRecords => "creator_required",
            _ => "not_participant",
        };
        log_unauthorized_access(pool, split_id, user_id, permission, reason).await;
        return Err(if reason == "creator_required" {
            SplitPaymentError::NotCreator
        } else {
            SplitPaymentError::NotParticipant
        });
    }
    Ok(ctx)
}

/// Fetch expense details scoped to the caller's role:
/// - Creators receive all shares and payment records.
/// - Participants receive only their own assigned share and payment records.
pub async fn get_scoped_split_details(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<ScopedSplitDetails, SplitPaymentError> {
    let ctx = authorize(pool, split_id, user_id, SplitPermission::ViewExpenseDetails).await?;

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
    .fetch_optional(pool)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    let shares = get_scoped_allocations_with_ctx(pool, &ctx).await?;
    let installments = get_scoped_payments_with_ctx(pool, &ctx).await?;

    Ok(ScopedSplitDetails {
        split,
        role: ctx.role,
        shares,
        installments,
    })
}

/// List participants for authorized viewers (excludes private contact fields).
pub async fn list_participants(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<Vec<ParticipantSummary>, SplitPaymentError> {
    authorize(pool, split_id, user_id, SplitPermission::ViewParticipantList).await?;

    let rows = sqlx::query_as::<_, ParticipantSummary>(
        r#"
        SELECT sp.user_id, u.username, sp.created_at AS joined_at
        FROM split_participants sp
        LEFT JOIN users u ON u.id = sp.user_id
        WHERE sp.split_id = $1
        ORDER BY sp.created_at ASC
        "#,
    )
    .bind(split_id)
    .fetch_all(pool)
    .await?;

    Ok(rows)
}

async fn get_scoped_allocations_with_ctx(
    pool: &PgPool,
    ctx: &SplitAccessContext,
) -> Result<Vec<SplitShare>, SplitPaymentError> {
    if ctx.is_creator {
        sqlx::query_as::<_, SplitShare>(
            "SELECT * FROM split_payment_shares WHERE split_id = $1 ORDER BY created_at ASC",
        )
        .bind(ctx.split_id)
        .fetch_all(pool)
        .await
        .map_err(SplitPaymentError::from)
    } else {
        sqlx::query_as::<_, SplitShare>(
            "SELECT * FROM split_payment_shares WHERE split_id = $1 AND user_id = $2 ORDER BY created_at ASC",
        )
        .bind(ctx.split_id)
        .bind(ctx.user_id)
        .fetch_all(pool)
        .await
        .map_err(SplitPaymentError::from)
    }
}

/// Fetch allocations scoped to the caller (creator: all; participant: own only).
pub async fn get_scoped_allocations(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<Vec<SplitShare>, SplitPaymentError> {
    let ctx = authorize(pool, split_id, user_id, SplitPermission::ViewOwnAllocation).await?;
    get_scoped_allocations_with_ctx(pool, &ctx).await
}

async fn get_scoped_payments_with_ctx(
    pool: &PgPool,
    ctx: &SplitAccessContext,
) -> Result<Vec<Installment>, SplitPaymentError> {
    if ctx.is_creator {
        sqlx::query_as::<_, Installment>(
            "SELECT * FROM split_payment_installments WHERE split_id = $1 ORDER BY created_at DESC",
        )
        .bind(ctx.split_id)
        .fetch_all(pool)
        .await
        .map_err(SplitPaymentError::from)
    } else {
        sqlx::query_as::<_, Installment>(
            "SELECT * FROM split_payment_installments WHERE split_id = $1 AND payer_id = $2 ORDER BY created_at DESC",
        )
        .bind(ctx.split_id)
        .bind(ctx.user_id)
        .fetch_all(pool)
        .await
        .map_err(SplitPaymentError::from)
    }
}

/// Fetch private payment records scoped to the caller (creator: all; participant: own only).
pub async fn get_scoped_payments(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<Vec<Installment>, SplitPaymentError> {
    let ctx = authorize(pool, split_id, user_id, SplitPermission::ViewOwnPaymentRecords).await?;
    get_scoped_payments_with_ctx(pool, &ctx).await
}

/// Fetch confirmed payment receipts scoped to the caller (creator: all; participant: own only).
pub async fn get_scoped_receipts(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<Vec<SplitReceipt>, SplitPaymentError> {
    let ctx = authorize(pool, split_id, user_id, SplitPermission::ViewReceipts).await?;

    let rows = if ctx.is_creator {
        sqlx::query_as::<_, Installment>(
            r#"
            SELECT * FROM split_payment_installments
            WHERE split_id = $1 AND status = 'confirmed'
            ORDER BY updated_at DESC
            "#,
        )
        .bind(ctx.split_id)
        .fetch_all(pool)
        .await?
    } else {
        sqlx::query_as::<_, Installment>(
            r#"
            SELECT * FROM split_payment_installments
            WHERE split_id = $1 AND payer_id = $2 AND status = 'confirmed'
            ORDER BY updated_at DESC
            "#,
        )
        .bind(ctx.split_id)
        .bind(ctx.user_id)
        .fetch_all(pool)
        .await?
    };

    Ok(rows
        .into_iter()
        .map(|i| SplitReceipt {
            installment_id: i.id,
            split_id: i.split_id,
            share_id: i.share_id,
            amount: i.amount,
            asset: i.asset,
            status: i.status,
            tx_reference: i.tx_reference,
            recorded_at: i.updated_at,
        })
        .collect())
}

/// Produce a shareable summary excluding sensitive financial & personal data.
pub async fn get_shareable_summary(
    pool: &PgPool,
    split_id: Uuid,
) -> Result<ShareableSplitSummary, SplitPaymentError> {
    #[derive(FromRow)]
    struct SummaryRow {
        id: Uuid,
        title: String,
        description: String,
        category: Option<String>,
        total_amount: i64,
        currency: String,
        status: String,
        deadline: Option<NaiveDateTime>,
    }

    let split = sqlx::query_as::<_, SummaryRow>(
        r#"
        SELECT id, title, description, category, total_amount, currency, status, deadline
        FROM split_payments
        WHERE id = $1
        "#,
    )
    .bind(split_id)
    .fetch_optional(pool)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    #[derive(FromRow)]
    struct AggregateRow {
        participant_count: i64,
        paid_participant_count: i64,
        total_paid_amount: i64,
    }

    let agg = sqlx::query_as::<_, AggregateRow>(
        r#"
        SELECT
            COUNT(*)::bigint AS participant_count,
            COUNT(*) FILTER (WHERE status = 'paid')::bigint AS paid_participant_count,
            COALESCE(SUM(paid_amount), 0)::bigint AS total_paid_amount
        FROM split_payment_shares
        WHERE split_id = $1
        "#,
    )
    .bind(split_id)
    .fetch_one(pool)
    .await?;

    let progress_percent = if split.total_amount > 0 {
        ((agg.total_paid_amount as f64 / split.total_amount as f64) * 100.0).min(100.0)
    } else {
        0.0
    };

    Ok(ShareableSplitSummary {
        id: split.id,
        title: split.title,
        description: split.description,
        category: split.category,
        total_amount: split.total_amount,
        currency: split.currency,
        status: split.status,
        deadline: split.deadline,
        participant_count: agg.participant_count,
        paid_participant_count: agg.paid_participant_count,
        total_paid_amount: agg.total_paid_amount,
        progress_percent,
    })
}
