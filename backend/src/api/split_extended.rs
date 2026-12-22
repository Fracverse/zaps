use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    middleware,
    response::{IntoResponse, Response},
    routing::{get, patch, post},
    Extension, Json, Router,
};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::api::auth_middleware::AuthenticatedUser;
use crate::services::split_history::{self, HistoryError, HistoryFilters};
use crate::services::split_notifications::{self, NotificationError};
use crate::services::split_refunds::{
    self, CompleteRefundInput, RefundError, RequestRefundInput,
};
use crate::services::split_scheduler::{self, SplitReminderPreferences};

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

fn err(code: StatusCode, msg: impl Into<String>) -> Response {
    (code, Json(ErrorBody { error: msg.into() })).into_response()
}

fn map_history_err(e: HistoryError) -> Response {
    match e {
        HistoryError::SplitNotFound => err(StatusCode::NOT_FOUND, "split_not_found"),
        HistoryError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        HistoryError::InvalidFilter(msg) => err(StatusCode::BAD_REQUEST, msg),
        HistoryError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

fn map_notification_err(e: NotificationError) -> Response {
    match e {
        NotificationError::SplitNotFound => err(StatusCode::NOT_FOUND, "split_not_found"),
        NotificationError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        NotificationError::InvalidKind(msg) => err(StatusCode::BAD_REQUEST, msg),
        NotificationError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

fn map_refund_err(e: RefundError) -> Response {
    match e {
        RefundError::SplitNotFound | RefundError::ShareNotFound => {
            err(StatusCode::NOT_FOUND, "not_found")
        }
        RefundError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        RefundError::NotEligible(msg) => err(StatusCode::CONFLICT, msg),
        RefundError::AmountExceedsEligible => {
            err(StatusCode::BAD_REQUEST, "amount_exceeds_eligible")
        }
        RefundError::DuplicateRefund => err(StatusCode::CONFLICT, "duplicate_refund"),
        RefundError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

// ── History (#1328) ───────────────────────────────────────────────────────────

/// GET /api/splits/:id/history
/// #1328 — Contribution history for a split with filters and pagination.
pub async fn get_contribution_history(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Query(filters): Query<HistoryFilters>,
) -> Response {
    match split_history::list_contribution_history(&pool, split_id, auth.id, filters).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_history_err(e),
    }
}

// ── Scheduler / Reminders (#1329) ─────────────────────────────────────────────

/// GET /api/splits/:id/reminder-preferences
/// #1329 — Get reminder preferences for the authenticated user on a split.
pub async fn get_reminder_preferences(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_scheduler::get_reminder_preferences(&pool, split_id, auth.id).await {
        Ok(prefs) => (StatusCode::OK, Json(prefs)).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, format!("{:?}", e)),
    }
}

/// PATCH /api/splits/:id/reminder-preferences
/// #1329 — Update reminder preferences for the authenticated user on a split.
pub async fn update_reminder_preferences(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(body): Json<SplitReminderPreferences>,
) -> Response {
    match split_scheduler::update_reminder_preferences(
        &pool,
        split_id,
        auth.id,
        body.enabled,
        Some(body.reminder_intervals_hours),
    )
    .await
    {
        Ok(prefs) => (StatusCode::OK, Json(prefs)).into_response(),
        Err(e) => err(StatusCode::INTERNAL_SERVER_ERROR, format!("{:?}", e)),
    }
}

// ── Notifications (#1330) ─────────────────────────────────────────────────────

#[derive(serde::Deserialize)]
pub struct NotificationsQuery {
    split_id: Option<Uuid>,
    unread_only: Option<bool>,
    limit: Option<i64>,
    offset: Option<i64>,
}

/// GET /api/split-notifications
/// #1330 — List notifications for the authenticated user.
pub async fn list_notifications(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Query(q): Query<NotificationsQuery>,
) -> Response {
    let limit = q.limit.unwrap_or(20).clamp(1, 100);
    let offset = q.offset.unwrap_or(0).max(0);
    match split_notifications::list_notifications(
        &pool,
        auth.id,
        q.split_id,
        q.unread_only.unwrap_or(false),
        limit,
        offset,
    )
    .await
    {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_notification_err(e),
    }
}

/// POST /api/split-notifications/:id/read
/// #1330 — Mark a notification as read.
pub async fn mark_notification_read(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(notification_id): Path<Uuid>,
) -> Response {
    match split_notifications::mark_read(&pool, notification_id, auth.id).await {
        Ok(()) => StatusCode::NO_CONTENT.into_response(),
        Err(e) => map_notification_err(e),
    }
}

/// POST /api/split-notifications/read-all
/// #1330 — Mark all (or all for a split) as read.
pub async fn mark_all_notifications_read(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Query(q): Query<NotificationsQuery>,
) -> Response {
    match split_notifications::mark_all_read(&pool, auth.id, q.split_id).await {
        Ok(count) => (StatusCode::OK, Json(serde_json::json!({ "marked_read": count }))).into_response(),
        Err(e) => map_notification_err(e),
    }
}

// ── Refunds (#1332) ───────────────────────────────────────────────────────────

/// POST /api/splits/:id/shares/:share_id/refund
/// #1332 — Request a refund for a split payment share.
pub async fn request_refund(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path((split_id, share_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<RequestRefundInput>,
) -> Response {
    match split_refunds::request_refund(&pool, split_id, share_id, auth.id, req).await {
        Ok(refund) => (StatusCode::CREATED, Json(refund)).into_response(),
        Err(e) => map_refund_err(e),
    }
}

/// GET /api/splits/:id/refunds
/// #1332 — List refunds for a split.
pub async fn list_refunds(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_refunds::list_refunds(&pool, split_id, auth.id).await {
        Ok(refunds) => (StatusCode::OK, Json(refunds)).into_response(),
        Err(e) => map_refund_err(e),
    }
}

/// PATCH /api/splits/refunds/:refund_id
/// #1332 — Update refund status (creator only).
pub async fn update_refund(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(refund_id): Path<Uuid>,
    Json(input): Json<CompleteRefundInput>,
) -> Response {
    match split_refunds::update_refund_status(&pool, refund_id, auth.id, input).await {
        Ok(refund) => (StatusCode::OK, Json(refund)).into_response(),
        Err(e) => map_refund_err(e),
    }
}

// ── Router ────────────────────────────────────────────────────────────────────

pub fn split_extended_routes(pool: PgPool) -> Router {
    Router::new()
        // History
        .route("/:id/history", get(get_contribution_history))
        // Reminders
        .route(
            "/:id/reminder-preferences",
            get(get_reminder_preferences).patch(update_reminder_preferences),
        )
        // Refunds
        .route("/:id/shares/:share_id/refund", post(request_refund))
        .route("/:id/refunds", get(list_refunds))
        .layer(middleware::from_fn_with_state(
            pool.clone(),
            crate::api::split_idempotency::split_idempotency,
        ))
        .with_state(pool.clone())
}

pub fn split_refund_management_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/refunds/:refund_id", patch(update_refund))
        .with_state(pool)
}

pub fn split_notification_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/", get(list_notifications))
        .route("/read-all", post(mark_all_notifications_read))
        .route("/:id/read", post(mark_notification_read))
        .with_state(pool)
}
