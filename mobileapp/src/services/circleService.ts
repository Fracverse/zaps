import { apiFetch } from "./api";
import {
  formatStroopsToDecimal,
  parseDecimalToStroops,
} from "../utils/circleOperations";
import type {
  CircleAdminOverview,
  CircleAnnouncement,
  CircleContributionRules,
  CircleMembershipRequest,
  CircleMembershipRequestPage,
  CircleNotification,
  CircleNotificationPage,
  CircleNotificationType,
  CirclePayoutApprovalStatus,
  CirclePayoutEligibility,
  CirclePayoutHistoryPage,
  CirclePayoutMethod,
  CirclePayoutRecord,
  CirclePayoutRequestPayload,
  CirclePayoutStatus,
  CirclePreview,
  CircleSettingsUpdate,
  MembershipRequestStatus,
} from "../types/circle";

const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "https://api.zaps.app";

export class CircleServiceError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number
  ) {
    super(message);
    this.name = "CircleServiceError";
  }
}

function isCirclePreview(value: unknown): value is CirclePreview {
  if (!value || typeof value !== "object") return false;
  const circle = value as Record<string, unknown>;

  return (
    typeof circle.id === "string" &&
    typeof circle.name === "string" &&
    typeof circle.description === "string" &&
    typeof circle.objective === "string" &&
    typeof circle.goal_amount === "string" &&
    /^\d+$/.test(circle.goal_amount) &&
    typeof circle.currency === "string" &&
    typeof circle.progress_amount === "string" &&
    /^\d+$/.test(circle.progress_amount) &&
    typeof circle.contribution_amount === "string" &&
    /^\d+$/.test(circle.contribution_amount) &&
    (circle.contribution_frequency === "DAILY" ||
      circle.contribution_frequency === "WEEKLY" ||
      circle.contribution_frequency === "MONTHLY") &&
    typeof circle.contribution_rules === "string" &&
    typeof circle.membership_restrictions === "string" &&
    (circle.visibility === "PUBLIC" || circle.visibility === "PRIVATE") &&
    typeof circle.member_count === "number" &&
    Number.isInteger(circle.member_count) &&
    (circle.member_limit === null ||
      (typeof circle.member_limit === "number" &&
        Number.isInteger(circle.member_limit))) &&
    typeof circle.is_member === "boolean" &&
    typeof circle.can_join === "boolean" &&
    !(circle.visibility === "PRIVATE" && !circle.is_member) &&
    !(
      circle.can_join &&
      (circle.visibility !== "PUBLIC" || circle.is_member)
    ) &&
    (circle.join_unavailable_reason === null ||
      typeof circle.join_unavailable_reason === "string") &&
    typeof circle.owner_username === "string" &&
    typeof circle.created_at === "string"
  );
}

async function getErrorMessage(response: Response): Promise<string> {
  try {
    const body: unknown = await response.json();
    if (
      body &&
      typeof body === "object" &&
      "error" in body &&
      typeof body.error === "string"
    ) {
      return body.error;
    }
  } catch {
    // Non-JSON errors use the HTTP status below.
  }
  return `Request failed (HTTP ${response.status}).`;
}

export async function fetchCirclePreview(
  circleId: string
): Promise<CirclePreview> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!isCirclePreview(data)) {
    throw new CircleServiceError(
      "The server returned incomplete circle details."
    );
  }
  return data;
}

