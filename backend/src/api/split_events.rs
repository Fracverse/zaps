//! #1331 — Real-time split payment event broadcasting (Server-Sent Events).
//!
//! Authenticated creators and participants subscribe at `GET /api/splits/:id/events`.
//! Subscriptions are authorized via `split_access`, events are persisted to
//! `split_payment_realtime_events` with a monotonic `seq` for reconnect replay and
//! fallback synchronization (`GET /api/splits/:id/events/sync`), duplicate events
//! are suppressed via `dedupe_key` and per-connection `seen_seqs`, and private
//! payment events are restricted to the split creator or target user.

use axum::{
    extract::{FromRef, Path, Query, State},
    http::{HeaderMap, StatusCode},
    response::{
        sse::{Event, KeepAlive, Sse},
        IntoResponse, Response,
    },
    Extension, Json,
};
use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{FromRow, PgPool};
use std::{
    collections::HashSet,
    env,
    sync::{Arc, Mutex},
    time::Duration,
};
use tokio::sync::broadcast::{self, error::RecvError};
use uuid::Uuid;

use crate::api::auth_middleware::AuthenticatedUser;
use crate::services::split_access::{self, SplitPermission};
use crate::services::split_payments::SplitPaymentError;

#[derive(Debug, Clone, Serialize, FromRow)]
pub struct SplitRealtimeEvent {
    pub seq: i64,
    pub event_id: Uuid,
    pub split_id: Uuid,
    pub event_type: String,
    pub actor_id: Option<Uuid>,
    pub target_user_id: Option<Uuid>,
    pub sensitive: bool,
    pub payload: Value,
    pub created_at: NaiveDateTime,
}

#[derive(Clone)]
pub struct SplitEventHub {
    sender: broadcast::Sender<Arc<SplitRealtimeEvent>>,
    seen_keys: Arc<Mutex<HashSet<String>>>,
}

impl Default for SplitEventHub {
    fn default() -> Self {
        let capacity = env::var("SPLIT_EVENT_CHANNEL_CAPACITY")
            .ok()
            .and_then(|v| v.parse().ok())
            .unwrap_or(512)
            .max(1);
        let (sender, _) = broadcast::channel(capacity);
        Self {
            sender,
            seen_keys: Arc::new(Mutex::new(HashSet::new())),
        }
    }
}

impl SplitEventHub {
    pub fn subscribe(&self) -> broadcast::Receiver<Arc<SplitRealtimeEvent>> {
        self.sender.subscribe()
    }

    fn record_dedupe_key(&self, key: Option<&str>) -> bool {
        let Some(k) = key else {
            return true;
        };
        let mut seen = self.seen_keys.lock().unwrap();
        if seen.len() > 10_000 {
            seen.clear();
        }
        seen.insert(k.to_string())
    }

    /// Persist and broadcast a split payment event. Returns `Ok(None)` if the
    /// event was a duplicate (matching `dedupe_key`) and was suppressed.
    #[allow(clippy::too_many_arguments)]
    pub async fn publish(
        &self,
        pool: &PgPool,
        split_id: Uuid,
        event_type: &str,
        actor_id: Option<Uuid>,
        target_user_id: Option<Uuid>,
        dedupe_key: Option<&str>,
        sensitive: bool,
        payload: Value,
    ) -> Result<Option<SplitRealtimeEvent>, sqlx::Error> {
        if !self.record_dedupe_key(dedupe_key) {
            return Ok(None);
        }

        let inserted = sqlx::query_as::<_, SplitRealtimeEvent>(
            r#"
            INSERT INTO split_payment_realtime_events
                (split_id, event_type, actor_id, target_user_id, dedupe_key, sensitive, payload)
            VALUES ($1, $2, $3, $4, $5, $6, $7)
            ON CONFLICT (dedupe_key) DO NOTHING
            RETURNING seq, event_id, split_id, event_type, actor_id, target_user_id,
                      sensitive, payload, created_at
            "#,
        )
        .bind(split_id)
        .bind(event_type)
        .bind(actor_id)
        .bind(target_user_id)
        .bind(dedupe_key)
        .bind(sensitive)
        .bind(payload)
        .fetch_optional(pool)
        .await?;

        let Some(event) = inserted else {
            return Ok(None);
        };

        let delivered = self.sender.send(Arc::new(event.clone())).unwrap_or(0);
        tracing::debug!(
            event = "split_event_published",
            split_id = %split_id,
            seq = event.seq,
            event_type = %event.event_type,
            subscribers = delivered,
            "published split payment event"
        );

        Ok(Some(event))
    }
}

