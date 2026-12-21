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

#[derive(Debug, Deserialize)]
pub struct ShareAllocationInput {
    pub user_id: Uuid,
    pub assigned_amount: i64,
}

#[derive(Debug, Deserialize)]
pub struct UpdateSplitPaymentRequest {
    pub title: Option<String>,
    pub description: Option<String>,
    pub deadline: Option<Option<NaiveDateTime>>,
    /// When provided, replaces allocations for the listed users. Existing confirmed payments
    /// are preserved; assignments cannot be reduced below already-paid amounts.
    pub allocations: Option<Vec<ShareAllocationInput>>,
}

#[derive(Debug, Serialize)]
pub struct UpdateSplitPaymentResponse {
    pub split: SplitPayment,
    pub shares: Vec<SplitShare>,
    pub changed_fields: Vec<String>,
}

async fn notify_split_participants(
    tx: &mut Transaction<'_, Postgres>,
    split_id: Uuid,
    kind: &str,
    message: &str,
) -> Result<()> {
    // Notify all current share holders.
    let user_ids: Vec<Uuid> = sqlx::query_scalar(
        "SELECT user_id FROM split_payment_shares WHERE split_id = $1",
    )
    .bind(split_id)
    .fetch_all(&mut **tx)
    .await?;
    for uid in user_ids {
        sqlx::query(
            "INSERT INTO split_payment_notifications (split_id, user_id, kind, message) VALUES ($1, $2, $3, $4)",
        )
        .bind(split_id)
        .bind(uid)
        .bind(kind)
        .bind(message)
        .execute(&mut **tx)
        .await?;
    }
    Ok(())
}