export async function joinCircle(circleId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/join`,
    { method: "POST" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (
    !data ||
    typeof data !== "object" ||
    !("joined" in data) ||
    data.joined !== true
  ) {
    throw new CircleServiceError(
      "The server did not confirm circle membership."
    );
  }
}

import type {
  CircleActivity,
  CircleComment,
  CircleReaction,
  ActivityPage,
  ContributionData,
  ContributionResponse,
  ReactionType,
} from "../types/circleActivity";

function isCircleActivity(value: unknown): value is CircleActivity {
  if (!value || typeof value !== "object") return false;
  const activity = value as Record<string, unknown>;

  return (
    typeof activity.id === "string" &&
    typeof activity.circle_id === "string" &&
    (activity.activity_type === "MEMBER_JOINED" ||
      activity.activity_type === "CONTRIBUTION_MADE" ||
      activity.activity_type === "GOAL_ACHIEVED" ||
      activity.activity_type === "INFO_UPDATED" ||
      activity.activity_type === "PAYOUT_COMPLETED" ||
      activity.activity_type === "MEMBER_POSTED") &&
    typeof activity.actor_username === "string" &&
    (activity.actor_avatar_url === null ||
      typeof activity.actor_avatar_url === "string") &&
    typeof activity.actor_display_name === "string" &&
    typeof activity.description === "string" &&
    typeof activity.details === "object" &&
    typeof activity.created_at === "string" &&
    typeof activity.comment_count === "number" &&
    typeof activity.reaction_count === "number"
  );
}

function isActivityPage(value: unknown): value is ActivityPage {
  if (!value || typeof value !== "object") return false;
  const page = value as Record<string, unknown>;

  return (
    Array.isArray(page.activities) &&
    page.activities.every(isCircleActivity) &&
    (page.cursor === null || typeof page.cursor === "string") &&
    typeof page.has_more === "boolean"
  );
}

function isCircleComment(value: unknown): value is CircleComment {
  if (!value || typeof value !== "object") return false;
  const comment = value as Record<string, unknown>;

  return (
    typeof comment.id === "string" &&
    typeof comment.activity_id === "string" &&
    typeof comment.author_username === "string" &&
    (comment.author_avatar_url === null ||
      typeof comment.author_avatar_url === "string") &&
    typeof comment.author_display_name === "string" &&
    typeof comment.content === "string" &&
    typeof comment.created_at === "string" &&
    (comment.updated_at === null || typeof comment.updated_at === "string") &&
    typeof comment.can_edit === "boolean" &&
    typeof comment.can_delete === "boolean" &&
    typeof comment.reaction_count === "number"
  );
}

function isCircleReaction(value: unknown): value is CircleReaction {
  if (!value || typeof value !== "object") return false;
  const reaction = value as Record<string, unknown>;

  return (
    typeof reaction.id === "string" &&
    typeof reaction.target_id === "string" &&
    (reaction.target_type === "ACTIVITY" || reaction.target_type === "COMMENT") &&
    typeof reaction.user_username === "string" &&
    (reaction.user_avatar_url === null ||
      typeof reaction.user_avatar_url === "string") &&
    typeof reaction.user_display_name === "string" &&
    (reaction.reaction_type === "LIKE" ||
      reaction.reaction_type === "LOVE" ||
      reaction.reaction_type === "CELEBRATE" ||
      reaction.reaction_type === "SUPPORT" ||
      reaction.reaction_type === "THANK_YOU") &&
    typeof reaction.created_at === "string"
  );
}

// Activity Feed Endpoints
export async function fetchCircleActivity(
  circleId: string,
  cursor: string | null = null,
  limit: number = 20
): Promise<ActivityPage> {
  const params = new URLSearchParams();
  if (cursor) params.append("cursor", cursor);
  params.append("limit", limit.toString());

  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/activity?${params.toString()}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!isActivityPage(data)) {
    throw new CircleServiceError(
      "The server returned incomplete activity data."
    );
  }
  return data;
}

// Comments Endpoints
export async function fetchActivityComments(
  activityId: string,
  limit: number = 50
): Promise<CircleComment[]> {
  const params = new URLSearchParams({ limit: limit.toString() });

  const response = await apiFetch(
    `${API_BASE}/api/circles/activity/${encodeURIComponent(activityId)}/comments?${params.toString()}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!Array.isArray(data) || !data.every(isCircleComment)) {
    throw new CircleServiceError("The server returned incomplete comment data.");
  }
  return data;
}

export async function addCircleComment(
  activityId: string,
  content: string
): Promise<CircleComment> {
  if (!content || content.trim().length === 0) {
    throw new CircleServiceError("Comment cannot be empty.");
  }

  const response = await apiFetch(
    `${API_BASE}/api/circles/activity/${encodeURIComponent(activityId)}/comments`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: content.trim() }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!isCircleComment(data)) {
    throw new CircleServiceError(
      "The server returned incomplete comment data."
    );
  }
  return data;
}

export async function updateCircleComment(
  commentId: string,
  content: string
): Promise<CircleComment> {
  if (!content || content.trim().length === 0) {
    throw new CircleServiceError("Comment cannot be empty.");
  }

  const response = await apiFetch(
    `${API_BASE}/api/circles/comments/${encodeURIComponent(commentId)}`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content: content.trim() }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!isCircleComment(data)) {
    throw new CircleServiceError(
      "The server returned incomplete comment data."
    );
  }
  return data;
}