#[derive(Clone)]
pub struct SplitPaymentsState {
    pub pool: PgPool,
    pub hub: SplitEventHub,
}

impl SplitPaymentsState {
    pub fn new(pool: PgPool) -> Self {
        Self {
            pool,
            hub: SplitEventHub::default(),
        }
    }
}

impl FromRef<SplitPaymentsState> for PgPool {
    fn from_ref(state: &SplitPaymentsState) -> Self {
        state.pool.clone()
    }
}

fn is_visible_to(event: &SplitRealtimeEvent, user_id: Uuid, is_creator: bool) -> bool {
    if is_creator {
        return true;
    }
    if let Some(target) = event.target_user_id {
        return target == user_id;
    }
    !event.sensitive
}

#[derive(Debug, Deserialize)]
pub struct SplitEventQuery {
    /// Optional reconnect cursor; `Last-Event-ID` header takes precedence.
    pub last_event_id: Option<i64>,
}

fn cursor(headers: &HeaderMap, query: &SplitEventQuery) -> i64 {
    headers
        .get("last-event-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .or(query.last_event_id)
        .unwrap_or(0)
        .max(0)
}

#[derive(Debug, Deserialize)]
pub struct SyncEventsQuery {
    pub since_seq: Option<i64>,
    pub limit: Option<i64>,
}

#[derive(Debug, Serialize)]
pub struct SyncEventsResponse {
    pub events: Vec<SplitRealtimeEvent>,
    pub next_seq: i64,
    pub has_more: bool,
}

fn map_access_err(e: SplitPaymentError) -> StatusCode {
    match e {
        SplitPaymentError::SplitNotFound => StatusCode::NOT_FOUND,
        SplitPaymentError::NotParticipant | SplitPaymentError::NotCreator => StatusCode::FORBIDDEN,
        _ => StatusCode::INTERNAL_SERVER_ERROR,
    }
}

/// `GET /api/splits/:id/events` — Authenticated SSE stream of permitted split events.
pub async fn split_event_stream(
    State(state): State<SplitPaymentsState>,
    Path(split_id): Path<Uuid>,
    Extension(auth): Extension<AuthenticatedUser>,
    headers: HeaderMap,
    Query(query): Query<SplitEventQuery>,
) -> Result<
    Sse<impl futures_util::stream::Stream<Item = Result<Event, std::convert::Infallible>>>,
    StatusCode,
> {
    let ctx = split_access::authorize(&state.pool, split_id, auth.id, SplitPermission::SubscribeEvents)
        .await
        .map_err(map_access_err)?;

    let last_seq = cursor(&headers, &query);
    let rx = state.hub.subscribe();

    // Replay missed authorized events since `last_seq` so reconnects never lose updates.
    let backlog = sqlx::query_as::<_, SplitRealtimeEvent>(
        r#"
        SELECT seq, event_id, split_id, event_type, actor_id, target_user_id,
               sensitive, payload, created_at
        FROM split_payment_realtime_events
        WHERE split_id = $1 AND seq > $2
        ORDER BY seq ASC
        LIMIT 200
        "#,
    )
    .bind(split_id)
    .bind(last_seq)
    .fetch_all(&state.pool)
    .await
    .unwrap_or_default();

    let replay_queue: std::collections::VecDeque<SplitRealtimeEvent> = backlog
        .into_iter()
        .filter(|e| is_visible_to(e, ctx.user_id, ctx.is_creator))
        .collect();

    let seen_seqs: HashSet<i64> = HashSet::new();

    let stream = futures_util::stream::unfold(
        (rx, replay_queue, seen_seqs, ctx.user_id, ctx.is_creator, last_seq, split_id),
        |(mut rx, mut replay, mut seen, user_id, is_creator, last_seq, split_id)| async move {
            // Drain persisted backlog first before polling live broadcast channel.
            while let Some(event) = replay.pop_front() {
                if event.seq <= last_seq || !seen.insert(event.seq) {
                    continue;
                }
                if let Ok(sse) = Event::default()
                    .id(event.seq.to_string())
                    .event(event.event_type.clone())
                    .json_data(&event)
                {
                    return Some((
                        Ok::<Event, std::convert::Infallible>(sse),
                        (rx, replay, seen, user_id, is_creator, last_seq, split_id),
                    ));
                }
            }

            loop {
                let event = match rx.recv().await {
                    Ok(ev) => ev,
                    Err(RecvError::Lagged(skipped)) => {
                        tracing::warn!(
                            event = "split_event_lagged",
                            split_id = %split_id,
                            skipped,
                            "split event subscriber fell behind; client should call /events/sync"
                        );
                        continue;
                    }
                    Err(RecvError::Closed) => return None,
                };

                if event.split_id != split_id
                    || event.seq <= last_seq
                    || !is_visible_to(&event, user_id, is_creator)
                    || !seen.insert(event.seq)
                {
                    continue;
                }

                if seen.len() > 10_000 {
                    seen.clear();
                    seen.insert(event.seq);
                }

                if let Ok(sse) = Event::default()
                    .id(event.seq.to_string())
                    .event(event.event_type.clone())
                    .json_data(event.as_ref())
                {
                    return Some((
                        Ok::<Event, std::convert::Infallible>(sse),
                        (rx, replay, seen, user_id, is_creator, last_seq, split_id),
                    ));
                }
            }
        },
    );

    Ok(Sse::new(stream).keep_alive(
        KeepAlive::new()
            .interval(Duration::from_secs(20))
            .text("heartbeat"),
    ))
}

/// `GET /api/splits/:id/events/sync` — Fallback polling synchronization mechanism.
pub async fn sync_split_events(
    State(state): State<SplitPaymentsState>,
    Path(split_id): Path<Uuid>,
    Extension(auth): Extension<AuthenticatedUser>,
    Query(query): Query<SyncEventsQuery>,
) -> Response {
    let ctx = match split_access::authorize(&state.pool, split_id, auth.id, SplitPermission::SubscribeEvents).await {
        Ok(c) => c,
        Err(e) => return map_access_err(e).into_response(),
    };

    let since_seq = query.since_seq.unwrap_or(0).max(0);
    let limit = query.limit.unwrap_or(50).clamp(1, 200);

    let rows = match sqlx::query_as::<_, SplitRealtimeEvent>(
        r#"
        SELECT seq, event_id, split_id, event_type, actor_id, target_user_id,
               sensitive, payload, created_at
        FROM split_payment_realtime_events
        WHERE split_id = $1 AND seq > $2
        ORDER BY seq ASC
        LIMIT $3
        "#,
    )
    .bind(split_id)
    .bind(since_seq)
    .bind(limit + 1)
    .fetch_all(&state.pool)
    .await
    {
        Ok(r) => r,
        Err(_) => return StatusCode::INTERNAL_SERVER_ERROR.into_response(),
    };

    let has_more = rows.len() as i64 > limit;
    let visible_events: Vec<SplitRealtimeEvent> = rows
        .into_iter()
        .take(limit as usize)
        .filter(|e| is_visible_to(e, ctx.user_id, ctx.is_creator))
        .collect();

    let next_seq = visible_events.last().map(|e| e.seq).unwrap_or(since_seq);

    (
        StatusCode::OK,
        Json(SyncEventsResponse {
            events: visible_events,
            next_seq,
            has_more,
        }),
    )
        .into_response()
}
