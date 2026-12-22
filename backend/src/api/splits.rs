use axum::{
    extract::{Extension, Path, Query, State},
    http::StatusCode,
    middleware,
    response::IntoResponse,
    routing::{get, patch, post},
    Json, Router,
};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::{PgPool, Row};
use uuid::Uuid;

use super::auth_middleware::AuthenticatedUser;

#[derive(Debug, Deserialize)]
pub struct DashboardQuery {
    pub filter: Option<String>, // created|received|active|completed|pending|cancelled|overdue|all
    pub page: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize, Clone)]
pub struct SplitParticipantRow {
    pub address: String,
    pub username: Option<String>,
    pub amount: f64,
    pub paid: bool,
    pub amount_paid: f64,
    pub outstanding_amount: f64,
    pub payment_status: String,
    pub is_current_user: bool,
}

#[derive(Debug, Serialize, Clone)]
pub struct SplitPaymentRow {
    pub id: Uuid,
    pub title: String,
    pub description: String,
    pub total_amount: f64,
    pub asset: String,
    pub category: String,
    pub deadline: Option<DateTime<Utc>>,
    pub status: String,
    pub split_method: String,
    pub creator_address: String,
    pub creator_username: Option<String>,
    pub participants: Vec<SplitParticipantRow>,
    pub amount_paid: f64,
    pub remaining_balance: f64,
    pub created_at: DateTime<Utc>,
    pub privacy_mode: String,
    pub is_creator: bool,
    pub is_participant: bool,
    pub is_overdue: bool,
}

#[derive(Debug, Serialize)]
pub struct FinancialSummary {
    pub total_splits: i64,
    pub total_volume: f64,
    pub total_collected: f64,
    pub total_outstanding: f64,
}

#[derive(Debug, Serialize)]
pub struct SplitDashboardResponse {
    pub created_by_user: Vec<SplitPaymentRow>,
    pub received_from_others: Vec<SplitPaymentRow>,
    pub active: Vec<SplitPaymentRow>,
    pub completed: Vec<SplitPaymentRow>,
    pub pending: Vec<SplitPaymentRow>,
    pub cancelled: Vec<SplitPaymentRow>,
    pub overdue: Vec<SplitPaymentRow>,
    // Backward-compatible keys used by existing mobile service.
    pub created_by_me: Vec<SplitPaymentRow>,
    pub received: Vec<SplitPaymentRow>,
    pub pending_contributions: Vec<SplitPaymentRow>,
    pub summary: FinancialSummary,
    pub pagination: Pagination,
}

#[derive(Debug, Serialize)]
pub struct Pagination {
    pub page: i64,
    pub limit: i64,
    pub total: i64,
    pub has_more: bool,
}

#[derive(Debug, Deserialize)]
pub struct CreateSplitRequest {
    pub title: String,
    pub description: Option<String>,
    pub total_amount: f64,
    pub asset: Option<String>,
    pub category: Option<String>,
    pub deadline: Option<DateTime<Utc>>,
    pub split_method: Option<String>,
    pub participants: Option<Vec<CreateSplitParticipant>>,
    pub privacy_mode: Option<String>,
    pub allow_partial_payments: Option<bool>,
    pub idempotency_key: Option<String>,
}

#[derive(Debug, Deserialize)]
pub struct CreateSplitParticipant {
    pub address: String,
    pub amount: Option<f64>,
}

#[derive(Debug, Deserialize)]
pub struct UpdatePrivacyRequest {
    pub privacy_mode: String,
}

fn cents_to_major(cents: i64) -> f64 {
    cents as f64 / 1_000_000.0
}

fn major_to_cents(amount: f64) -> i64 {
    (amount * 1_000_000.0).round() as i64
}

fn payment_status(amount_paid: i64, amount_assigned: i64) -> &'static str {
    if amount_paid <= 0 {
        "unpaid"
    } else if amount_paid < amount_assigned {
        "partial"
    } else {
        "paid"
    }
}

fn is_overdue(status: &str, deadline: Option<DateTime<Utc>>) -> bool {
    matches!(status, "active" | "pending")
        && deadline.map(|d| d < Utc::now()).unwrap_or(false)
}

