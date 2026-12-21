//! Participant management for split payments.
//! Every change locks the split row, so limits and status hold under concurrency.
use sqlx::{PgPool, Postgres, Transaction};

/// Statuses in which membership may change. Match your status values.
const EDITABLE: &[&str] = &["draft", "pending"];

#[derive(Debug)]
pub enum ParticipantError {
    SplitNotFound,
    UserNotFound,
    NotCreator,
    NotEditable,
    Duplicate,
    NotParticipant,
    CannotRemoveCreator,
    LimitReached(i64),
    Database(sqlx::Error),
}

impl From<sqlx::Error> for ParticipantError {
    fn from(e: sqlx::Error) -> Self {
        Self::Database(e)
    }
}

type Result<T> = std::result::Result<T, ParticipantError>;

struct Split {
    creator_id: String,
    status: String,
    limit: Option<i64>,
}

fn check_editor(actor: &str, creator: &str, status: &str) -> Result<()> {
    if actor != creator {
        return Err(ParticipantError::NotCreator);
    }
    if !EDITABLE.contains(&status) {
        return Err(ParticipantError::NotEditable);
    }
    Ok(())
}

/// The creator counts toward the limit.
fn check_add(exists: bool, count: i64, limit: Option<i64>) -> Result<()> {
    if exists {
        return Err(ParticipantError::Duplicate);
    }
    match limit {
        Some(max) if count >= max => Err(ParticipantError::LimitReached(max)),
        _ => Ok(()),
    }
}

/// Accepts a user id, a username, or @username.
async fn resolve_user(tx: &mut Transaction<'_, Postgres>, identifier: &str) -> Result<String> {
    let identifier = identifier.trim();
    let sql = match identifier.strip_prefix('@') {
        Some(_) => "SELECT id::text FROM users WHERE lower(username) = lower($1)",
        None => {
            "SELECT id::text FROM users WHERE id::text = $1 OR lower(username) = lower($1) \
             ORDER BY (id::text = $1) DESC LIMIT 1"
        }
    };
    sqlx::query_scalar::<_, String>(sql)
        .bind(identifier.strip_prefix('@').unwrap_or(identifier))
        .fetch_optional(&mut **tx)
        .await?
        .ok_or(ParticipantError::UserNotFound)
}

async fn lock_split(
    tx: &mut Transaction<'_, Postgres>,
    split_id: &str,
    default_limit: Option<i64>,
) -> Result<Split> {
    let (creator_id, status, limit) = sqlx::query_as::<_, (String, String, Option<i64>)>(
        "SELECT creator_id::text, status::text, max_participants::bigint \
         FROM split_payments WHERE id::text = $1 FOR UPDATE",
    )
    .bind(split_id)
    .fetch_optional(&mut **tx)
    .await?
    .ok_or(ParticipantError::SplitNotFound)?;
    Ok(Split { creator_id, status, limit: limit.or(default_limit) })
}

async fn record(
    tx: &mut Transaction<'_, Postgres>,
    split_id: &str,
    user_id: &str,
    actor_id: &str,
    action: &str,
) -> Result<()> {
    sqlx::query(
        "INSERT INTO split_participant_events (split_id, user_id, actor_id, action) \
         VALUES ($1, $2, $3, $4)",
    )
    .bind(split_id)
    .bind(user_id)
    .bind(actor_id)
    .bind(action)
    .execute(&mut **tx)
    .await?;
    Ok(())
}

async fn is_member(
    tx: &mut Transaction<'_, Postgres>,
    split_id: &str,
    user_id: &str,
) -> Result<bool> {
    Ok(sqlx::query_scalar(
        "SELECT EXISTS(SELECT 1 FROM split_participants WHERE split_id = $1 AND user_id = $2)",
    )
    .bind(split_id)
    .bind(user_id)
    .fetch_one(&mut **tx)
    .await?)
}

async fn insert(
    tx: &mut Transaction<'_, Postgres>,
    split_id: &str,
    user_id: &str,
    actor_id: &str,
) -> Result<()> {
    sqlx::query("INSERT INTO split_participants (split_id, user_id) VALUES ($1, $2)")
        .bind(split_id)
        .bind(user_id)
        .execute(&mut **tx)
        .await?;
    record(tx, split_id, user_id, actor_id, "added").await
}

/// Call inside the transaction that creates the split.
pub async fn add_creator(
    tx: &mut Transaction<'_, Postgres>,
    split_id: &str,
    creator_id: &str,
) -> Result<()> {
    insert(tx, split_id, creator_id, creator_id).await
}

/// `actor_id` must come from the authenticated session.
pub async fn add_participant(
    pool: &PgPool,
    split_id: &str,
    actor_id: &str,
    identifier: &str,
    default_limit: Option<i64>,
) -> Result<String> {
    let mut tx = pool.begin().await?;
    let split = lock_split(&mut tx, split_id, default_limit).await?;
    check_editor(actor_id, &split.creator_id, &split.status)?;
    let user_id = resolve_user(&mut tx, identifier).await?;
    let exists = is_member(&mut tx, split_id, &user_id).await?;
    let count: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM split_participants WHERE split_id = $1")
        .bind(split_id)
        .fetch_one(&mut *tx)
        .await?;
    check_add(exists, count, split.limit)?;
    insert(&mut tx, split_id, &user_id, actor_id).await?;
    tx.commit().await?;
    Ok(user_id)
}

pub async fn remove_participant(
    pool: &PgPool,
    split_id: &str,
    actor_id: &str,
    identifier: &str,
) -> Result<()> {
    let mut tx = pool.begin().await?;
    let split = lock_split(&mut tx, split_id, None).await?;
    check_editor(actor_id, &split.creator_id, &split.status)?;
    let user_id = resolve_user(&mut tx, identifier).await?;
    if user_id == split.creator_id {
        return Err(ParticipantError::CannotRemoveCreator);
    }
    let done = sqlx::query("DELETE FROM split_participants WHERE split_id = $1 AND user_id = $2")
        .bind(split_id)
        .bind(&user_id)
        .execute(&mut *tx)
        .await?;
    if done.rows_affected() == 0 {
        return Err(ParticipantError::NotParticipant);
    }
    record(&mut tx, split_id, &user_id, actor_id, "removed").await?;
    tx.commit().await?;
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use ParticipantError::*;

    #[test]
    fn only_creator_edits_and_only_while_open() {
        assert!(check_editor("a", "a", "draft").is_ok());
        assert!(matches!(check_editor("b", "a", "draft"), Err(NotCreator)));
        assert!(matches!(check_editor("a", "a", "completed"), Err(NotEditable)));
    }

    #[test]
    fn duplicates_and_limits() {
        assert!(matches!(check_add(true, 1, None), Err(Duplicate)));
        assert!(matches!(check_add(false, 3, Some(3)), Err(LimitReached(3))));
        assert!(check_add(false, 2, Some(3)).is_ok());
        assert!(check_add(false, 10_000, None).is_ok());
    }
}