export async function deleteCircleComment(commentId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/comments/${encodeURIComponent(commentId)}`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

// Reactions Endpoints
export async function getReactionsForTarget(
  targetId: string,
  targetType: "ACTIVITY" | "COMMENT"
): Promise<CircleReaction[]> {
  const params = new URLSearchParams({ target_type: targetType });

  const response = await apiFetch(
    `${API_BASE}/api/circles/reactions/${encodeURIComponent(targetId)}?${params.toString()}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!Array.isArray(data) || !data.every(isCircleReaction)) {
    throw new CircleServiceError("The server returned incomplete reaction data.");
  }
  return data;
}

export async function addReaction(
  targetId: string,
  targetType: "ACTIVITY" | "COMMENT",
  reactionType: ReactionType
): Promise<CircleReaction> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/reactions`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target_id: targetId,
        target_type: targetType,
        reaction_type: reactionType,
      }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (!isCircleReaction(data)) {
    throw new CircleServiceError(
      "The server returned incomplete reaction data."
    );
  }
  return data;
}

export async function removeReaction(reactionId: string): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/reactions/${encodeURIComponent(reactionId)}`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

// Contribution Endpoints
export async function getContributionRequirements(
  circleId: string
): Promise<ContributionData> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/contribution-requirements`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (
    !data ||
    typeof data !== "object" ||
    !("amount" in data) ||
    !("asset" in data) ||
    !("wallet_balance" in data)
  ) {
    throw new CircleServiceError(
      "The server returned incomplete contribution data."
    );
  }
  return data as ContributionData;
}

export async function submitContribution(
  circleId: string,
  amount: string,
  asset: string
): Promise<ContributionResponse> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/contribute`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        amount,
        asset,
      }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }
  if (
    !data ||
    typeof data !== "object" ||
    !("transaction_hash" in data) ||
    !("status" in data)
  ) {
    throw new CircleServiceError(
      "The server did not confirm the contribution."
    );
  }
  return data as ContributionResponse;
}

export async function fetchCircleRules(
  circleId: string
): Promise<CircleContributionRules> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/rules`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
  const data = (await response.json()) as Partial<CircleContributionRules>;
  if (!data || typeof data.circle_id !== "string" || typeof data.frequency !== "string") {
    throw new CircleServiceError("The server returned incomplete circle rules.");
  }
  return data as CircleContributionRules;
}

export async function updateCircleSettings(
  circleId: string,
  payload: CircleSettingsUpdate
): Promise<CirclePreview> {
  if (!payload.name.trim()) {
    throw new CircleServiceError("Circle name is required.");
  }
  if (!/^\d+$/.test(payload.contribution_amount) || Number(payload.contribution_amount) <= 0) {
    throw new CircleServiceError("Contribution amount must be a positive whole number.");
  }

  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/settings`,
    {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
  return (await response.json()) as CirclePreview;
}

export async function fetchCircleAdminOverview(
  circleId: string
): Promise<CircleAdminOverview> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/admin`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
  return (await response.json()) as CircleAdminOverview;
}

export async function promoteCircleMember(
  circleId: string,
  memberId: string
): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(memberId)}/promote`,
    { method: "POST" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

export async function removeCircleMember(
  circleId: string,
  memberId: string
): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(memberId)}`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

export async function cancelCircleInvitation(
  circleId: string,
  invitationId: string
): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/invitations/${encodeURIComponent(invitationId)}`,
    { method: "DELETE" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

export async function reviewMembershipRequest(
  circleId: string,
  requestId: string,
  decision: "APPROVE" | "REJECT"
): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/requests/${encodeURIComponent(requestId)}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ decision }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

