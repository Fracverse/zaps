//! Notification engine for split payments (#1330).
//!
//! Delivers notifications for invitations, contributions, reminders,
//! cancellations, refunds, and completed settlements. Tracks read/unread
//! state. Prevents duplicates. Respects notification preferences.

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum NotificationError {
    SplitNotFound,
    NotAuthorized,
    InvalidKind(String),
    Db(sqlx::Error),
}

impl From<sqlx::Error> for NotificationError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, NotificationError>;

// ── Valid notification kinds ──────────────────────────────────────────────────

const VALID_KINDS: &[&str] = &[
    "invitation",
    "invitation_accepted",
    "contribution",
    "partial_payment",
    "reminder",
    "overdue",
    "cancellation",
    "refund",
    "settlement_complete",
    "split_updated",
    "split_cancelled",
];

// ── Models ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize, sqlx::FromRow)]
pub struct SplitNotification {
    pub id: Uuid,
    pub split_id: Uuid,
    pub user_id: Uuid,
    pub kind: String,
    pub message: String,
    pub read: bool,
    pub created_at: NaiveDateTime,
}

#[derive(Debug, Serialize)]
pub struct PaginatedNotifications {
    pub items: Vec<SplitNotification>,
    pub total: i64,
    pub unread_count: i64,
}

// ── Service ───────────────────────────────────────────────────────────────────

/// #1330 — Dispatch a notification to a specific user for a split event.
///
/// Prevents duplicates: same (split_id, user_id, kind) within a short window
/// (e.g. within the same minute) is skipped.
pub async fn send_notification(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
    kind: &str,
    message: &str,
) -> Result<SplitNotification> {
    if !VALID_KINDS.contains(&kind) {
        return Err(NotificationError::InvalidKind(format!(
            "unknown notification kind: {}",
            kind
        )));
    }

    // Duplicate prevention: skip if an identical notification was sent in the last 60s.
    let recent_duplicate: bool = sqlx::query_scalar!(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM split_payment_notifications
            WHERE split_id = $1
              AND user_id = $2
              AND kind = $3
              AND created_at > NOW() - INTERVAL '60 seconds'
        )
        "#,
        split_id,
        user_id,
        kind
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(false);

    if recent_duplicate {
        // Return the most recent matching notification.
        let existing = sqlx::query_as::<_, SplitNotification>(
            r#"
            SELECT id, split_id, user_id, kind, message, read, created_at
            FROM split_payment_notifications
            WHERE split_id = $1 AND user_id = $2 AND kind = $3
            ORDER BY created_at DESC LIMIT 1
            "#,
        )
        .bind(split_id)
        .bind(user_id)
        .bind(kind)
        .fetch_one(pool)
        .await?;
        return Ok(existing);
    }

    // Check notification preferences.
    let enabled: bool = sqlx::query_scalar!(
        r#"
        SELECT COALESCE(
            (SELECT enabled FROM split_notification_preferences
             WHERE split_id = $1 AND user_id = $2 AND kind = $3),
            true
        )
        "#,
        split_id,
        user_id,
        kind
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(true);

    if !enabled {
        // Return a placeholder (not persisted) when preferences suppress the notification.
        return Ok(SplitNotification {
            id: Uuid::nil(),
            split_id,
            user_id,
            kind: kind.to_string(),
            message: message.to_string(),
            read: false,
            created_at: chrono::Utc::now().naive_utc(),
        });
    }

    let notification = sqlx::query_as::<_, SplitNotification>(
        r#"
        INSERT INTO split_payment_notifications (split_id, user_id, kind, message)
        VALUES ($1, $2, $3, $4)
        RETURNING id, split_id, user_id, kind, message, read, created_at
        "#,
    )
    .bind(split_id)
    .bind(user_id)
    .bind(kind)
    .bind(message)
    .fetch_one(pool)
    .await?;

    Ok(notification)
}

/// #1330 — Broadcast a notification to all participants of a split.
pub async fn broadcast_to_participants(
    pool: &PgPool,
    split_id: Uuid,
    kind: &str,
    message: &str,
) -> Result<Vec<SplitNotification>> {
    if !VALID_KINDS.contains(&kind) {
        return Err(NotificationError::InvalidKind(format!(
            "unknown notification kind: {}",
            kind
        )));
    }

    let user_ids: Vec<Uuid> = sqlx::query_scalar!(
        "SELECT user_id FROM split_payment_shares WHERE split_id = $1",
        split_id
    )
    .fetch_all(pool)
    .await?;

    let mut notifications = Vec::new();
    for uid in user_ids {
        match send_notification(pool, split_id, uid, kind, message).await {
            Ok(n) => notifications.push(n),
            Err(e) => {
                tracing::error!(
                    split_id = %split_id,
                    user_id = %uid,
                    kind = kind,
                    error = ?e,
                    "failed to deliver split notification"
                );
            }
        }
    }
    Ok(notifications)
}

/// #1330 — List notifications for a user (paginated).
pub async fn list_notifications(
    pool: &PgPool,
    user_id: Uuid,
    split_id: Option<Uuid>,
    unread_only: bool,
    limit: i64,
    offset: i64,
) -> Result<PaginatedNotifications> {
    let items = sqlx::query_as::<_, SplitNotification>(
        r#"
        SELECT id, split_id, user_id, kind, message, read, created_at
        FROM split_payment_notifications
        WHERE user_id = $1
          AND ($2::uuid IS NULL OR split_id = $2)
          AND (NOT $3 OR read = false)
        ORDER BY created_at DESC
        LIMIT $4 OFFSET $5
        "#,
    )
    .bind(user_id)
    .bind(split_id)
    .bind(unread_only)
    .bind(limit)
    .bind(offset)
    .fetch_all(pool)
    .await?;

    let total: i64 = sqlx::query_scalar!(
        r#"
        SELECT COUNT(*) FROM split_payment_notifications
        WHERE user_id = $1
          AND ($2::uuid IS NULL OR split_id = $2)
          AND (NOT $3 OR read = false)
        "#,
        user_id,
        split_id,
        unread_only
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(0);

    let unread_count: i64 = sqlx::query_scalar!(
        "SELECT COUNT(*) FROM split_payment_notifications WHERE user_id = $1 AND read = false",
        user_id
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(0);

    Ok(PaginatedNotifications {
        items,
        total,
        unread_count,
    })
}

/// #1330 — Mark a notification as read.
pub async fn mark_read(pool: &PgPool, notification_id: Uuid, actor_id: Uuid) -> Result<()> {
    let affected = sqlx::query!(
        "UPDATE split_payment_notifications SET read = true WHERE id = $1 AND user_id = $2",
        notification_id,
        actor_id
    )
    .execute(pool)
    .await?
    .rows_affected();

    if affected == 0 {
        return Err(NotificationError::NotAuthorized);
    }
    Ok(())
}

/// #1330 — Mark all notifications as read for a user (optionally scoped to a split).
pub async fn mark_all_read(
    pool: &PgPool,
    actor_id: Uuid,
    split_id: Option<Uuid>,
) -> Result<u64> {
    let affected = sqlx::query!(
        r#"
        UPDATE split_payment_notifications
        SET read = true
        WHERE user_id = $1
          AND ($2::uuid IS NULL OR split_id = $2)
          AND read = false
        "#,
        actor_id,
        split_id
    )
    .execute(pool)
    .await?
    .rows_affected();

    Ok(affected)
}