async fn fetch_participants(
    pool: &PgPool,
    split_id: Uuid,
    current_user_id: Uuid,
) -> Result<Vec<SplitParticipantRow>, sqlx::Error> {
    let rows = sqlx::query(
        r#"
        SELECT sp.address,
               u.username,
               sp.amount_assigned,
               sp.amount_paid,
               sp.user_id
        FROM split_participants sp
        LEFT JOIN users u ON u.id = sp.user_id
        WHERE sp.split_id = $1
        ORDER BY sp.created_at ASC
        "#,
    )
    .bind(split_id)
    .fetch_all(pool)
    .await?;

    Ok(rows
        .into_iter()
        .map(|r| {
            let amount_assigned: i64 = r.get("amount_assigned");
            let amount_paid: i64 = r.get("amount_paid");
            let uid: Option<Uuid> = r.get("user_id");
            let outstanding = (amount_assigned - amount_paid).max(0);
            SplitParticipantRow {
                address: r.get("address"),
                username: r.get("username"),
                amount: cents_to_major(amount_assigned),
                paid: amount_paid >= amount_assigned && amount_assigned > 0,
                amount_paid: cents_to_major(amount_paid),
                outstanding_amount: cents_to_major(outstanding),
                payment_status: payment_status(amount_paid, amount_assigned).to_string(),
                is_current_user: uid == Some(current_user_id),
            }
        })
        .collect())
}

fn filter_matches(filter: &str, row: &SplitPaymentRow) -> bool {
    match filter {
        "all" => true,
        "created" => row.is_creator,
        "received" => row.is_participant && !row.is_creator,
        "active" => row.status == "active" && !row.is_overdue,
        "completed" => row.status == "completed",
        "pending" => row.status == "pending" || (row.status == "active" && row.remaining_balance > 0.0),
        "cancelled" => row.status == "cancelled",
        "overdue" => row.is_overdue,
        _ => true,
    }
}