export async function postCircleAnnouncement(
  circleId: string,
  title: string,
  body: string
): Promise<CircleAnnouncement> {
  if (!title.trim() || !body.trim()) {
    throw new CircleServiceError("Announcement title and message are required.");
  }
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/announcements`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ title: title.trim(), body: body.trim() }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
  return (await response.json()) as CircleAnnouncement;
}

// ── #1178: Circle Membership Requests ────────────────────────────────────────

const VALID_MEMBERSHIP_STATUSES = new Set<string>([
  "PENDING",
  "APPROVED",
  "REJECTED",
]);

function normalizeMembershipStatus(value: unknown): MembershipRequestStatus | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  return VALID_MEMBERSHIP_STATUSES.has(upper)
    ? (upper as MembershipRequestStatus)
    : null;
}

function normalizeMembershipRequest(
  value: unknown,
  fallbackCircleId: string
): CircleMembershipRequest | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;
  const id =
    typeof raw.id === "string"
      ? raw.id
      : typeof raw.request_id === "string"
        ? raw.request_id
        : null;
  const status = normalizeMembershipStatus(raw.status);
  if (!id || !status) return null;

  return {
    id,
    circle_id:
      typeof raw.circle_id === "string" ? raw.circle_id : fallbackCircleId,
    username:
      typeof raw.username === "string"
        ? raw.username
        : typeof raw.requester_username === "string"
          ? raw.requester_username
          : typeof raw.requester_address === "string"
            ? raw.requester_address
            : "member",
    requester_address:
      typeof raw.requester_address === "string"
        ? raw.requester_address
        : undefined,
    status,
    message: typeof raw.message === "string" ? raw.message : null,
    reason: typeof raw.reason === "string" ? raw.reason : null,
    requested_at:
      typeof raw.requested_at === "string"
        ? raw.requested_at
        : typeof raw.created_at === "string"
          ? raw.created_at
          : new Date().toISOString(),
    reviewed_at: typeof raw.reviewed_at === "string" ? raw.reviewed_at : null,
    reviewed_by: typeof raw.reviewed_by === "string" ? raw.reviewed_by : null,
  };
}

export async function submitMembershipRequest(
  circleId: string,
  message?: string
): Promise<CircleMembershipRequest> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/membership-requests`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(
        message && message.trim().length > 0
          ? { message: message.trim() }
          : {}
      ),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  const normalized = normalizeMembershipRequest(data, circleId);
  if (!normalized) {
    throw new CircleServiceError(
      "The server did not return a valid membership request."
    );
  }
  return normalized;
}

export async function fetchMyMembershipRequest(
  circleId: string
): Promise<CircleMembershipRequest | null> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/membership-requests/me`
  );
  if (response.status === 404) {
    return null;
  }
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  if (data === null) return null;
  const normalized = normalizeMembershipRequest(data, circleId);
  if (!normalized) {
    throw new CircleServiceError(
      "The server returned an invalid membership request status."
    );
  }
  return normalized;
}

export async function fetchCircleMembershipRequests(
  circleId: string,
  options: {
    status?: MembershipRequestStatus;
    page?: number;
    perPage?: number;
  } = {}
): Promise<CircleMembershipRequestPage> {
  const page = options.page ?? 1;
  const perPage = options.perPage ?? 20;
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
  });
  if (options.status) {
    params.append("status", options.status.toLowerCase());
  }

  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/membership-requests?${params.toString()}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  if (!data || typeof data !== "object") {
    throw new CircleServiceError(
      "The server returned incomplete membership requests."
    );
  }

  const body = data as Record<string, unknown>;
  const rawList = Array.isArray(body.requests)
    ? body.requests
    : Array.isArray(data)
      ? data
      : null;

  if (!rawList) {
    throw new CircleServiceError(
      "The server returned incomplete membership requests."
    );
  }

  const requests: CircleMembershipRequest[] = [];
  for (const entry of rawList) {
    const normalized = normalizeMembershipRequest(entry, circleId);
    if (!normalized) {
      throw new CircleServiceError(
        "The server returned an invalid membership request record."
      );
    }
    requests.push(normalized);
  }

  const resolvedPage = typeof body.page === "number" ? body.page : page;
  const resolvedPerPage =
    typeof body.per_page === "number" ? body.per_page : perPage;
  const total = typeof body.total === "number" ? body.total : undefined;
  const hasMore =
    typeof body.has_more === "boolean"
      ? body.has_more
      : total !== undefined
        ? resolvedPage * resolvedPerPage < total
        : requests.length === resolvedPerPage;

  return {
    requests,
    page: resolvedPage,
    per_page: resolvedPerPage,
    has_more: hasMore,
    total,
  };
}

export async function reviewCircleMembershipRequest(
  circleId: string,
  requestId: string,
  approve: boolean,
  reason?: string
): Promise<CircleMembershipRequest> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/members/requests/${encodeURIComponent(requestId)}/review`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        approve,
        reason: reason && reason.trim().length > 0 ? reason.trim() : null,
      }),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  const normalized = normalizeMembershipRequest(data, circleId);
  if (!normalized) {
    throw new CircleServiceError(
      "The server did not confirm the membership review decision."
    );
  }
  return normalized;
}

