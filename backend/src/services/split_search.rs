//! #1335 — Split payment search and filtering service.
//!
//! Supports searching by title, creator, participant, expense category, and
//! transaction reference, combined with filtering by payment status, date range,
//! and category. Every query is strictly scoped to splits the caller is
//! authorized to view (creator, participant, or share holder).

use chrono::NaiveDateTime;
use serde::{Deserialize, Serialize};
use sqlx::{FromRow, PgPool, Postgres, QueryBuilder};
use uuid::Uuid;

use crate::services::split_payments::SplitPaymentError;

const VALID_STATUSES: &[&str] = &["draft", "pending", "active", "completed", "cancelled"];
const MAX_QUERY_LEN: usize = 200;
const DEFAULT_PER_PAGE: u32 = 20;
const MAX_PER_PAGE: u32 = 100;

#[derive(Debug, Deserialize, Default)]
pub struct SplitSearchQuery {
    /// General search across title, creator, participant, category, and tx reference.
    pub q: Option<String>,
    pub title: Option<String>,
    pub creator: Option<String>,
    pub participant: Option<String>,
    pub category: Option<String>,
    pub tx_reference: Option<String>,
    pub status: Option<String>,
    pub from_date: Option<NaiveDateTime>,
    pub to_date: Option<NaiveDateTime>,
    pub page: Option<u32>,
    pub per_page: Option<u32>,
}

#[derive(Debug, Serialize, FromRow)]
pub struct SplitSearchItem {
    pub id: Uuid,
    pub creator_id: Uuid,
    pub title: String,
    pub description: String,
    pub category: Option<String>,
    pub total_amount: i64,
    pub currency: String,
    pub status: String,
    pub deadline: Option<NaiveDateTime>,
    pub created_at: NaiveDateTime,
    pub updated_at: NaiveDateTime,
}

#[derive(Debug, Serialize)]
pub struct SplitSearchResponse {
    pub items: Vec<SplitSearchItem>,
    pub total: i64,
    pub page: u32,
    pub per_page: u32,
    pub total_pages: u32,
}

fn validate_term(value: &Option<String>, field_err: &'static str) -> Result<Option<String>, SplitPaymentError> {
    match value.as_deref() {
        None => Ok(None),
        Some(raw) => {
            let trimmed = raw.trim();
            if trimmed.is_empty() {
                return Ok(None);
            }
            if trimmed.len() > MAX_QUERY_LEN {
                return Err(SplitPaymentError::InvalidField(field_err));
            }
            Ok(Some(trimmed.to_string()))
        }
    }
}

fn validate_query(query: &SplitSearchQuery) -> Result<ValidatedQuery, SplitPaymentError> {
    let q = validate_term(&query.q, "search_query_too_long")?;
    let title = validate_term(&query.title, "title_filter_too_long")?;
    let creator = validate_term(&query.creator, "creator_filter_too_long")?;
    let participant = validate_term(&query.participant, "participant_filter_too_long")?;
    let category = validate_term(&query.category, "category_filter_too_long")?;
    let tx_reference = validate_term(&query.tx_reference, "tx_reference_filter_too_long")?;

    let status = match query.status.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        None => None,
        Some(s) => {
            let lower = s.to_lowercase();
            if !VALID_STATUSES.contains(&lower.as_str()) {
                return Err(SplitPaymentError::InvalidField("invalid_status_filter"));
            }
            Some(lower)
        }
    };

    if let (Some(from), Some(to)) = (query.from_date, query.to_date) {
        if from > to {
            return Err(SplitPaymentError::InvalidField("invalid_date_range"));
        }
    }

    let page = query.page.unwrap_or(1);
    if page == 0 {
        return Err(SplitPaymentError::InvalidField("invalid_page"));
    }

    let per_page = query.per_page.unwrap_or(DEFAULT_PER_PAGE);
    if per_page == 0 || per_page > MAX_PER_PAGE {
        return Err(SplitPaymentError::InvalidField("invalid_per_page"));
    }

    Ok(ValidatedQuery {
        q,
        title,
        creator,
        participant,
        category,
        tx_reference,
        status,
        from_date: query.from_date,
        to_date: query.to_date,
        page,
        per_page,
    })
}

struct ValidatedQuery {
    q: Option<String>,
    title: Option<String>,
    creator: Option<String>,
    participant: Option<String>,
    category: Option<String>,
    tx_reference: Option<String>,
    status: Option<String>,
    from_date: Option<NaiveDateTime>,
    to_date: Option<NaiveDateTime>,
    page: u32,
    per_page: u32,
}

