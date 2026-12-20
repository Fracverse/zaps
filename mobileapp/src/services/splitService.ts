/**
 * splitService.ts
 *
 * API client for the Zaps Split Payments feature.
 * Covers issues #1279, #1280, and #1282.
 */

import { getSessionToken } from "./api";
import { fetchWithRetry } from "../utils/retry";

const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "https://api.zaps.app";

async function authHeaders(): Promise<Record<string, string>> {
  const token = await getSessionToken();
  return {
    "Content-Type": "application/json",
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

// ── Types ─────────────────────────────────────────────────────────────────────

export type SplitStatus = "active" | "completed" | "pending" | "cancelled";
export type SplitMethod = "equal" | "custom" | "itemized";

export interface SplitParticipant {
  address: string;
  username: string;
  amount: number;
  paid: boolean;
  amount_paid?: number;
  outstanding_amount?: number;
  payment_status?: "paid" | "partial" | "unpaid";
  is_current_user?: boolean;
}

export interface SplitPayment {
  id: string;
  title: string;
  description: string;
  total_amount: number;
  asset: string;
  category: string;
  deadline: string | null;
  status: SplitStatus;
  split_method: SplitMethod;
  creator_address: string;
  creator_username: string;
  participants: SplitParticipant[];
  amount_paid: number;
  remaining_balance: number;
  created_at: string;
  allow_partial_payments?: boolean;
  transaction_fee?: number;
  supported_assets?: string[];
  wallet_balance?: number;
  privacy_mode?: SplitPrivacyMode;
  is_creator?: boolean;
  completed_at?: string | null;
}

export type SplitPrivacyMode = "participants_only" | "creator_and_participant" | "shareable_summary";

export interface CreateSplitPayload {
  title: string;
  description: string;
  total_amount: number;
  asset: string;
  category: string;
  deadline: string | null;
  split_method: SplitMethod;
  participants: { address: string; amount?: number }[];
  privacy_mode?: SplitPrivacyMode;
  allow_partial_payments?: boolean;
}

// ── Dashboard queries ─────────────────────────────────────────────────────────

export interface SplitSearchParams {
  search?: string;
  statuses?: Array<SplitStatus | "overdue">;
  page?: number;
  limit?: number;
}

export interface SplitSearchResult {
  items: SplitPayment[];
  total: number;
  page: number;
  limit: number;
  has_more: boolean;
}

/** Fetch all split payments visible to the authenticated user. */
export async function fetchSplitDashboard(): Promise<{
  active: SplitPayment[];
  created_by_me: SplitPayment[];
  received: SplitPayment[];
  completed: SplitPayment[];
  pending_contributions: SplitPayment[];
}> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/dashboard`, {
    headers,
  });
  return res.json();
}

/**
 * Search and filter split payments (server-side).
 * Supports multiple statuses, overdue filter, pagination, and text search.
 */
export async function searchSplits(
  params: SplitSearchParams
): Promise<SplitSearchResult> {
  const headers = await authHeaders();
  const query = new URLSearchParams();
  if (params.search?.trim()) query.set("search", params.search.trim());
  if (params.statuses && params.statuses.length > 0) {
    query.set("status", params.statuses.join(","));
  }
  query.set("page", String(params.page ?? 1));
  query.set("limit", String(params.limit ?? 10));

  const res = await fetchWithRetry(`${API_BASE}/api/splits?${query.toString()}`, {
    headers,
  });
  return res.json();
}

/** Fetch a single split payment by ID. */
export async function fetchSplitById(id: string): Promise<SplitPayment> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${id}`, { headers });
  return res.json();
}

// ── Create ────────────────────────────────────────────────────────────────────

