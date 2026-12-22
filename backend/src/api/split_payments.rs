use axum::{
    extract::{Path, Query, State},
    http::StatusCode,
    middleware,
    response::{IntoResponse, Response},
    routing::{get, patch, post},
    Extension, Json, Router,
};
use serde::Serialize;
use serde_json::json;
use sqlx::PgPool;
use uuid::Uuid;

use crate::api::auth_middleware::AuthenticatedUser;
use crate::api::split_events::{self, SplitPaymentsState};
use crate::services::split_access;
use crate::services::split_payments::{
    self, CancelSplitPaymentRequest, InitiateSharePaymentRequest, ProcessInstallmentRequest,
    SplitPaymentError, UpdateSplitPaymentRequest,
};
use crate::services::split_search::{self, SplitSearchQuery};
use crate::services::split_settlement;

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

fn err(code: StatusCode, msg: impl Into<String>) -> Response {
    (code, Json(ErrorBody { error: msg.into() })).into_response()
}

fn map_err(e: SplitPaymentError) -> Response {
    match e {
        SplitPaymentError::SplitNotFound => err(StatusCode::NOT_FOUND, "split_not_found"),
        SplitPaymentError::ShareNotFound => err(StatusCode::NOT_FOUND, "share_not_found"),
        SplitPaymentError::NotParticipant => err(StatusCode::FORBIDDEN, "not_participant"),
        SplitPaymentError::NotCreator => err(StatusCode::FORBIDDEN, "not_creator"),
        SplitPaymentError::NotEligible(reason) => err(StatusCode::CONFLICT, reason),
        SplitPaymentError::InvalidAmount => err(StatusCode::BAD_REQUEST, "invalid_amount"),
        SplitPaymentError::UnsupportedAsset => err(StatusCode::BAD_REQUEST, "unsupported_asset"),
        SplitPaymentError::AmountExceedsOutstanding => {
            err(StatusCode::BAD_REQUEST, "amount_exceeds_outstanding")
        }
        SplitPaymentError::DuplicateInitiation => {
            err(StatusCode::CONFLICT, "duplicate_payment_initiation")
        }
        SplitPaymentError::SplitNotEditable => err(StatusCode::CONFLICT, "split_not_editable"),
        SplitPaymentError::SplitNotCancellable => err(StatusCode::CONFLICT, "split_not_cancellable"),
        SplitPaymentError::InvalidField(msg) => err(StatusCode::BAD_REQUEST, msg),
        SplitPaymentError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

/// GET /api/splits/search
/// #1335 - Search and filter split payments visible to the authenticated user.
pub async fn search_splits(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Query(query): Query<SplitSearchQuery>,
) -> Response {
    match split_search::search_split_payments(&pool, auth.id, query).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id
/// #1336 - Retrieve role-scoped split payment expense details.
pub async fn get_split_details(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_access::get_scoped_split_details(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/summary
/// #1336 - Retrieve sanitized shareable summary (excludes sensitive financial/personal data).
pub async fn get_split_summary(
    State(pool): State<PgPool>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_access::get_shareable_summary(&pool, split_id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/participants
/// #1336 - List split participants for authorized viewers.
pub async fn get_split_participants(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_access::list_participants(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/allocations
/// #1336 - Creator sees all allocations; participants see only their own.
pub async fn get_split_allocations(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_access::get_scoped_allocations(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/payments
/// #1336 - Creator sees all private payment records; participants see only their own.
pub async fn get_split_payments(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_access::get_scoped_payments(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/receipts
/// #1336 - Creator sees all confirmed receipts; participants see only their own.
pub async fn get_split_receipts(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_access::get_scoped_receipts(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// POST /api/splits/:id/pay
/// #1323 - Initiate an individual participant's contribution toward a split payment.
pub async fn initiate_share_payment(
    State(state): State<SplitPaymentsState>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(req): Json<InitiateSharePaymentRequest>,
) -> Response {
    match split_payments::initiate_share_payment(&state.pool, split_id, auth.id, req).await {
        Ok(res) => {
            let dedupe_key = format!("contribution_initiated:{}", res.installment.id);
            let _ = state
                .hub
                .publish(
                    &state.pool,
                    split_id,
                    "contribution_initiated",
                    Some(auth.id),
                    Some(res.installment.payer_id),
                    Some(&dedupe_key),
                    true,
                    json!({
                        "installment_id": res.installment.id,
                        "share_id": res.share.id,
                        "amount": res.installment.amount,
                        "asset": res.installment.asset,
                        "status": res.installment.status,
                    }),
                )
                .await;
            (StatusCode::CREATED, Json(res)).into_response()
        }
        Err(e) => map_err(e),
    }
}

/// POST /api/splits/:id/installments/:installment_id/process
/// #1324 - Confirm or fail a pending installment (partial payment processing).
pub async fn process_installment(
    State(state): State<SplitPaymentsState>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path((split_id, installment_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<ProcessInstallmentRequest>,
) -> Response {
    match split_payments::process_installment(&state.pool, split_id, installment_id, auth.id, req)
        .await
    {
        Ok(res) => {
            let event_type = if res.installment.status == "confirmed" {
                "contribution_confirmed"
            } else {
                "contribution_failed"
            };
            let dedupe_key = format!("{}:{}", event_type, res.installment.id);
            let _ = state
                .hub
                .publish(
                    &state.pool,
                    split_id,
                    event_type,
                    Some(auth.id),
                    Some(res.installment.payer_id),
                    Some(&dedupe_key),
                    true,
                    json!({
                        "installment_id": res.installment.id,
                        "share_id": res.share.id,
                        "amount": res.installment.amount,
                        "asset": res.installment.asset,
                        "status": res.installment.status,
                        "share_status": res.share.status,
                    }),
                )
                .await;

            if res.split_status == "completed" {
                let completed_key = format!("payment_completed:{}", split_id);
                let _ = state
                    .hub
                    .publish(
                        &state.pool,
                        split_id,
                        "payment_completed",
                        Some(auth.id),
                        None,
                        Some(&completed_key),
                        false,
                        json!({ "split_id": split_id, "status": "completed" }),
                    )
                    .await;
            }
            (StatusCode::OK, Json(res)).into_response()
        }
        Err(e) => map_err(e),
    }
}

/// PATCH /api/splits/:id
/// #1321 - Edit/modify an eligible split payment.
pub async fn update_split_payment(
    State(state): State<SplitPaymentsState>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(req): Json<UpdateSplitPaymentRequest>,
) -> Response {
    match split_payments::update_split_payment(&state.pool, split_id, auth.id, req).await {
        Ok(res) => {
            if !res.changed_fields.is_empty() {
                let dedupe_key = format!("split_updated:{}:v{}", split_id, res.split.version);
                let _ = state
                    .hub
                    .publish(
                        &state.pool,
                        split_id,
                        "split_updated",
                        Some(auth.id),
                        None,
                        Some(&dedupe_key),
                        false,
                        json!({
                            "split_id": split_id,
                            "version": res.split.version,
                            "changed_fields": res.changed_fields,
                        }),
                    )
                    .await;
            }
            (StatusCode::OK, Json(res)).into_response()
        }
        Err(e) => map_err(e),
    }
}

/// POST /api/splits/:id/cancel
/// #1322 - Cancel a split payment.
pub async fn cancel_split_payment(
    State(state): State<SplitPaymentsState>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(req): Json<CancelSplitPaymentRequest>,
) -> Response {
    match split_payments::cancel_split_payment(&state.pool, split_id, auth.id, req).await {
        Ok(res) => {
            let cancel_key = format!("split_cancelled:{}", split_id);
            let _ = state
                .hub
                .publish(
                    &state.pool,
                    split_id,
                    "split_cancelled",
                    Some(auth.id),
                    None,
                    Some(&cancel_key),
                    false,
                    json!({
                        "split_id": split_id,
                        "status": res.split.status,
                    }),
                )
                .await;

            for eval in &res.refund_evaluations {
                if eval.refund_eligible {
                    let refund_key = format!("refund_eligible:{}:{}", split_id, eval.share_id);
                    let _ = state
                        .hub
                        .publish(
                            &state.pool,
                            split_id,
                            "refund_eligible",
                            Some(auth.id),
                            Some(eval.user_id),
                            Some(&refund_key),
                            true,
                            json!({
                                "share_id": eval.share_id,
                                "paid_amount": eval.paid_amount,
                                "reason": eval.reason,
                            }),
                        )
                        .await;
                }
            }
            (StatusCode::OK, Json(res)).into_response()
        }
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/settlement
/// #1334 - Get live reconciliation and finalized settlement record (if any).
pub async fn get_settlement(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_settlement::get_settlement_status(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// POST /api/splits/:id/settle
/// #1334 - Reconcile verified payments and finalize settlement if conditions are met.
pub async fn settle_split(
    State(state): State<SplitPaymentsState>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_settlement::settle_split_payment(&state.pool, split_id, auth.id).await {
        Ok(res) => {
            if res.finalized {
                if let Some(ref settlement) = res.settlement {
                    let dedupe_key = format!("split_settled:{}", settlement.id);
                    let _ = state
                        .hub
                        .publish(
                            &state.pool,
                            split_id,
                            "split_settled",
                            Some(auth.id),
                            None,
                            Some(&dedupe_key),
                            false,
                            json!({
                                "settlement_id": settlement.id,
                                "split_status": res.split_status,
                                "has_overpayments": res.reconciliation.has_overpayments,
                            }),
                        )
                        .await;
                }
            }
            (StatusCode::OK, Json(res)).into_response()
        }
        Err(e) => map_err(e),
    }
}

/// GET /api/splits/:id/settlement/events
/// #1334 - List recorded settlement events for a split payment.
pub async fn get_settlement_events(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_settlement::list_settlement_events(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

pub fn split_payment_routes(pool: PgPool) -> Router {
    let state = SplitPaymentsState::new(pool);
    let idempotency_pool = state.pool.clone();
    Router::new()
        // Static paths registered before /:id to avoid UUID parse collisions.
        .route("/search", get(search_splits))
        .route("/:id", get(get_split_details).patch(update_split_payment))
        .route("/:id/summary", get(get_split_summary))
        .route("/:id/participants", get(get_split_participants))
        .route("/:id/allocations", get(get_split_allocations))
        .route("/:id/payments", get(get_split_payments))
        .route("/:id/receipts", get(get_split_receipts))
        .route("/:id/pay", post(initiate_share_payment))
        .route(
            "/:id/installments/:installment_id/process",
            post(process_installment),
        )
        .route("/:id/cancel", post(cancel_split_payment))
        .route("/:id/settlement", get(get_settlement))
        .route("/:id/settle", post(settle_split))
        .route("/:id/settlement/events", get(get_settlement_events))
        .route("/:id/events", get(split_events::split_event_stream))
        .route("/:id/events/sync", get(split_events::sync_split_events))
        .layer(middleware::from_fn_with_state(
            idempotency_pool,
            crate::api::split_idempotency::split_idempotency,
        ))
        .with_state(state)
}