fn push_filters<'a>(
    qb: &mut QueryBuilder<'a, Postgres>,
    caller_id: Uuid,
    f: &'a ValidatedQuery,
) {
    // Access permission enforcement: caller must be creator, participant, or share holder.
    qb.push(" WHERE (sp.creator_id = ");
    qb.push_bind(caller_id);
    qb.push(" OR EXISTS (SELECT 1 FROM split_participants p WHERE p.split_id = sp.id AND p.user_id = ");
    qb.push_bind(caller_id);
    qb.push(") OR EXISTS (SELECT 1 FROM split_payment_shares sh WHERE sh.split_id = sp.id AND sh.user_id = ");
    qb.push_bind(caller_id);
    qb.push("))");

    if let Some(ref status) = f.status {
        qb.push(" AND sp.status = ");
        qb.push_bind(status.as_str());
    }

    if let Some(ref category) = f.category {
        qb.push(" AND LOWER(COALESCE(sp.category, '')) = LOWER(");
        qb.push_bind(category.as_str());
        qb.push(")");
    }

    if let Some(from) = f.from_date {
        qb.push(" AND sp.created_at >= ");
        qb.push_bind(from);
    }

    if let Some(to) = f.to_date {
        qb.push(" AND sp.created_at <= ");
        qb.push_bind(to);
    }

    if let Some(ref title) = f.title {
        let pattern = format!("%{}%", title);
        qb.push(" AND sp.title ILIKE ");
        qb.push_bind(pattern);
    }

    if let Some(ref creator) = f.creator {
        if let Ok(uuid) = Uuid::parse_str(creator) {
            qb.push(" AND sp.creator_id = ");
            qb.push_bind(uuid);
        } else {
            let pattern = format!("%{}%", creator);
            qb.push(" AND EXISTS (SELECT 1 FROM users cu WHERE cu.id = sp.creator_id AND (cu.username ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR cu.address ILIKE ");
            qb.push_bind(pattern);
            qb.push("))");
        }
    }

    if let Some(ref participant) = f.participant {
        if let Ok(uuid) = Uuid::parse_str(participant) {
            qb.push(" AND EXISTS (SELECT 1 FROM split_participants p WHERE p.split_id = sp.id AND p.user_id = ");
            qb.push_bind(uuid);
            qb.push(")");
        } else {
            let pattern = format!("%{}%", participant);
            qb.push(" AND EXISTS (SELECT 1 FROM split_participants p JOIN users pu ON pu.id = p.user_id WHERE p.split_id = sp.id AND (pu.username ILIKE ");
            qb.push_bind(pattern.clone());
            qb.push(" OR pu.address ILIKE ");
            qb.push_bind(pattern);
            qb.push("))");
        }
    }

    if let Some(ref tx_ref) = f.tx_reference {
        let pattern = format!("%{}%", tx_ref);
        qb.push(" AND EXISTS (SELECT 1 FROM split_payment_installments i WHERE i.split_id = sp.id AND i.tx_reference ILIKE ");
        qb.push_bind(pattern);
        qb.push(")");
    }

    if let Some(ref q) = f.q {
        let pattern = format!("%{}%", q);
        qb.push(" AND (sp.title ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" OR COALESCE(sp.category, '') ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" OR EXISTS (SELECT 1 FROM users cu WHERE cu.id = sp.creator_id AND (cu.username ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" OR cu.address ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(")) OR EXISTS (SELECT 1 FROM split_participants p JOIN users pu ON pu.id = p.user_id WHERE p.split_id = sp.id AND (pu.username ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(" OR pu.address ILIKE ");
        qb.push_bind(pattern.clone());
        qb.push(")) OR EXISTS (SELECT 1 FROM split_payment_installments i WHERE i.split_id = sp.id AND i.tx_reference ILIKE ");
        qb.push_bind(pattern);
        qb.push("))");
    }
}

/// Search and filter split payments visible to `caller_id`.
pub async fn search_split_payments(
    pool: &PgPool,
    caller_id: Uuid,
    query: SplitSearchQuery,
) -> Result<SplitSearchResponse, SplitPaymentError> {
    let f = validate_query(&query)?;
    let offset = ((f.page - 1) as i64) * (f.per_page as i64);

    let mut count_qb = QueryBuilder::<Postgres>::new("SELECT COUNT(*)::bigint FROM split_payments sp");
    push_filters(&mut count_qb, caller_id, &f);
    let total: i64 = count_qb.build_query_scalar().fetch_one(pool).await?;

    if total == 0 {
        return Ok(SplitSearchResponse {
            items: Vec::new(),
            total: 0,
            page: f.page,
            per_page: f.per_page,
            total_pages: 0,
        });
    }

    let mut data_qb = QueryBuilder::<Postgres>::new(
        "SELECT sp.id, sp.creator_id, sp.title, sp.description, sp.category, sp.total_amount, \
         sp.currency, sp.status, sp.deadline, sp.created_at, sp.updated_at \
         FROM split_payments sp",
    );
    push_filters(&mut data_qb, caller_id, &f);
    data_qb.push(" ORDER BY sp.created_at DESC LIMIT ");
    data_qb.push_bind(f.per_page as i64);
    data_qb.push(" OFFSET ");
    data_qb.push_bind(offset);

    let items = data_qb
        .build_query_as::<SplitSearchItem>()
        .fetch_all(pool)
        .await?;

    let total_pages = ((total as f64) / (f.per_page as f64)).ceil() as u32;

    Ok(SplitSearchResponse {
        items,
        total,
        page: f.page,
        per_page: f.per_page,
        total_pages,
    })
}
