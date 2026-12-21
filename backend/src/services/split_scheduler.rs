//! Deadline and reminder scheduler for split payments (#1329).
//!
//! Monitors payment deadlines, generates reminders at configurable intervals,
//! prevents duplicates, excludes fully-paid participants, and records reminder events.

use chrono::{Duration, NaiveDateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::PgPool;
use uuid::Uuid;

// ── Constants ─────────────────────────────────────────────────────────────────

/// Default reminder intervals in hours before the deadline.
const DEFAULT_REMINDER_INTERVALS_HOURS: &[i64] = &[72, 24, 2];

/// How long after a deadline a split is considered overdue.
const OVERDUE_GRACE_HOURS: i64 = 1;

// ── Errors ────────────────────────────────────────────────────────────────────

#[derive(Debug)]
pub enum SchedulerError {
    Db(sqlx::Error),
}

impl From<sqlx::Error> for SchedulerError {
    fn from(e: sqlx::Error) -> Self {
        Self::Db(e)
    }
}

pub type Result<T> = std::result::Result<T, SchedulerError>;

// ── Models ────────────────────────────────────────────────────────────────────

#[derive(Debug, Serialize)]
pub struct ReminderEvent {
    pub id: Uuid,
    pub split_id: Uuid,
    pub user_id: Uuid,
    pub kind: String,
    pub hours_before_deadline: Option<i64>,
    pub sent_at: NaiveDateTime,
}

#[derive(Debug, Serialize)]
pub struct SchedulerRun {
    pub splits_scanned: i64,
    pub reminders_sent: i64,
    pub duplicates_skipped: i64,
    pub overdue_notified: i64,
}

/// Per-user reminder preferences for a split.
#[derive(Debug, Deserialize, Serialize)]
pub struct SplitReminderPreferences {
    pub split_id: Uuid,
    pub user_id: Uuid,
    /// Whether reminders are enabled for this user on this split.
    pub enabled: bool,
    /// Hours before deadline at which to send reminders.
    pub reminder_intervals_hours: Vec<i64>,
}

// ── Preferences ───────────────────────────────────────────────────────────────

/// Get reminder preferences for a participant (defaults if not set).
pub async fn get_reminder_preferences(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
) -> Result<SplitReminderPreferences> {
    let row = sqlx::query!(
        r#"
        SELECT enabled, reminder_intervals_hours
        FROM split_reminder_preferences
        WHERE split_id = $1 AND user_id = $2
        "#,
        split_id,
        user_id
    )
    .fetch_optional(pool)
    .await?;

    match row {
        Some(r) => Ok(SplitReminderPreferences {
            split_id,
            user_id,
            enabled: r.enabled,
            reminder_intervals_hours: r.reminder_intervals_hours,
        }),
        None => Ok(SplitReminderPreferences {
            split_id,
            user_id,
            enabled: true,
            reminder_intervals_hours: DEFAULT_REMINDER_INTERVALS_HOURS.to_vec(),
        }),
    }
}

/// Update reminder preferences for a participant.
pub async fn update_reminder_preferences(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
    enabled: bool,
    intervals: Option<Vec<i64>>,
) -> Result<SplitReminderPreferences> {
    let intervals = intervals.unwrap_or_else(|| DEFAULT_REMINDER_INTERVALS_HOURS.to_vec());

    sqlx::query!(
        r#"
        INSERT INTO split_reminder_preferences (split_id, user_id, enabled, reminder_intervals_hours)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (split_id, user_id)
        DO UPDATE SET enabled = $3, reminder_intervals_hours = $4, updated_at = NOW()
        "#,
        split_id,
        user_id,
        enabled,
        &intervals
    )
    .execute(pool)
    .await?;

    Ok(SplitReminderPreferences {
        split_id,
        user_id,
        enabled,
        reminder_intervals_hours: intervals,
    })
}

// ── Scheduler ─────────────────────────────────────────────────────────────────

/// #1329 — Scan all active splits with deadlines and dispatch reminders.
///
/// For each split:
/// - Skips participants who are fully paid.
/// - Sends reminder at each configured interval if not already sent.
/// - Marks overdue splits and notifies participants if the deadline has passed.
/// - Prevents duplicate reminders via the split_reminder_events table.
pub async fn run_reminder_pass(pool: &PgPool) -> Result<SchedulerRun> {
    let now = Utc::now().naive_utc();

    // Fetch all active splits with a non-null deadline that haven't completed.
    let splits = sqlx::query!(
        r#"
        SELECT id, deadline, title
        FROM split_payments
        WHERE status IN ('active', 'pending')
          AND deadline IS NOT NULL
        "#
    )
    .fetch_all(pool)
    .await?;

    let mut reminders_sent: i64 = 0;
    let mut duplicates_skipped: i64 = 0;
    let mut overdue_notified: i64 = 0;

    for split in &splits {
        let deadline = match split.deadline {
            Some(d) => d,
            None => continue,
        };

        // Fetch outstanding participants (not fully paid).
        let participants = sqlx::query!(
            r#"
            SELECT user_id
            FROM split_payment_shares
            WHERE split_id = $1 AND status <> 'paid'
            "#,
            split.id
        )
        .fetch_all(pool)
        .await?;

        let hours_until = (deadline - now).num_hours();

        for participant in &participants {
            let prefs = get_reminder_preferences(pool, split.id, participant.user_id).await?;
            if !prefs.enabled {
                continue;
            }

            if hours_until < -OVERDUE_GRACE_HOURS {
                // Overdue reminder.
                let sent = send_if_not_duplicate(
                    pool,
                    split.id,
                    participant.user_id,
                    "overdue",
                    None,
                )
                .await?;
                if sent {
                    overdue_notified += 1;
                } else {
                    duplicates_skipped += 1;
                }
            } else {
                // Check each configured interval.
                for &interval_hours in &prefs.reminder_intervals_hours {
                    if hours_until <= interval_hours {
                        let sent = send_if_not_duplicate(
                            pool,
                            split.id,
                            participant.user_id,
                            "reminder",
                            Some(interval_hours),
                        )
                        .await?;
                        if sent {
                            reminders_sent += 1;
                        } else {
                            duplicates_skipped += 1;
                        }
                        // Only the soonest applicable interval fires per run.
                        break;
                    }
                }
            }
        }
    }

    Ok(SchedulerRun {
        splits_scanned: splits.len() as i64,
        reminders_sent,
        duplicates_skipped,
        overdue_notified,
    })
}

/// Inserts a reminder event only if one hasn't already been recorded for this
/// (split, user, kind, interval). Returns true if a new record was inserted.
async fn send_if_not_duplicate(
    pool: &PgPool,
    split_id: Uuid,
    user_id: Uuid,
    kind: &str,
    hours_before: Option<i64>,
) -> Result<bool> {
    let existing: bool = sqlx::query_scalar!(
        r#"
        SELECT EXISTS(
            SELECT 1 FROM split_reminder_events
            WHERE split_id = $1
              AND user_id = $2
              AND kind = $3
              AND ($4::bigint IS NULL OR hours_before_deadline = $4)
        )
        "#,
        split_id,
        user_id,
        kind,
        hours_before
    )
    .fetch_one(pool)
    .await?
    .unwrap_or(false);

    if existing {
        return Ok(false);
    }

    sqlx::query!(
        r#"
        INSERT INTO split_reminder_events (split_id, user_id, kind, hours_before_deadline)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING
        "#,
        split_id,
        user_id,
        kind,
        hours_before
    )
    .execute(pool)
    .await?;

    // Insert a notification into split_payment_notifications for delivery.
    let message = match hours_before {
        Some(h) => format!(
            "Reminder: your split payment contribution is due in {} hour(s).",
            h
        ),
        None => "Your split payment deadline has passed. Please contribute as soon as possible.".to_string(),
    };

    sqlx::query!(
        r#"
        INSERT INTO split_payment_notifications (split_id, user_id, kind, message)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT DO NOTHING
        "#,
        split_id,
        user_id,
        kind,
        message
    )
    .execute(pool)
    .await?;

    Ok(true)
}
