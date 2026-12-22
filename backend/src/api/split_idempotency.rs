//! Idempotency middleware for split payment write operations.

use axum::{
    body::{to_bytes, Body},
    extract::Request,
    http::{header::CONTENT_TYPE, HeaderMap, Method, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    extract::State,
    Json,
};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row};
use std::{env, time::Duration};
use uuid::Uuid;

use super::auth_middleware::AuthenticatedUser;

const MAX_BODY: usize = 2 * 1024 * 1024;

pub fn spawn_cleanup(pool: PgPool) {
    let hours: i64 = env::var("SPLIT_IDEMPOTENCY_RETENTION_HOURS")
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(24 * 7)
        .max(1);
    tokio::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(3600));
        loop {
            ticker.tick().await;
            let _ = sqlx::query(
                "DELETE FROM split_idempotency_records
                 WHERE created_at < NOW() - ($1 * INTERVAL '1 hour')",
            )
            .bind(hours)
            .execute(&pool)
            .await;
        }
    });
}

fn key_from_headers(headers: &HeaderMap) -> Option<String> {
    for name in ["idempotency-key", "x-idempotency-key"] {
        if let Some(value) = headers.get(name).and_then(|v| v.to_str().ok()) {
            let value = value.trim();
            if !value.is_empty() && value.len() <= 255 {
                return Some(value.to_string());
            }
        }
    }
    None
}

fn key_from_body(bytes: &[u8]) -> Option<String> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    value
        .get("idempotency_key")
        .and_then(|value| value.as_str())
        .map(str::trim)
        .filter(|value| !value.is_empty() && value.len() <= 255)
        .map(str::to_string)
}

fn operation_for(method: &Method, path: &str) -> Option<&'static str> {
    if method != Method::POST {
        return None;
    }
    if path.ends_with("/accept") || path.ends_with("/redeem") {
        Some("split_invitation_accept")
    } else if path.ends_with("/verify") {
        Some("split_transaction_verify")
    } else if path.contains("/refund") {
        Some("split_refund")
    } else if path.ends_with("/pay")
        || path.ends_with("/stellar-tx")
        || path.contains("/installments/")
    {
        Some("split_payment_initiate")
    } else if path == "/api/splits" || path == "/api/splits/" || path == "/" {
        Some("split_create")
    } else {
        None
    }
}

fn error(status: StatusCode, code: &'static str, message: &'static str) -> Response {
    (
        status,
        Json(serde_json::json!({ "error": code, "message": message })),
    )
        .into_response()
}

pub async fn split_idempotency(
    State(pool): State<PgPool>,
    req: Request,
    next: Next,
) -> Response {
    let path = req.uri().path().to_string();
    let operation = match operation_for(req.method(), &path) {
        Some(operation) => operation,
        None => return next.run(req).await,
    };
    let headers = req.headers().clone();
    let key_hint = key_from_headers(&headers);
    let scope = req
        .extensions()
        .get::<AuthenticatedUser>()
        .map(|u| format!("user:{}", u.id))
        .unwrap_or_else(|| {
            format!(
                "ip:{}",
                req.headers()
                    .get("x-forwarded-for")
                    .and_then(|v| v.to_str().ok())
                    .unwrap_or("unknown")
            )
        });

    let (parts, body) = req.into_parts();
    let bytes = match to_bytes(body, MAX_BODY).await {
        Ok(bytes) => bytes,
        Err(_) => {
            return error(
                StatusCode::PAYLOAD_TOO_LARGE,
                "payload_too_large",
                "Request body is too large",
            )
        }
    };
    let key = match key_hint.or_else(|| key_from_body(&bytes)) {
        Some(key) => key,
        None => return next.run(Request::from_parts(parts, Body::from(bytes))).await,
    };
    let request_hash = hex::encode(Sha256::digest(&bytes));
    let req = Request::from_parts(parts, Body::from(bytes.clone()));

    match sqlx::query(
        r#"SELECT status, request_hash, response_status, response_body
             FROM split_idempotency_records
            WHERE scope = $1 AND operation = $2 AND idempotency_key = $3"#,
    )
    .bind(&scope)
    .bind(operation)
    .bind(&key)
    .fetch_optional(&pool)
    .await
    {
        Ok(Some(record)) => {
            let stored_hash: String = record.get("request_hash");
            let stored_status: String = record.get("status");
            if stored_hash != request_hash {
                return error(
                    StatusCode::UNPROCESSABLE_ENTITY,
                    "idempotency_key_reused",
                    "Idempotency key was already used with a different payload",
                );
            }
            if stored_status == "completed" {
                let response_status: Option<i32> = record.get("response_status");
                let status = StatusCode::from_u16(response_status.unwrap_or(200) as u16)
                    .unwrap_or(StatusCode::OK);
                let body: Option<String> = record.get("response_body");
                return Response::builder()
                    .status(status)
                    .header(CONTENT_TYPE, "application/json")
                    .body(Body::from(body.unwrap_or_default()))
                    .unwrap_or_else(|_| {
                        error(
                            StatusCode::INTERNAL_SERVER_ERROR,
                            "internal_error",
                            "Internal server error",
                        )
                    });
            }
            return error(
                StatusCode::CONFLICT,
                "idempotency_in_progress",
                "A duplicate request is already being processed; retry shortly",
            );
        }
        Ok(None) => {}
        Err(_) => {
            return error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                "Internal server error",
            );
        }
    }

    let claimed = sqlx::query(
        r#"INSERT INTO split_idempotency_records
               (id, scope, operation, idempotency_key, request_hash, status)
           VALUES ($1, $2, $3, $4, $5, 'in_progress')
           ON CONFLICT DO NOTHING"#,
    )
    .bind(Uuid::new_v4())
    .bind(&scope)
    .bind(operation)
    .bind(&key)
    .bind(&request_hash)
    .execute(&pool)
    .await;

    match claimed {
        Ok(result) if result.rows_affected() == 1 => {}
        Ok(_) => {
            return error(
                StatusCode::CONFLICT,
                "idempotency_in_progress",
                "A duplicate request is already being processed; retry shortly",
            )
        }
        Err(_) => {
            return error(
                StatusCode::INTERNAL_SERVER_ERROR,
                "internal_error",
                "Internal server error",
            );
        }
    }

    let response = next.run(req).await;
    let status = response.status();
    let (parts, body) = response.into_parts();
    let body_bytes = to_bytes(body, MAX_BODY).await.unwrap_or_default();
    let response = Response::from_parts(parts, Body::from(body_bytes.clone()));

    if status.is_success() {
        let _ = sqlx::query(
            r#"UPDATE split_idempotency_records
                  SET status = 'completed', response_status = $1,
                      response_body = $2, completed_at = NOW()
                WHERE scope = $3 AND operation = $4 AND idempotency_key = $5"#,
        )
        .bind(status.as_u16() as i32)
        .bind(String::from_utf8_lossy(&body_bytes).as_ref())
        .bind(&scope)
        .bind(operation)
        .bind(&key)
        .execute(&pool)
        .await;
    } else {
        let _ = sqlx::query(
            "DELETE FROM split_idempotency_records
              WHERE scope = $1 AND operation = $2 AND idempotency_key = $3",
        )
        .bind(&scope)
        .bind(operation)
        .bind(&key)
        .execute(&pool)
        .await;
    }
    response
}