// ── #1179 & #1180: Circle Payout Request & Payout History ────────────────────

const VALID_PAYOUT_METHODS = new Set<string>([
  "STELLAR_WALLET",
  "BANK_TRANSFER",
  "MOBILE_MONEY",
]);

const VALID_PAYOUT_STATUSES = new Set<string>([
  "PENDING",
  "APPROVED",
  "REJECTED",
  "COMPLETED",
  "FAILED",
]);

const VALID_APPROVAL_STATUSES = new Set<string>([
  "PENDING",
  "APPROVED",
  "REJECTED",
]);

function normalizePayoutMethod(value: unknown): CirclePayoutMethod {
  if (typeof value === "string") {
    const upper = value.trim().toUpperCase();
    if (VALID_PAYOUT_METHODS.has(upper)) {
      return upper as CirclePayoutMethod;
    }
  }
  return "STELLAR_WALLET";
}

function normalizePayoutStatus(value: unknown): CirclePayoutStatus | null {
  if (typeof value !== "string") return null;
  const upper = value.trim().toUpperCase();
  if (upper === "EXECUTED" || upper === "VERIFIED") return "COMPLETED";
  return VALID_PAYOUT_STATUSES.has(upper) ? (upper as CirclePayoutStatus) : null;
}

function normalizeApprovalStatus(
  value: unknown,
  fallbackPayoutStatus: CirclePayoutStatus
): CirclePayoutApprovalStatus {
  if (typeof value === "string") {
    const upper = value.trim().toUpperCase();
    if (VALID_APPROVAL_STATUSES.has(upper)) {
      return upper as CirclePayoutApprovalStatus;
    }
  }
  if (fallbackPayoutStatus === "REJECTED") return "REJECTED";
  if (
    fallbackPayoutStatus === "APPROVED" ||
    fallbackPayoutStatus === "COMPLETED"
  ) {
    return "APPROVED";
  }
  return "PENDING";
}

function normalizePayoutRecord(
  value: unknown,
  fallbackCircleId: string,
  fallbackInput?: Partial<CirclePayoutRequestPayload>
): CirclePayoutRecord | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;

  const rawRequestId =
    typeof raw.request_id === "number" || typeof raw.request_id === "string"
      ? raw.request_id
      : typeof raw.id === "string"
        ? raw.id
        : null;
  const id =
    typeof raw.id === "string"
      ? raw.id
      : rawRequestId !== null
        ? String(rawRequestId)
        : null;

  const payoutStatus =
    raw.is_executed === true
      ? "COMPLETED"
      : normalizePayoutStatus(raw.payout_status) ??
        normalizePayoutStatus(raw.status);

  if (!id || rawRequestId === null || !payoutStatus) return null;

  const recipient =
    typeof raw.recipient === "string"
      ? raw.recipient
      : typeof raw.to_address === "string"
        ? raw.to_address
        : typeof raw.to === "string"
          ? raw.to
          : fallbackInput?.destination_wallet ?? "";

  const amount =
    typeof raw.amount === "string"
      ? raw.amount
      : typeof raw.amount === "number"
        ? String(raw.amount)
        : fallbackInput?.amount ?? "";

  if (!recipient || !amount) return null;

  const approvers = Array.isArray(raw.approvers)
    ? raw.approvers.filter((item): item is string => typeof item === "string")
    : [];

  return {
    id,
    request_id: rawRequestId,
    circle_id:
      typeof raw.circle_id === "string" ? raw.circle_id : fallbackCircleId,
    recipient,
    recipient_username:
      typeof raw.recipient_username === "string" ? raw.recipient_username : null,
    requester:
      typeof raw.requester === "string"
        ? raw.requester
        : typeof raw.requester_address === "string"
          ? raw.requester_address
          : null,
    amount,
    currency:
      typeof raw.currency === "string"
        ? raw.currency
        : typeof raw.asset === "string"
          ? raw.asset
          : fallbackInput?.asset ?? "NGN",
    payout_method: raw.payout_method
      ? normalizePayoutMethod(raw.payout_method)
      : fallbackInput?.payout_method,
    purpose:
      typeof raw.purpose === "string"
        ? raw.purpose
        : fallbackInput?.purpose ?? null,
    description:
      typeof raw.description === "string"
        ? raw.description
        : fallbackInput?.description ?? null,
    transaction_reference:
      typeof raw.transaction_reference === "string"
        ? raw.transaction_reference
        : typeof raw.tx_hash === "string"
          ? raw.tx_hash
          : null,
    approval_status: normalizeApprovalStatus(raw.approval_status, payoutStatus),
    payout_status: payoutStatus,
    current_approvals:
      typeof raw.current_approvals === "number"
        ? raw.current_approvals
        : approvers.length,
    required_threshold:
      typeof raw.required_threshold === "number"
        ? raw.required_threshold
        : typeof raw.threshold_at_creation === "number"
          ? raw.threshold_at_creation
          : 1,
    approvers,
    created_at:
      typeof raw.created_at === "string"
        ? raw.created_at
        : new Date().toISOString(),
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : null,
    executed_at: typeof raw.executed_at === "string" ? raw.executed_at : null,
  };
}