/** Create a new split payment.  Returns the created record. */
export async function createSplitPayment(
  payload: CreateSplitPayload
): Promise<SplitPayment> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits`, {
    method: "POST",
    headers,
    body: JSON.stringify(payload),
  });
  return res.json();
}

// ── Custom-amount allocation ──────────────────────────────────────────────────

/** Persist updated per-participant amounts for a custom split. */
export async function updateCustomAllocations(
  splitId: string,
  allocations: { address: string; amount: number }[]
): Promise<SplitPayment> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(
    `${API_BASE}/api/splits/${splitId}/allocations`,
    {
      method: "PATCH",
      headers,
      body: JSON.stringify({ allocations }),
    }
  );
  return res.json();
}

export interface SplitContributionPayload {
  amount: number;
  asset: string;
  idempotency_key: string;
  destination_address?: string;
  network_fee?: number;
}

export async function submitSplitContribution(
  splitId: string,
  payload: SplitContributionPayload
): Promise<{ status: string; amount_paid: number; remaining_balance: number }> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(
    `${API_BASE}/api/splits/${splitId}/contributions`,
    {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    }
  );
  return res.json();
}


export async function updateSplitPrivacy(
  splitId: string,
  privacyMode: SplitPrivacyMode
): Promise<{ id: string; privacy_mode: SplitPrivacyMode }> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/privacy`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ privacy_mode: privacyMode }),
  });
  return res.json();
}

export async function fetchSplitSummary(splitId: string): Promise<Record<string, unknown>> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/summary`, { headers });
  return res.json();
}

// ── Cancellation (#1299) ──────────────────────────────────────────────────────

export interface SplitCancellationPreview {
  can_cancel: boolean;
  reason?: string;
  has_contributions: boolean;
  contributed_amount: number;
  refund_required: boolean;
  settlement_required: boolean;
  affected_participants: number;
  notice: string;
}

export async function getSplitCancellationPreview(
  splitId: string
): Promise<SplitCancellationPreview> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(
    `${API_BASE}/api/splits/${splitId}/cancel-preview`,
    { headers }
  );
  return res.json();
}

export async function cancelSplitPayment(
  splitId: string
): Promise<{ status: string; refund_required: boolean; settlement_required: boolean }> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/cancel`, {
    method: "POST",
    headers,
    body: JSON.stringify({ confirm: true }),
  });
  return res.json();
}

// ── Sharing (#1303) ───────────────────────────────────────────────────────────

export interface SplitShareLink {
  split_id: string;
  invite_url: string;
  expires_at?: string | null;
  is_expired?: boolean;
}

/** Create/fetch a secure invitation link for a split (no private amounts exposed). */
export async function createSplitShareLink(
  splitId: string
): Promise<SplitShareLink> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/share-link`, {
    method: "POST",
    headers,
  });
  return res.json();
}

// ── Refunds (#1300) ───────────────────────────────────────────────────────────

export type RefundStatus =
  | "not_eligible"
  | "eligible"
  | "pending"
  | "processing"
  | "completed"
  | "failed";

export interface SplitRefund {
  id?: string;
  split_id: string;
  eligible: boolean;
  can_initiate: boolean;
  reason?: string;
  amount: number;
  asset: string;
  recipient_address?: string;
  recipient_username?: string;
  status: RefundStatus;
  transaction_reference?: string | null;
  blockchain_reference?: string | null;
  requested_at?: string | null;
  completed_at?: string | null;
}

export async function fetchSplitRefund(splitId: string): Promise<SplitRefund> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/refund`, {
    headers,
  });
  return res.json();
}

export async function initiateSplitRefund(
  splitId: string
): Promise<SplitRefund> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/refund`, {
    method: "POST",
    headers,
  });
  return res.json();
}

// ── Categories (#1305) ────────────────────────────────────────────────────────

export async function fetchSplitCategories(): Promise<{ categories: string[] }> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/categories`, { headers });
  return res.json();
}

// ── Deadline (#1301) ──────────────────────────────────────────────────────────

/** Creator only. The server authorizes the change and notifies participants. */
export async function updateSplitDeadline(
  splitId: string,
  deadline: string | null
): Promise<void> {
  const headers = await authHeaders();
  await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/deadline`, {
    method: "PATCH",
    headers,
    body: JSON.stringify({ deadline }),
  });
}

// ── Payment records (#1306, #1307) ────────────────────────────────────────────

export interface SplitPaymentRecord {
  id: string;
  payer_address: string;
  amount: number;
  asset: string;
  status: string;
  tx_hash: string | null;
  confirmed_at: string | null;
}

/** The server returns every record to the creator, and only their own to a participant. */
export async function fetchSplitPayments(splitId: string): Promise<SplitPaymentRecord[]> {
  const headers = await authHeaders();
  const res = await fetchWithRetry(`${API_BASE}/api/splits/${splitId}/payments`, { headers });
  return res.json();
}