pub async fn get_split_dashboard(
    State(pool): State<PgPool>,
    Extension(user): Extension<AuthenticatedUser>,
    Query(query): Query<DashboardQuery>,
) -> impl IntoResponse {
    let page = query.page.unwrap_or(1).max(1);
    let limit = query.limit.unwrap_or(20).clamp(1, 100);
    let offset = (page - 1) * limit;
    let filter = query.filter.unwrap_or_else(|| "all".to_string()).to_lowercase();

    // Single query for splits visible to the user (created by them or where they participate).
    let rows = sqlx::query(
        r#"
        SELECT DISTINCT ON (s.id)
            s.id,
            s.title,
            s.description,
            s.total_amount,
            s.asset,
            s.category,
            s.deadline,
            s.status,
            s.split_method,
            s.creator_id,
            creator.address AS creator_address,
            creator.username AS creator_username,
            s.privacy_mode,
            s.created_at,
            COALESCE((SELECT SUM(sp.amount_paid) FROM split_participants sp WHERE sp.split_id = s.id), 0) AS amount_paid
        FROM split_payments s
        JOIN users creator ON creator.id = s.creator_id
        LEFT JOIN split_participants me ON me.split_id = s.id AND (me.user_id = $1)
        WHERE s.creator_id = $1 OR me.user_id = $1
        ORDER BY s.id, s.created_at DESC
        "#,
    )
    .bind(user.id)
    .fetch_all(&pool)
    .await;

    let rows = match rows {
        Ok(r) => r,
        Err(e) => {
            return (
                StatusCode::INTERNAL_SERVER_ERROR,
                Json(serde_json::json!({ "error": format!("Failed to load split dashboard: {e}") })),
            )
                .into_response();
        }
    };

    let mut items: Vec<SplitPaymentRow> = Vec::with_capacity(rows.len());
    for r in rows {
        let split_id: Uuid = r.get("id");
        let creator_id: Uuid = r.get("creator_id");
        let status: String = r.get("status");
        let deadline: Option<DateTime<Utc>> = r.get("deadline");
        let total_amount: i64 = r.get("total_amount");
        let amount_paid: i64 = r.get("amount_paid");
        let participants = match fetch_participants(&pool, split_id, user.id).await {
            Ok(p) => p,
            Err(e) => {
                return (
                    StatusCode::INTERNAL_SERVER_ERROR,
                    Json(serde_json::json!({ "error": format!("Failed to load participants: {e}") })),
                )
                    .into_response();
            }
        };
        let is_creator = creator_id == user.id;
        let is_participant = participants.iter().any(|p| p.is_current_user);
        let overdue = is_overdue(&status, deadline);
        let remaining = (total_amount - amount_paid).max(0);
        items.push(SplitPaymentRow {
            id: split_id,
            title: r.get("title"),
            description: r.get("description"),
            total_amount: cents_to_major(total_amount),
            asset: r.get("asset"),
            category: r.get("category"),
            deadline,
            status: status.clone(),
            split_method: r.get("split_method"),
            creator_address: r.get("creator_address"),
            creator_username: r.get("creator_username"),
            participants,
            amount_paid: cents_to_major(amount_paid),
            remaining_balance: cents_to_major(remaining),
            created_at: r.get("created_at"),
            privacy_mode: r.get("privacy_mode"),
            is_creator,
            is_participant,
            is_overdue: overdue,
        });
    }

    // Sort newest first for stable dashboard display.
    items.sort_by(|a, b| b.created_at.cmp(&a.created_at));

    let filtered: Vec<SplitPaymentRow> = items
        .into_iter()
        .filter(|row| filter_matches(&filter, row))
        .collect();

    let total = filtered.len() as i64;
    let paged: Vec<SplitPaymentRow> = filtered
        .into_iter()
        .skip(offset as usize)
        .take(limit as usize)
        .collect();

    let created_by_user: Vec<SplitPaymentRow> = paged.iter().filter(|r| r.is_creator).cloned().collect();
    let received_from_others: Vec<SplitPaymentRow> = paged
        .iter()
        .filter(|r| r.is_participant && !r.is_creator)
        .cloned()
        .collect();
    let active: Vec<SplitPaymentRow> = paged
        .iter()
        .filter(|r| r.status == "active" && !r.is_overdue)
        .cloned()
        .collect();
    let completed: Vec<SplitPaymentRow> = paged.iter().filter(|r| r.status == "completed").cloned().collect();
    let pending: Vec<SplitPaymentRow> = paged
        .iter()
        .filter(|r| r.status == "pending" || (r.status == "active" && r.remaining_balance > 0.0))
        .cloned()
        .collect();
    let cancelled: Vec<SplitPaymentRow> = paged.iter().filter(|r| r.status == "cancelled").cloned().collect();
    let overdue: Vec<SplitPaymentRow> = paged.iter().filter(|r| r.is_overdue).cloned().collect();

    let summary = FinancialSummary {
        total_splits: total,
        total_volume: paged.iter().map(|r| r.total_amount).sum(),
        total_collected: paged.iter().map(|r| r.amount_paid).sum(),
        total_outstanding: paged.iter().map(|r| r.remaining_balance).sum(),
    };

    let response = SplitDashboardResponse {
        created_by_user: created_by_user.clone(),
        received_from_others: received_from_others.clone(),
        active,
        completed,
        pending: pending.clone(),
        cancelled,
        overdue,
        // Compat aliases
        created_by_me: created_by_user,
        received: received_from_others,
        pending_contributions: pending,
        summary,
        pagination: Pagination {
            page,
            limit,
            total,
            has_more: offset + (limit as i64) < total,
        },
    };

    (StatusCode::OK, Json(response)).into_response()
}