function deriveEligibilityFromCircleDetail(
  circleId: string,
  detail: Record<string, unknown>
): CirclePayoutEligibility | null {
  if (
    typeof detail.caller_is_member !== "boolean" ||
    typeof detail.balance !== "string" ||
    typeof detail.reserved !== "string"
  ) {
    return null;
  }

  try {
    const balanceStroops = BigInt(detail.balance);
    const reservedStroops = BigInt(detail.reserved);
    const availableStroops =
      balanceStroops > reservedStroops ? balanceStroops - reservedStroops : 0n;
    const maxPayoutStroops =
      typeof detail.max_payout === "string" && /^\d+$/.test(detail.max_payout)
        ? BigInt(detail.max_payout)
        : 0n;
    const token = typeof detail.token === "string" ? detail.token : "XLM";
    const threshold =
      typeof detail.threshold === "number" && detail.threshold > 0
        ? detail.threshold
        : 1;

    return {
      circle_id: typeof detail.id === "string" ? detail.id : circleId,
      can_request_payout: detail.caller_is_member,
      unavailable_reason: detail.caller_is_member
        ? null
        : "Only circle members can request payouts.",
      available_balance: formatStroopsToDecimal(availableStroops),
      reserved_balance: formatStroopsToDecimal(reservedStroops),
      min_payout: null,
      max_payout:
        maxPayoutStroops > 0n
          ? formatStroopsToDecimal(maxPayoutStroops)
          : null,
      currency: token === "native" ? "XLM" : "USDC",
      asset: token,
      required_threshold: threshold,
      allowed_methods: ["STELLAR_WALLET"],
      withdrawal_permissions: `Circle member request with ${threshold}-of-N approver confirmation`,
    };
  } catch {
    return null;
  }
}

