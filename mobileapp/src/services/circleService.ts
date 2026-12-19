import { apiFetch } from "./api";
import type {
  CircleAdminOverview,
  CircleAnnouncement,
  CircleContributionRules,
  CirclePreview,
  CircleSettingsUpdate,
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