async fn audit_split_change(
    tx: &mut Transaction<'_, Postgres>,
    split_id: Uuid,
    actor_id: Uuid,
    action: &str,
    old_values: serde_json::Value,
    new_values: serde_json::Value,
) -> Result<()> {
    sqlx::query(
        r#"
        INSERT INTO split_payment_audit_logs (split_id, actor_id, action, old_values, new_values)
        VALUES ($1, $2, $3, $4, $5)
        "#,
    )
    .bind(split_id)
    .bind(actor_id)
    .bind(action)
    .bind(old_values)
    .bind(new_values)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

/// #1321 - Edit/modify an eligible split payment.
/// Only the creator may edit. Completed/cancelled splits cannot be edited.
/// Existing confirmed payments are never altered; allocation reductions below paid amounts are rejected.
pub async fn update_split_payment(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
    req: UpdateSplitPaymentRequest,
) -> Result<UpdateSplitPaymentResponse> {
    let mut tx = pool.begin().await?;
    let split = sqlx::query_as::<_, SplitPayment>(
        "SELECT * FROM split_payments WHERE id = $1 FOR UPDATE",
    )
    .bind(split_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    if split.creator_id != actor_id {
        return Err(SplitPaymentError::NotCreator);
    }
    if !["draft", "pending", "active"].contains(&split.status.as_str()) {
        return Err(SplitPaymentError::SplitNotEditable);
    }

    let mut changed_fields: Vec<String> = Vec::new();
    let mut new_title = split.title.clone();
    let mut new_description = split.description.clone();
    let mut new_deadline = split.deadline;
    let mut new_total = split.total_amount;

    if let Some(title) = req.title.as_ref() {
        let trimmed = title.trim();
        if trimmed.is_empty() || trimmed.len() > 200 {
            return Err(SplitPaymentError::InvalidField("invalid_title"));
        }
        if trimmed != split.title {
            new_title = trimmed.to_string();
            changed_fields.push("title".to_string());
        }
    }
    if let Some(description) = req.description.as_ref() {
        if description != &split.description {
            new_description = description.clone();
            changed_fields.push("description".to_string());
        }
    }
    if let Some(deadline) = req.deadline.clone() {
        if deadline != split.deadline {
            new_deadline = deadline;
            changed_fields.push("deadline".to_string());
        }
    }

    // Apply allocation changes safely.
    if let Some(allocations) = req.allocations.as_ref() {
        if allocations.is_empty() {
            return Err(SplitPaymentError::InvalidField("allocations_required"));
        }
        // Validate no duplicate users and positive amounts.
        let mut seen = std::collections::HashSet::new();
        for a in allocations {
            if !seen.insert(a.user_id) {
                return Err(SplitPaymentError::InvalidField("duplicate_allocation_user"));
            }
            if a.assigned_amount <= 0 {
                return Err(SplitPaymentError::InvalidAmount);
            }
        }

        // Lock existing shares.
        let existing_shares = sqlx::query_as::<_, SplitShare>(
            "SELECT * FROM split_payment_shares WHERE split_id = $1 FOR UPDATE",
        )
        .bind(split_id)
        .fetch_all(&mut **tx)
        .await?;
        let existing_map: std::collections::HashMap<Uuid, SplitShare> =
            existing_shares.iter().cloned().map(|s| (s.user_id, s)).collect();

        // Reject removals/changes that would silently alter existing confirmed payments.
        for (user_id, old_share) in &existing_map {
            match allocations.iter().find(|a| &a.user_id == user_id) {
                None => {
                    if old_share.paid_amount > 0 {
                        return Err(SplitPaymentError::InvalidField(
                            "cannot_remove_share_with_payments",
                        ));
                    }
                }
                Some(new_alloc) => {
                    if new_alloc.assigned_amount < old_share.paid_amount {
                        // Would silently alter/invalidate confirmed payments.
                        return Err(SplitPaymentError::InvalidField(
                            "cannot_reduce_below_paid_amount",
                        ));
                    }
                }
            }
        }

        // Upsert allocations.
        for alloc in allocations {
            if let Some(old) = existing_map.get(&alloc.user_id) {
                if alloc.assigned_amount != old.assigned_amount {
                    let new_outstanding = alloc.assigned_amount - old.paid_amount;
                    let new_status = if new_outstanding == 0 { "paid" } else if old.paid_amount > 0 { "partial" } else { "pending" };
                    sqlx::query(
                        r#"
                        UPDATE split_payment_shares
                        SET assigned_amount = $2, outstanding_amount = $3, status = $4, updated_at = NOW()
                        WHERE id = $1
                        "#,
                    )
                    .bind(old.id)
                    .bind(alloc.assigned_amount)
                    .bind(new_outstanding)
                    .bind(new_status)
                    .execute(&mut **tx)
                    .await?;
                }
            } else {
                // New participant share. Also ensure participant row exists.
                sqlx::query(
                    "INSERT INTO split_participants (split_id, user_id) VALUES ($1, $2) ON CONFLICT (split_id, user_id) DO NOTHING",
                )
                .bind(split_id)
                .bind(alloc.user_id)
                .execute(&mut **tx)
                .await?;
                sqlx::query(
                    r#"
                    INSERT INTO split_payment_shares (split_id, user_id, assigned_amount, paid_amount, outstanding_amount, status)
                    VALUES ($1, $2, $3, 0, $3, 'pending')
                    "#,
                )
                .bind(split_id)
                .bind(alloc.user_id)
                .bind(alloc.assigned_amount)
                .execute(&mut **tx)
                .await?;
            }
        }

        // Remove shares with no payments that were omitted.
        for (user_id, old_share) in &existing_map {
            if !allocations.iter().any(|a| &a.user_id == *user_id) && old_share.paid_amount == 0 {
                sqlx::query("DELETE FROM split_payment_shares WHERE id = $1")
                    .bind(old_share.id)
                    .execute(&mut **tx)
                    .await?;
            }
        }

        let new_total_calc: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(assigned_amount), 0) FROM split_payment_shares WHERE split_id = $1",
        )
        .bind(split_id)
        .fetch_one(&mut *tx)
        .await?;
        if new_total_calc <= 0 {
            return Err(SplitPaymentError::InvalidField("total_amount_must_be_positive"));
        }
        if new_total_calc != split.total_amount {
            new_total = new_total_calc;
            changed_fields.push("allocations".to_string());
            changed_fields.push("total_amount".to_string());
        } else {
            // allocations may have changed even if total stayed same
            changed_fields.push("allocations".to_string());
        }
    }

    if changed_fields.is_empty() {
        let shares = sqlx::query_as::<_, SplitShare>(
            "SELECT * FROM split_payment_shares WHERE split_id = $1 ORDER BY created_at ASC",
        )
        .bind(split_id)
        .fetch_all(&mut **tx)
        .await?;
        tx.commit().await?;
        return Ok(UpdateSplitPaymentResponse { split, shares, changed_fields });
    }

    // Version bump + audit record (prevents silent changes).
    let old_values = serde_json::json!({
        "title": split.title,
        "description": split.description,
        "deadline": split.deadline,
        "total_amount": split.total_amount,
        "version": split.version,
    });
    let new_values = serde_json::json!({
        "title": new_title,
        "description": new_description,
        "deadline": new_deadline,
        "total_amount": new_total,
        "version": split.version + 1,
        "changed_fields": changed_fields,
    });

    let updated = sqlx::query_as::<_, SplitPayment>(
        r#"
        UPDATE split_payments
        SET title = $2,
            description = $3,
            deadline = $4,
            total_amount = $5,
            version = version + 1,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        "#,
    )
    .bind(split_id)
    .bind(&new_title)
    .bind(&new_description)
    .bind(new_deadline)
    .bind(new_total)
    .fetch_one(&mut *tx)
    .await?;

    audit_split_change(&mut tx, split_id, actor_id, "split_updated", old_values, new_values).await?;

    let msg = format!(
        "Split payment \"{}\" was updated (v{}). Please review the latest details.",
        updated.title, updated.version
    );
    notify_split_participants(&mut tx, split_id, "split_updated", &msg).await?;

    let shares = sqlx::query_as::<_, SplitShare>(
        "SELECT * FROM split_payment_shares WHERE split_id = $1 ORDER BY created_at ASC",
    )
    .bind(split_id)
    .fetch_all(&mut **tx)
    .await?;

    tx.commit().await?;
    Ok(UpdateSplitPaymentResponse {
        split: updated,
        shares,
        changed_fields,
    })
}