export async function fetchPayoutEligibility(
  circleId: string
): Promise<CirclePayoutEligibility> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/payout-eligibility`
  );

  // Fall back to the canonical GET /api/circles/:id detail endpoint when the
  // dedicated /payout-eligibility route is not exposed by the backend.
  if (response.status === 404) {
    const detailResponse = await apiFetch(
      `${API_BASE}/api/circles/${encodeURIComponent(circleId)}`
    );
    if (!detailResponse.ok) {
      throw new CircleServiceError(
        await getErrorMessage(detailResponse),
        detailResponse.status
      );
    }
    let detailData: unknown;
    try {
      detailData = await detailResponse.json();
    } catch {
      throw new CircleServiceError("The server returned an invalid response.");
    }
    const derived =
      detailData && typeof detailData === "object"
        ? deriveEligibilityFromCircleDetail(
            circleId,
            detailData as Record<string, unknown>
          )
        : null;
    if (!derived) {
      throw new CircleServiceError(
        "The server returned incomplete payout eligibility details."
      );
    }
    return derived;
  }

  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  if (!data || typeof data !== "object") {
    throw new CircleServiceError(
      "The server returned incomplete payout eligibility details."
    );
  }

  const raw = data as Record<string, unknown>;
  if (
    typeof raw.can_request_payout !== "boolean" ||
    typeof raw.available_balance !== "string" ||
    typeof raw.currency !== "string"
  ) {
    throw new CircleServiceError(
      "The server returned incomplete payout eligibility details."
    );
  }

  const methods = Array.isArray(raw.allowed_methods)
    ? raw.allowed_methods
        .filter((m): m is string => typeof m === "string")
        .map((m) => normalizePayoutMethod(m))
    : (["STELLAR_WALLET"] as CirclePayoutMethod[]);

  return {
    circle_id: typeof raw.circle_id === "string" ? raw.circle_id : circleId,
    can_request_payout: raw.can_request_payout,
    unavailable_reason:
      typeof raw.unavailable_reason === "string" ? raw.unavailable_reason : null,
    available_balance: raw.available_balance,
    reserved_balance:
      typeof raw.reserved_balance === "string" ? raw.reserved_balance : "0",
    min_payout: typeof raw.min_payout === "string" ? raw.min_payout : null,
    max_payout: typeof raw.max_payout === "string" ? raw.max_payout : null,
    currency: raw.currency,
    asset: typeof raw.asset === "string" ? raw.asset : raw.currency,
    required_threshold:
      typeof raw.required_threshold === "number" && raw.required_threshold > 0
        ? raw.required_threshold
        : 1,
    allowed_methods:
      methods.length > 0 ? Array.from(new Set(methods)) : ["STELLAR_WALLET"],
    withdrawal_permissions:
      typeof raw.withdrawal_permissions === "string"
        ? raw.withdrawal_permissions
        : "Authorized circle members only",
  };
}

export async function submitCirclePayoutRequest(
  circleId: string,
  payload: CirclePayoutRequestPayload
): Promise<CirclePayoutRecord> {
  // Backend POST /api/circles/:id/payout parses `amount` as i64 stroops
  // (1 asset unit = 10^7 stroops, max 2^63 - 1).
  const stroops = parseDecimalToStroops(payload.amount);
  if (stroops === null || stroops <= 0n) {
    throw new CircleServiceError(
      "Amount must be a positive number with at most 7 decimal places."
    );
  }

  const normalizedPayload = {
    to: payload.destination_wallet.trim(),
    destination_wallet: payload.destination_wallet.trim(),
    amount: stroops.toString(),
    display_amount: payload.amount.trim(),
    asset: payload.asset ?? "XLM",
    purpose: payload.purpose.trim(),
    description: payload.description.trim(),
    payout_method: payload.payout_method,
  };

  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/payout`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(normalizedPayload),
    }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  const record = normalizePayoutRecord(data, circleId, payload);
  if (!record) {
    throw new CircleServiceError(
      "The server did not return a valid payout request confirmation."
    );
  }
  return record;
}

export async function fetchCirclePayoutStatus(
  circleId: string,
  requestId: string | number,
  fallback?: Partial<CirclePayoutRequestPayload>
): Promise<CirclePayoutRecord> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/payout/${encodeURIComponent(String(requestId))}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  const record = normalizePayoutRecord(data, circleId, {
    destination_wallet: fallback?.destination_wallet ?? "unknown",
    amount: fallback?.amount ?? "0",
    ...fallback,
  });
  if (!record) {
    throw new CircleServiceError(
      "The server returned an invalid payout status response."
    );
  }
  return record;
}

