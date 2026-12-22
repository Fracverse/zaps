use axum::{
    extract::{ConnectInfo, Request, State},
    http::{header::RETRY_AFTER, HeaderMap, StatusCode},
    middleware::Next,
    response::{IntoResponse, Response},
    Json,
};
use std::{
    collections::HashMap,
    env,
    net::SocketAddr,
    sync::Arc,
    time::{Duration, Instant},
};
use tokio::sync::Mutex;

use super::auth_middleware::AuthenticatedUser;

#[derive(Debug, Clone)]
pub struct SplitRateLimitConfig {
    pub window: Duration,
    pub general: u32,
    pub search: u32,
    pub invitation: u32,
    pub reminder: u32,
    pub financial: u32,
}

impl Default for SplitRateLimitConfig {
    fn default() -> Self {
        Self {
            window: Duration::from_secs(60),
            general: 120,
            search: 30,
            invitation: 20,
            reminder: 20,
            financial: 5,
        }
    }
}

fn env_u32(name: &str, default: u32) -> u32 {
    env::var(name)
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(default)
        .max(1)
}

impl SplitRateLimitConfig {
    pub fn from_env() -> Self {
        let defaults = Self::default();
        Self {
            window: Duration::from_secs(env_u32("SPLIT_RATE_LIMIT_WINDOW_SECS", 60) as u64),
            general: env_u32("SPLIT_RATE_LIMIT_GENERAL", defaults.general),
            search: env_u32("SPLIT_RATE_LIMIT_SEARCH", defaults.search),
            invitation: env_u32("SPLIT_RATE_LIMIT_INVITATION", defaults.invitation),
            reminder: env_u32("SPLIT_RATE_LIMIT_REMINDER", defaults.reminder),
            financial: env_u32("SPLIT_RATE_LIMIT_FINANCIAL", defaults.financial),
        }
    }

    pub fn for_path(&self, path: &str) -> (&'static str, u32) {
        if path.contains("/pay")
            || path.contains("/refund")
            || path.contains("/stellar-tx")
            || path.contains("/verify")
            || path.ends_with("/settle")
        {
            ("financial", self.financial)
        } else if path.contains("/search") {
            ("search", self.search)
        } else if path.contains("/invitation") {
            ("invitation", self.invitation)
        } else if path.contains("/reminder") {
            ("reminder", self.reminder)
        } else {
            ("general", self.general)
        }
    }
}

#[derive(Clone)]
pub struct SplitRateLimiter {
    config: Arc<SplitRateLimitConfig>,
    buckets: Arc<Mutex<HashMap<String, (Instant, u32)>>>,
}

impl SplitRateLimiter {
    pub fn new(config: SplitRateLimitConfig) -> Self {
        Self {
            config: Arc::new(config),
            buckets: Arc::new(Mutex::new(HashMap::new())),
        }
    }

    pub fn from_env() -> Self {
        Self::new(SplitRateLimitConfig::from_env())
    }
}

fn client_key(headers: &HeaderMap, peer: Option<ConnectInfo<SocketAddr>>) -> String {
    if let Some(forwarded) = headers
        .get("x-forwarded-for")
        .and_then(|value| value.to_str().ok())
        .and_then(|value| value.split(',').next())
    {
        if !forwarded.trim().is_empty() {
            return format!("ip:{}", forwarded.trim());
        }
    }
    format!("ip:{}", peer.map(|value| value.0.to_string()).unwrap_or_default())
}

pub async fn split_rate_limit(
    State(limiter): State<SplitRateLimiter>,
    req: Request,
    next: Next,
) -> Response {
    let user = req
        .extensions()
        .get::<AuthenticatedUser>()
        .map(|value| value.address.clone());
    let path = req.uri().path().to_string();
    let (operation, limit) = limiter.config.for_path(&path);
    let key = match user {
        Some(address) if !address.is_empty() => format!("user:{address}"),
        _ => client_key(
            req.headers(),
            req.extensions().get::<ConnectInfo<SocketAddr>>().cloned(),
        ),
    };
    let bucket = format!("{operation}:{key}");

    let (allowed, retry_after) = {
        let mut buckets = limiter.buckets.lock().await;
        let now = Instant::now();
        let entry = buckets.entry(bucket.clone()).or_insert((now, 0));
        if now.duration_since(entry.0) >= limiter.config.window {
            *entry = (now, 0);
        }
        if entry.1 < limit {
            entry.1 += 1;
            (true, 0u64)
        } else {
            let elapsed = now.duration_since(entry.0);
            let remaining = limiter
                .config
                .window
                .saturating_sub(elapsed)
                .as_secs()
                .max(1);
            (false, remaining)
        }
    };

    if allowed {
        next.run(req).await
    } else {
        tracing::warn!(
            event = "split_rate_limit_exceeded",
            operation,
            key = %bucket,
            limit,
            retry_after,
            path = %path,
            "split API request rejected"
        );
        (
            StatusCode::TOO_MANY_REQUESTS,
            [(RETRY_AFTER, retry_after.to_string())],
            Json(serde_json::json!({
                "error": "rate_limited",
                "message": "Too many split payment requests. Please retry later.",
                "operation": operation,
                "limit": limit,
                "retry_after": retry_after,
            })),
        )
            .into_response()
    }
}
