use axum::{
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{patch, post},
    Extension, Json, Router,
};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::api::auth_middleware::AuthenticatedUser;
use crate::services::split_payments::{
    self, CancelSplitPaymentRequest, InitiateSharePaymentRequest, ProcessInstallmentRequest,
    SplitPaymentError, UpdateSplitPaymentRequest,
};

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

/// POST /api/splits/:id/pay
/// #1323 - Initiate an individual participant's contribution toward a split payment.
pub async fn initiate_share_payment(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(req): Json<InitiateSharePaymentRequest>,
) -> Response {
    match split_payments::initiate_share_payment(&pool, split_id, auth.id, req).await {
        Ok(res) => (StatusCode::CREATED, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// POST /api/splits/:id/installments/:installment_id/process
/// #1324 - Confirm or fail a pending installment (partial payment processing).
pub async fn process_installment(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path((split_id, installment_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<ProcessInstallmentRequest>,
) -> Response {
    match split_payments::process_installment(&pool, split_id, installment_id, auth.id, req).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// PATCH /api/splits/:id
/// #1321 - Edit/modify an eligible split payment.
pub async fn update_split_payment(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(req): Json<UpdateSplitPaymentRequest>,
) -> Response {
    match split_payments::update_split_payment(&pool, split_id, auth.id, req).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

/// POST /api/splits/:id/cancel
/// #1322 - Cancel a split payment.
pub async fn cancel_split_payment(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
    Json(req): Json<CancelSplitPaymentRequest>,
) -> Response {
    match split_payments::cancel_split_payment(&pool, split_id, auth.id, req).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_err(e),
    }
}

pub fn split_payment_routes(pool: PgPool) -> Router {
    Router::new()
        .route("/:id/pay", post(initiate_share_payment))
        .route(
            "/:id/installments/:installment_id/process",
            post(process_installment),
        )
        .route("/:id", patch(update_split_payment))
        .route("/:id/cancel", post(cancel_split_payment))
        .with_state(pool)
}
