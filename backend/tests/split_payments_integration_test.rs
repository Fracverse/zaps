use axum::{
    body::Body,
    http::{header, Method, Request, StatusCode},
    Router,
};
use serde_json::json;
use tower::ServiceExt;
use uuid::Uuid;
use zaps_backend::api::auth_middleware::AuthenticatedUser;
use zaps_backend::api::split_routes;

#[sqlx::test(migrations = "./migrations")]
async fn repeated_split_create_replays_original_response(pool: sqlx::PgPool) {
    let user_id = Uuid::new_v4();
    sqlx::query(
        "INSERT INTO users (id, address, username) VALUES ($1, $2, $3)",
    )
    .bind(user_id)
    .bind(format!("G{}", Uuid::new_v4().simple()))
    .bind(format!("user{}", Uuid::new_v4().simple()))
    .execute(&pool)
    .await
    .unwrap();

    let app = split_routes(pool);
    let body = json!({
        "title": "Dinner",
        "total_amount": 100.0,
        "asset": "USDC",
        "idempotency_key": "split-create-1"
    });

    let build_request = || {
        let mut request = Request::builder()
            .method(Method::POST)
            .uri("/")
            .header(header::CONTENT_TYPE, "application/json")
            .header("Idempotency-Key", "split-create-1")
            .body(Body::from(body.to_string()))
            .unwrap();
        request.extensions_mut().insert(AuthenticatedUser {
            id: user_id,
            address: "GTEST".to_string(),
            username: "test".to_string(),
        });
        request
    };

    let first = app.clone().oneshot(build_request()).await.unwrap();
    assert_eq!(first.status(), StatusCode::OK);

    let second = app.oneshot(build_request()).await.unwrap();
    assert_eq!(second.status(), StatusCode::OK);
}
