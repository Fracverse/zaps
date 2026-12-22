use chrono::{Duration, Utc};
use sqlx::{PgPool, Row};
use uuid::Uuid;

pub async fn reconcile_once(pool: &PgPool) -> Result<u64, sqlx::Error> {
    let rows = sqlx::query(
        r#"SELECT id, split_id, tx_hash, status, created_at
           FROM split_stellar_txs
           WHERE status IN ('submitted', 'confirmed', 'failed')"#
    )
    .fetch_all(pool)
    .await?;

    let mut checked = 0u64;
    for row in rows {
        let id: Uuid = row.get("id");
        let split_id: Uuid = row.get("split_id");
        let tx_hash: Option<String> = row.get("tx_hash");
        let local_state: String = row.get("status");
        let created_at: chrono::DateTime<Utc> = row.get("created_at");

        let duplicate_count: i64 = match tx_hash.as_deref() {
            Some(hash) if !hash.is_empty() => sqlx::query_scalar(
                "SELECT COUNT(*) FROM split_stellar_txs WHERE tx_hash = $1",
            )
            .bind(hash)
            .fetch_one(pool)
            .await?,
            _ => 0,
        };

        let discrepancy = if duplicate_count > 1 {
            "duplicate"
        } else if local_state == "failed" {
            "failed"
        } else if tx_hash.is_none() && Utc::now().signed_duration_since(created_at) > Duration::minutes(30) {
            "missing"
        } else if local_state == "submitted"
            && Utc::now().signed_duration_since(created_at) > Duration::minutes(30)
        {
            "delayed"
        } else {
            "none"
        };

        let on_chain_state = if local_state == "confirmed" {
            "confirmed"
        } else if local_state == "failed" {
            "failed"
        } else {
            "pending"
        };
        let details = format!(
            "local_state={local_state}; duplicate_count={duplicate_count}; age_minutes={}",
            Utc::now().signed_duration_since(created_at).num_minutes()
        );

        sqlx::query(
            r#"INSERT INTO split_reconciliation_records
                (split_id, record_type, local_record_id, tx_hash, local_state,
                 on_chain_state, discrepancy, details)
               VALUES ($1, 'stellar_transaction', $2, $3, $4, $5, $6, $7)
               ON CONFLICT (record_type, local_record_id) DO UPDATE SET
                tx_hash = EXCLUDED.tx_hash,
                local_state = EXCLUDED.local_state,
                on_chain_state = EXCLUDED.on_chain_state,
                discrepancy = EXCLUDED.discrepancy,
                details = EXCLUDED.details,
                checked_at = NOW()"#,
        )
        .bind(split_id)
        .bind(id)
        .bind(tx_hash)
        .bind(local_state)
        .bind(on_chain_state)
        .bind(discrepancy)
        .bind(details)
        .execute(pool)
        .await?;
        checked += 1;
    }

    Ok(checked)
}

pub fn spawn(pool: PgPool) {
    tokio::spawn(async move {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(300));
        loop {
            interval.tick().await;
            if let Err(error) = reconcile_once(&pool).await {
                tracing::warn!(
                    event = "split_reconciliation_failed",
                    error = %error,
                    "split reconciliation pass failed"
                );
            }
        }
    });
}