export async function fetchCirclePayoutHistory(
  circleId: string,
  options: {
    status?: CirclePayoutStatus;
    page?: number;
    perPage?: number;
  } = {}
): Promise<CirclePayoutHistoryPage> {
  const page = options.page ?? 1;
  const perPage = options.perPage ?? 20;
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
  });
  if (options.status) {
    params.append("status", options.status.toLowerCase());
  }

  const response = await apiFetch(
    `${API_BASE}/api/circles/${encodeURIComponent(circleId)}/payouts?${params.toString()}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  if (!data || typeof data !== "object") {
    throw new CircleServiceError(
      "The server returned incomplete payout history."
    );
  }

  const body = data as Record<string, unknown>;
  const rawList = Array.isArray(body.payouts)
    ? body.payouts
    : Array.isArray(data)
      ? data
      : null;

  if (!rawList) {
    throw new CircleServiceError(
      "The server returned incomplete payout history."
    );
  }

  const payouts: CirclePayoutRecord[] = [];
  for (const item of rawList) {
    const normalized = normalizePayoutRecord(item, circleId);
    if (!normalized) {
      throw new CircleServiceError(
        "The server returned an invalid payout history record."
      );
    }
    payouts.push(normalized);
  }

  const resolvedPage = typeof body.page === "number" ? body.page : page;
  const resolvedPerPage =
    typeof body.per_page === "number" ? body.per_page : perPage;
  const total = typeof body.total === "number" ? body.total : undefined;
  const hasMore =
    typeof body.has_more === "boolean"
      ? body.has_more
      : total !== undefined
        ? resolvedPage * resolvedPerPage < total
        : payouts.length === resolvedPerPage;

  return {
    payouts,
    page: resolvedPage,
    per_page: resolvedPerPage,
    has_more: hasMore,
    total,
  };
}

// ── #1181: Circle Notification Center ────────────────────────────────────────

const VALID_NOTIFICATION_TYPES = new Set<string>([
  "invitation",
  "new_member",
  "membership_change",
  "contribution",
  "contribution_reminder",
  "comment",
  "reaction",
  "goal_completed",
  "payout_request",
  "payout_approval",
  "rule_change",
  "announcement",
]);

function normalizeCircleNotification(value: unknown): CircleNotification | null {
  if (!value || typeof value !== "object") return null;
  const raw = value as Record<string, unknown>;

  if (
    typeof raw.id !== "string" ||
    typeof raw.notification_type !== "string" ||
    typeof raw.title !== "string" ||
    typeof raw.body !== "string" ||
    typeof raw.is_read !== "boolean" ||
    typeof raw.created_at !== "string"
  ) {
    return null;
  }

  const normalizedType = raw.notification_type.trim().toLowerCase();
  if (!VALID_NOTIFICATION_TYPES.has(normalizedType)) {
    return null;
  }

  return {
    id: raw.id,
    circle_id: typeof raw.circle_id === "string" ? raw.circle_id : null,
    notification_type: normalizedType as CircleNotificationType,
    title: raw.title,
    body: raw.body,
    metadata:
      raw.metadata && typeof raw.metadata === "object"
        ? (raw.metadata as Record<string, unknown>)
        : {},
    is_read: raw.is_read,
    created_at: raw.created_at,
  };
}

export async function fetchCircleNotifications(
  options: {
    page?: number;
    perPage?: number;
    unreadOnly?: boolean;
  } = {}
): Promise<CircleNotificationPage> {
  const page = options.page ?? 1;
  const perPage = options.perPage ?? 20;
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
  });
  if (options.unreadOnly) {
    params.append("unread_only", "true");
  }

  const response = await apiFetch(
    `${API_BASE}/api/circles/notifications?${params.toString()}`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  if (!data || typeof data !== "object") {
    throw new CircleServiceError(
      "The server returned incomplete notification data."
    );
  }

  const body = data as Record<string, unknown>;
  if (!Array.isArray(body.notifications)) {
    throw new CircleServiceError(
      "The server returned incomplete notification data."
    );
  }

  const notifications: CircleNotification[] = [];
  for (const entry of body.notifications) {
    const normalized = normalizeCircleNotification(entry);
    if (!normalized) {
      throw new CircleServiceError(
        "The server returned an invalid notification item."
      );
    }
    notifications.push(normalized);
  }

  const resolvedPage = typeof body.page === "number" ? body.page : page;
  const resolvedPerPage =
    typeof body.per_page === "number" ? body.per_page : perPage;
  const hasMore =
    typeof body.has_more === "boolean"
      ? body.has_more
      : notifications.length === resolvedPerPage;

  return {
    notifications,
    page: resolvedPage,
    per_page: resolvedPerPage,
    has_more: hasMore,
    unread_count:
      typeof body.unread_count === "number" ? body.unread_count : undefined,
  };
}

export async function fetchCircleUnreadNotificationCount(): Promise<number> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/notifications/unread-count`
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new CircleServiceError("The server returned an invalid response.");
  }

  if (
    !data ||
    typeof data !== "object" ||
    typeof (data as Record<string, unknown>).unread_count !== "number"
  ) {
    throw new CircleServiceError(
      "The server returned an invalid unread count."
    );
  }
  return (data as { unread_count: number }).unread_count;
}

export async function markCircleNotificationRead(
  notificationId: string
): Promise<void> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/notifications/${encodeURIComponent(notificationId)}/read`,
    { method: "POST" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }
}

export async function markAllCircleNotificationsRead(): Promise<number> {
  const response = await apiFetch(
    `${API_BASE}/api/circles/notifications/read-all`,
    { method: "POST" }
  );
  if (!response.ok) {
    throw new CircleServiceError(
      await getErrorMessage(response),
      response.status
    );
  }

  if (response.status === 204) return 0;

  let data: unknown;
  try {
    data = await response.json();
  } catch {
    return 0;
  }

  if (
    data &&
    typeof data === "object" &&
    typeof (data as Record<string, unknown>).updated === "number"
  ) {
    return (data as { updated: number }).updated;
  }
  return 0;
}