#[derive(Debug, Deserialize)]
pub struct CancelSplitPaymentRequest {
    pub reason: Option<String>,
}

#[derive(Debug, Serialize)]
pub struct RefundEvaluation {
    pub share_id: Uuid,
    pub user_id: Uuid,
    pub paid_amount: i64,
    pub refund_eligible: bool,
    pub reason: String,
}

#[derive(Debug, Serialize)]
pub struct CancelSplitPaymentResponse {
    pub split: SplitPayment,
    pub refund_evaluations: Vec<RefundEvaluation>,
}

/// #1322 - Cancel a split payment.
/// Only the creator can cancel an eligible (non-completed, non-cancelled) split.
/// Completed contributions are preserved. Refund eligibility is evaluated per share.
/// Participants are notified and cancelled splits cannot accept new payments.
pub async fn cancel_split_payment(
    pool: &PgPool,
    split_id: Uuid,
    actor_id: Uuid,
    req: CancelSplitPaymentRequest,
) -> Result<CancelSplitPaymentResponse> {
    let mut tx = pool.begin().await?;
    let split = sqlx::query_as::<_, SplitPayment>(
        "SELECT * FROM split_payments WHERE id = $1 FOR UPDATE",
    )
    .bind(split_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(SplitPaymentError::SplitNotFound)?;

    if split.creator_id != actor_id {
        return Err(SplitPaymentError::NotCreator);
    }
    match split.status.as_str() {
        "cancelled" => return Err(SplitPaymentError::SplitNotCancellable),
        "completed" => return Err(SplitPaymentError::SplitNotCancellable),
        "draft" | "pending" | "active" => {}
        _ => return Err(SplitPaymentError::SplitNotCancellable),
    }

    let shares = sqlx::query_as::<_, SplitShare>(
        "SELECT * FROM split_payment_shares WHERE split_id = $1 FOR UPDATE",
    )
    .bind(split_id)
    .fetch_all(&mut **tx)
    .await?;

    // Preserve completed contributions; evaluate refund eligibility.
    let mut refund_evaluations: Vec<RefundEvaluation> = Vec::new();
    for share in &shares {
        let (refund_eligible, reason) = if share.paid_amount > 0 {
            (true, "confirmed_contributions_preserved_refund_required".to_string())
        } else {
            (false, "no_confirmed_contributions".to_string())
        };
        refund_evaluations.push(RefundEvaluation {
            share_id: share.id,
            user_id: share.user_id,
            paid_amount: share.paid_amount,
            refund_eligible,
            reason,
        });
    }

    let reason = req
        .reason
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string());

    let updated = sqlx::query_as::<_, SplitPayment>(
        r#"
        UPDATE split_payments
        SET status = 'cancelled',
            cancelled_at = NOW(),
            cancelled_by = $2,
            cancellation_reason = $3,
            updated_at = NOW()
        WHERE id = $1
        RETURNING *
        "#,
    )
    .bind(split_id)
    .bind(actor_id)
    .bind(reason.as_deref())
    .fetch_one(&mut *tx)
    .await?;

    let old_values = serde_json::json!({
        "status": split.status,
        "cancelled_at": split.cancelled_at,
        "cancelled_by": split.cancelled_by,
    });
    let new_values = serde_json::json!({
        "status": updated.status,
        "cancelled_at": updated.cancelled_at,
        "cancelled_by": updated.cancelled_by,
        "cancellation_reason": updated.cancellation_reason,
        "refund_evaluations": refund_evaluations,
    });
    audit_split_change(
        &mut tx,
        split_id,
        actor_id,
        "split_cancelled",
        old_values,
        new_values,
    )
    .await?;

    let msg = format!(
        "Split payment \"{}\" was cancelled. No new payments will be accepted.",
        updated.title
    );
    notify_split_participants(&mut tx, split_id, "split_cancelled", &msg).await?;

    tx.commit().await?;
    Ok(CancelSplitPaymentResponse {
        split: updated,
        refund_evaluations,
    })
}