pub async fn get_split_by_id(
    State(pool): State<PgPool>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> impl IntoResponse {
    let row = sqlx::query(
        r#"
        SELECT s.id, s.title, s.description, s.total_amount, s.asset, s.category, s.deadline,
               s.status, s.split_method, s.creator_id, creator.address AS creator_address,
               creator.username AS creator_username, s.privacy_mode, s.created_at,
               COALESCE((SELECT SUM(sp.amount_paid) FROM split_participants sp WHERE sp.split_id = s.id), 0) AS amount_paid
        FROM split_payments s
        JOIN users creator ON creator.id = s.creator_id
        WHERE s.id = $1
        "#,
    )
    .bind(split_id)
    .fetch_optional(&pool)
    .await;

    let row = match row {
        Ok(Some(r)) => r,
        Ok(None) => return (StatusCode::NOT_FOUND, Json(serde_json::json!({"error":"Split not found"}))).into_response(),
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": e.to_string()}))).into_response(),
    };

    let creator_id: Uuid = row.get("creator_id");
    let status: String = row.get("status");
    let deadline: Option<DateTime<Utc>> = row.get("deadline");
    let total_amount: i64 = row.get("total_amount");
    let amount_paid: i64 = row.get("amount_paid");
    let participants = match fetch_participants(&pool, split_id, user.id).await {
        Ok(p) => p,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": e.to_string()}))).into_response(),
    };
    let is_creator = creator_id == user.id;
    let is_participant = participants.iter().any(|p| p.is_current_user);
    if !is_creator && !is_participant {
        return (StatusCode::FORBIDDEN, Json(serde_json::json!({"error":"Not authorized to view this split"}))).into_response();
    }
    // Privacy: participants_only means only participants/creator can view (already enforced above).
    // creator_and_participant is same set here; summary-only sharing is handled by a separate endpoint in future.

    let overdue = is_overdue(&status, deadline);
    let remaining = (total_amount - amount_paid).max(0);
    let resp = SplitPaymentRow {
        id: split_id,
        title: row.get("title"),
        description: row.get("description"),
        total_amount: cents_to_major(total_amount),
        asset: row.get("asset"),
        category: row.get("category"),
        deadline,
        status,
        split_method: row.get("split_method"),
        creator_address: row.get("creator_address"),
        creator_username: row.get("creator_username"),
        participants,
        amount_paid: cents_to_major(amount_paid),
        remaining_balance: cents_to_major(remaining),
        created_at: row.get("created_at"),
        privacy_mode: row.get("privacy_mode"),
        is_creator,
        is_participant,
        is_overdue: overdue,
    };
    (StatusCode::OK, Json(resp)).into_response()
}

pub async fn create_split(
    State(pool): State<PgPool>,
    Extension(user): Extension<AuthenticatedUser>,
    Json(payload): Json<CreateSplitRequest>,
) -> impl IntoResponse {
    if payload.title.trim().is_empty() || payload.total_amount <= 0.0 {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"error":"title and positive total_amount are required"}))).into_response();
    }
    let privacy_mode = payload.privacy_mode.clone().unwrap_or_else(|| "participants_only".to_string());
    let allowed = ["participants_only", "creator_and_participant", "shareable_summary"];
    if !allowed.contains(&privacy_mode.as_str()) {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"error":"invalid privacy_mode"}))).into_response();
    }

    let total_cents = major_to_cents(payload.total_amount);
    let split_method = payload.split_method.clone().unwrap_or_else(|| "equal".to_string());
    let asset = payload.asset.clone().unwrap_or_else(|| "USDC".to_string());
    let category = payload.category.clone().unwrap_or_else(|| "Other".to_string());
    let description = payload.description.clone().unwrap_or_default();
    let allow_partial = payload.allow_partial_payments.unwrap_or(true);

    let rec = sqlx::query(
        r#"
        INSERT INTO split_payments (creator_id, title, description, total_amount, asset, category, split_method, status, deadline, privacy_mode, allow_partial_payments)
        VALUES ($1, $2, $3, $4, $5, $6, $7, 'active', $8, $9, $10)
        RETURNING id
        "#,
    )
    .bind(user.id)
    .bind(payload.title.trim())
    .bind(&description)
    .bind(total_cents)
    .bind(&asset)
    .bind(&category)
    .bind(&split_method)
    .bind(payload.deadline)
    .bind(&privacy_mode)
    .bind(allow_partial)
    .fetch_one(&pool)
    .await;

    let rec = match rec {
        Ok(r) => r,
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": e.to_string()}))).into_response(),
    };
    let split_id: Uuid = rec.get("id");

    if let Some(participants) = payload.participants {
        for p in participants {
            let assigned = major_to_cents(p.amount.unwrap_or(0.0));
            let user_id: Option<Uuid> = sqlx::query("SELECT id FROM users WHERE address = $1 LIMIT 1")
                .bind(&p.address)
                .fetch_optional(&pool)
                .await
                .ok()
                .flatten()
                .map(|r| r.get("id"));
            let _ = sqlx::query(
                r#"
                INSERT INTO split_participants (split_id, user_id, address, amount_assigned, amount_paid, status)
                VALUES ($1, $2, $3, $4, 0, 'unpaid')
                ON CONFLICT (split_id, address) DO NOTHING
                "#,
            )
            .bind(split_id)
            .bind(user_id)
            .bind(&p.address)
            .bind(assigned)
            .execute(&pool)
            .await;
        }
    }

    // Return the created split.
    get_split_by_id(State(pool), Extension(user), Path(split_id)).await.into_response()
}

