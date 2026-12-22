use axum::{
    extract::{Path, State},
    http::StatusCode,
    middleware,
    response::{IntoResponse, Response},
    routing::{get, post},
    Extension, Json, Router,
};
use serde::Serialize;
use sqlx::PgPool;
use uuid::Uuid;

use crate::api::auth_middleware::AuthenticatedUser;
use crate::services::split_stellar::{
    self, StellarTxError, SubmitStellarTxRequest,
};
use crate::services::split_verification::{
    self, OnChainData, VerificationError,
};
use crate::services::split_aggregation::{self, AggregationError};
use crate::services::split_receipts::{self, ReceiptError};

#[derive(Serialize)]
struct ErrorBody {
    error: String,
}

fn err(code: StatusCode, msg: impl Into<String>) -> Response {
    (code, Json(ErrorBody { error: msg.into() })).into_response()
}

fn map_stellar_err(e: StellarTxError) -> Response {
    match e {
        StellarTxError::SplitNotFound | StellarTxError::ShareNotFound => {
            err(StatusCode::NOT_FOUND, "not_found")
        }
        StellarTxError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        StellarTxError::InvalidParams(msg) => err(StatusCode::BAD_REQUEST, msg),
        StellarTxError::DuplicateHash => err(StatusCode::CONFLICT, "duplicate_tx_hash"),
        StellarTxError::SubmissionFailed(msg) => {
            err(StatusCode::BAD_GATEWAY, format!("submission_failed: {}", msg))
        }
        StellarTxError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

fn map_verification_err(e: VerificationError) -> Response {
    match e {
        VerificationError::TxNotFound => err(StatusCode::NOT_FOUND, "tx_not_found"),
        VerificationError::AlreadyVerified => err(StatusCode::CONFLICT, "already_verified"),
        VerificationError::SplitNotFound | VerificationError::ShareNotFound => {
            err(StatusCode::NOT_FOUND, "not_found")
        }
        VerificationError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        VerificationError::DiscrepancyDetected(msg) => {
            err(StatusCode::UNPROCESSABLE_ENTITY, format!("discrepancy: {}", msg))
        }
        VerificationError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

fn map_agg_err(e: AggregationError) -> Response {
    match e {
        AggregationError::SplitNotFound => err(StatusCode::NOT_FOUND, "split_not_found"),
        AggregationError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        AggregationError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

fn map_receipt_err(e: ReceiptError) -> Response {
    match e {
        ReceiptError::SplitNotFound | ReceiptError::ReceiptNotFound => {
            err(StatusCode::NOT_FOUND, "not_found")
        }
        ReceiptError::NotAuthorized => err(StatusCode::FORBIDDEN, "not_authorized"),
        ReceiptError::Db(_) => err(StatusCode::INTERNAL_SERVER_ERROR, "internal_error"),
    }
}

/// POST /api/splits/:id/shares/:share_id/stellar-tx
/// #1325 — Submit a signed Stellar transaction for a split contribution.
pub async fn submit_stellar_tx(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path((split_id, share_id)): Path<(Uuid, Uuid)>,
    Json(req): Json<SubmitStellarTxRequest>,
) -> Response {
    let network = std::env::var("STELLAR_NETWORK").unwrap_or_else(|_| "testnet".to_string());
    match split_stellar::submit_stellar_tx(&pool, split_id, share_id, auth.id, req, &network).await
    {
        Ok(res) => (StatusCode::CREATED, Json(res)).into_response(),
        Err(e) => map_stellar_err(e),
    }
}

/// GET /api/splits/:id/stellar-tx/:tx_hash
/// #1325 — Get Stellar transaction status.
pub async fn get_stellar_tx_status(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path((split_id, tx_hash)): Path<(Uuid, String)>,
) -> Response {
    match split_stellar::get_stellar_tx_status(&pool, split_id, &tx_hash, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_stellar_err(e),
    }
}

/// POST /api/splits/:id/stellar-tx/:tx_hash/verify
/// #1326 — Verify an on-chain Stellar transaction.
pub async fn verify_stellar_tx(
    State(pool): State<PgPool>,
    Extension(_auth): Extension<AuthenticatedUser>,
    Path((split_id, tx_hash)): Path<(Uuid, String)>,
    Json(on_chain): Json<OnChainData>,
) -> Response {
    match split_verification::verify_stellar_tx(&pool, split_id, &tx_hash, on_chain).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_verification_err(e),
    }
}

/// GET /api/splits/:id/verifications
/// #1326 — List verification records for a split.
pub async fn list_verifications(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_verification::list_verification_records(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_verification_err(e),
    }
}

/// GET /api/splits/:id/financials
/// #1327 — Get financial aggregation for a split.
pub async fn get_financials(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_aggregation::aggregate_split_financials(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_agg_err(e),
    }
}

/// POST /api/splits/:id/receipt
/// #1333 — Generate a receipt for a split.
pub async fn generate_receipt(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path(split_id): Path<Uuid>,
) -> Response {
    match split_receipts::generate_receipt(&pool, split_id, auth.id).await {
        Ok(res) => (StatusCode::CREATED, Json(res)).into_response(),
        Err(e) => map_receipt_err(e),
    }
}

/// GET /api/splits/:id/receipts/:receipt_id
/// #1333 — Retrieve a generated receipt.
pub async fn get_receipt(
    State(pool): State<PgPool>,
    Extension(auth): Extension<AuthenticatedUser>,
    Path((split_id, receipt_id)): Path<(Uuid, Uuid)>,
) -> Response {
    let _ = split_id; // split_id already embedded in the receipt record
    match split_receipts::get_receipt(&pool, receipt_id, auth.id).await {
        Ok(res) => (StatusCode::OK, Json(res)).into_response(),
        Err(e) => map_receipt_err(e),
    }
}

pub fn split_stellar_routes(pool: PgPool) -> Router {
    Router::new()
        .route(
            "/:id/shares/:share_id/stellar-tx",
            post(submit_stellar_tx),
        )
        .route("/:id/stellar-tx/:tx_hash", get(get_stellar_tx_status))
        .route(
            "/:id/stellar-tx/:tx_hash/verify",
            post(verify_stellar_tx),
        )
        .route("/:id/verifications", get(list_verifications))
        .route("/:id/financials", get(get_financials))
        .route("/:id/receipt", post(generate_receipt))
        .route("/:id/receipts/:receipt_id", get(get_receipt))
        .layer(middleware::from_fn_with_state(
            pool.clone(),
            crate::api::split_idempotency::split_idempotency,
        ))
        .with_state(pool)
}
