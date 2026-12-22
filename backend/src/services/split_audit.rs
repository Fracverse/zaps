use chrono::{DateTime, Utc};
use serde_json::Value;
use sha2::{Digest, Sha256};
use sqlx::PgPool;
use uuid::Uuid;

const GENESIS_HASH: &str = "0000000000000000000000000000000000000000000000000000000000000000";

pub struct SplitAuditEvent {
    pub split_id: Uuid,
    pub actor_id: Option<Uuid>,
    pub actor_address: String,
    pub action: String,
    pub entity_type: String,
    pub entity_id: Option<Uuid>,
    pub before_state: Option<Value>,
    pub after_state: Option<Value>,
    pub details: Value,
}

fn sanitize(mut value: Value) -> Value {
    if let Some(map) = value.as_object_mut() {
        map.retain(|key, _| {
            let lower = key.to_lowercase();
            !["private_key", "secret", "password", "authorization", "access_token", "api_key"]
                .iter()
                .any(|needle| lower.contains(needle))
        });
    }
    value
}

pub async fn append(pool: &PgPool, event: SplitAuditEvent) -> Result<String, sqlx::Error> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(hashtext($1))")
        .bind(event.split_id.to_string())
        .execute(&mut *tx)
        .await?;

    let previous_hash: String = sqlx::query_scalar(
        "SELECT COALESCE(
            (SELECT entry_hash FROM split_payment_audit_logs
             WHERE split_payment_id = $1 ORDER BY seq DESC LIMIT 1),
            $2
        )",
    )
    .bind(event.split_id)
    .bind(GENESIS_HASH)
    .fetch_one(&mut *tx)
    .await?;

    let id = Uuid::new_v4();
    let occurred_at: DateTime<Utc> = Utc::now();
    let details = sanitize(event.details);
    let mut hasher = Sha256::new();
    hasher.update(format!(
        "{}|{}|{}|{}|{}|{}|{}|{}|{}|{}",
        id,
        event.split_id,
        event.actor_address,
        event.action,
        event.entity_type,
        event.before_state.as_ref().unwrap_or(&Value::Null).to_string(),
        event.after_state.as_ref().unwrap_or(&Value::Null).to_string(),
        details.to_string(),
        occurred_at.to_rfc3339(),
        previous_hash
    ));
    let entry_hash = hex::encode(hasher.finalize());

    sqlx::query(
        r#"INSERT INTO split_payment_audit_logs
            (id, split_payment_id, actor_user_id, actor_address, action,
             entity_type, entity_id, before_state, after_state, details,
             occurred_at, previous_hash, entry_hash)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)"#,
    )
    .bind(id)
    .bind(event.split_id)
    .bind(event.actor_id)
    .bind(&event.actor_address)
    .bind(&event.action)
    .bind(&event.entity_type)
    .bind(event.entity_id)
    .bind(event.before_state)
    .bind(event.after_state)
    .bind(details)
    .bind(occurred_at)
    .bind(&previous_hash)
    .bind(&entry_hash)
    .execute(&mut *tx)
    .await?;

    tx.commit().await?;
    Ok(entry_hash)
}