pub async fn update_split_privacy(
    State(pool): State<PgPool>,
    Extension(user): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(payload): Json<UpdatePrivacyRequest>,
) -> impl IntoResponse {
    let allowed = ["participants_only", "creator_and_participant", "shareable_summary"];
    if !allowed.contains(&payload.privacy_mode.as_str()) {
        return (StatusCode::BAD_REQUEST, Json(serde_json::json!({"error":"invalid privacy_mode"}))).into_response();
    }

    let row = sqlx::query("SELECT creator_id FROM split_payments WHERE id = $1")
        .bind(split_id)
        .fetch_optional(&pool)
        .await;
    let row = match row {
        Ok(Some(r)) => r,
        Ok(None) => return (StatusCode::NOT_FOUND, Json(serde_json::json!({"error":"Split not found"}))).into_response(),
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": e.to_string()}))).into_response(),
    };
    let creator_id: Uuid = row.get("creator_id");
    if creator_id != user.id {
        return (StatusCode::FORBIDDEN, Json(serde_json::json!({"error":"Only the creator can update privacy settings"}))).into_response();
    }

    let res = sqlx::query("UPDATE split_payments SET privacy_mode = $1, updated_at = NOW() WHERE id = $2")
        .bind(&payload.privacy_mode)
        .bind(split_id)
        .execute(&pool)
        .await;
    if let Err(e) = res {
        return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": e.to_string()}))).into_response();
    }

    (StatusCode::OK, Json(serde_json::json!({"id": split_id, "privacy_mode": payload.privacy_mode}))).into_response()
}

pub async fn get_split_summary(
    State(pool): State<PgPool>,
    Path(split_id): Path<Uuid>,
) -> impl IntoResponse {
    // Shareable summary: excludes sensitive financial information (no participant addresses/usernames/amounts per person).
    let row = sqlx::query(
        r#"
        SELECT s.id, s.title, s.description, s.total_amount, s.asset, s.category, s.status, s.split_method,
               s.deadline, s.privacy_mode, s.created_at,
               COALESCE((SELECT COUNT(*) FROM split_participants sp WHERE sp.split_id = s.id), 0) AS participant_count,
               COALESCE((SELECT SUM(sp.amount_paid) FROM split_participants sp WHERE sp.split_id = s.id), 0) AS amount_paid
        FROM split_payments s
        WHERE s.id = $1
        "#,
    )
    .bind(split_id)
    .fetch_optional(&pool)
    .await;

    let row = match row {
        Ok(Some(r)) => r,
        Ok(None) => return (StatusCode::NOT_FOUND, Json(serde_json::json!({"error":"Split not found"}))).into_response(),
        Err(e) => return (StatusCode::INTERNAL_SERVER_ERROR, Json(serde_json::json!({"error": e.to_string()}))).into_response(),
    };
    let privacy_mode: String = row.get("privacy_mode");
    if privacy_mode != "shareable_summary" {
        return (StatusCode::FORBIDDEN, Json(serde_json::json!({"error":"This split does not allow a shareable summary"}))).into_response();
    }
    let total_amount: i64 = row.get("total_amount");
    let amount_paid: i64 = row.get("amount_paid");
    let remaining = (total_amount - amount_paid).max(0);
    let participant_count: i64 = row.get("participant_count");

    (StatusCode::OK, Json(serde_json::json!({
        "id": row.get::<Uuid, _>("id"),
        "title": row.get::<String, _>("title"),
        "description": row.get::<String, _>("description"),
        "total_amount": cents_to_major(total_amount),
        "asset": row.get::<String, _>("asset"),
        "category": row.get::<String, _>("category"),
        "status": row.get::<String, _>("status"),
        "split_method": row.get::<String, _>("split_method"),
        "deadline": row.get::<Option<DateTime<Utc>>, _>("deadline"),
        "participant_count": participant_count,
        "amount_paid": cents_to_major(amount_paid),
        "remaining_balance": cents_to_major(remaining),
        "created_at": row.get::<DateTime<Utc>, _>("created_at"),
        "privacy_mode": privacy_mode,
    }))).into_response()
}

pub fn split_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/dashboard", get(get_split_dashboard))
        .route("/", post(create_split))
        .route("/:id", get(get_split_by_id))
        .route("/:id/privacy", patch(update_split_privacy))
        .route("/:id/summary", get(get_split_summary))
        .layer(middleware::from_fn_with_state(
            pool.clone(),
            crate::api::split_idempotency::split_idempotency,
        ))
        .layer(middleware::from_fn_with_state(
            crate::api::split_rate_limit::SplitRateLimiter::from_env(),
            crate::api::split_rate_limit::split_rate_limit,
        ))
        .with_state(pool)
}
