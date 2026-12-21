/**
 * circleService.ts
 *
 * Typed API service for Zaps Circles:
 * - Transaction details (contributions & payouts) + retries
 * - Activity feed filtering with cursor/page pagination
 * - Circle announcements CRUD (Issue #1189) with RBAC checks and notification hooks
 */

import { clearSessionToken, getSessionToken } from "./api";
import {
  enqueueCircleAnnouncementNotification,
  getStoredNotificationPreference,
  shouldNotifyCircleAnnouncement,
} from "./notificationService";
import {
  ActivityFeedFilter,
  ActivityFeedPage,
  ActivityFeedQueryParams,
  CircleActorContext,
  CircleAnnouncement,
  CircleNotificationPreferences,
  CirclePolicy,
  CircleSummary,
  CircleTransaction,
  CreateAnnouncementInput,
  DEFAULT_CIRCLE_POLICY,
  UpdateAnnouncementInput,
} from "../types/circle";
import {
  canCreateAnnouncement,
  canDeleteAnnouncement,
  canEditAnnouncement,
  CirclePermissionError,
} from "../utils/circlePermissions";

const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "https://api.zaps.app";
const DEFAULT_FEED_LIMIT = 20;

export class CircleApiError extends Error {
  statusCode?: number;

  constructor(message: string, statusCode?: number) {
    super(message);
    this.name = "CircleApiError";
    this.statusCode = statusCode;
  }
}

async function authenticatedFetch(
  path: string,
  init?: RequestInit
): Promise<Response> {
  const token = await getSessionToken();
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((init?.headers as Record<string, string>) ?? {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };

  const response = await fetch(`${API_BASE}${path}`, {
    ...init,
    headers,
  });

  if (response.status === 401) {
    await clearSessionToken();
  }

  return response;
}

async function parseErrorMessage(
  response: Response,
  fallback: string
): Promise<string> {
  try {
    const data = (await response.json()) as {
      error?: string;
      message?: string;
    };
    return data.error || data.message || fallback;
  } catch {
    return fallback;
  }
}

// ── Activity Feed Query Serialization ─────────────────────────────────────────

export function buildActivityFeedQueryParams(
  params: ActivityFeedQueryParams
): URLSearchParams {
  const search = new URLSearchParams();
  const uniqueTypes: ActivityFeedFilter[] = Array.from(new Set(params.types));

  if (uniqueTypes.length > 0) {
    search.set("types", uniqueTypes.join(","));
  }

  if (params.cursor) {
    search.set("cursor", params.cursor);
  }

  if (typeof params.page === "number" && params.page >= 1) {
    search.set("page", String(params.page));
  }

  search.set("limit", String(params.limit ?? DEFAULT_FEED_LIMIT));
  return search;
}

// ── Circle Summary ────────────────────────────────────────────────────────────

export async function fetchCircleSummary(
  circleId: string
): Promise<CircleSummary> {
  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(circleId)}`
  );
  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Unable to load circle details"),
      response.status
    );
  }
  return (await response.json()) as CircleSummary;
}

// ── Circle Transaction Details (Contributions & Payouts) ──────────────────────

export async function fetchCircleTransaction(
  circleId: string,
  transactionId: string
): Promise<CircleTransaction> {
  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(circleId)}/transactions/${encodeURIComponent(transactionId)}`
  );
  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Unable to load transaction details"),
      response.status
    );
  }
  return (await response.json()) as CircleTransaction;
}

export async function retryCircleTransaction(
  circleId: string,
  transactionId: string
): Promise<CircleTransaction> {
  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(circleId)}/transactions/${encodeURIComponent(transactionId)}/retry`,
    { method: "POST" }
  );
  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Could not retry transaction"),
      response.status
    );
  }
  return (await response.json()) as CircleTransaction;
}

// ── Circle Activity Feed ──────────────────────────────────────────────────────

export async function fetchCircleActivityFeed(
  circleId: string,
  params: ActivityFeedQueryParams
): Promise<ActivityFeedPage> {
  const query = buildActivityFeedQueryParams(params).toString();
  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(circleId)}/activity?${query}`
  );
  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Unable to load circle activity"),
      response.status
    );
  }
  return (await response.json()) as ActivityFeedPage;
}

// ── Circle Announcements (Issue #1189) ────────────────────────────────────────

export async function fetchCircleAnnouncements(
  circleId: string
): Promise<CircleAnnouncement[]> {
  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(circleId)}/announcements`
  );
  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Unable to load announcements"),
      response.status
    );
  }
  const data = (await response.json()) as
    | CircleAnnouncement[]
    | { items: CircleAnnouncement[] };
  return Array.isArray(data) ? data : data.items;
}

export interface CreateAnnouncementContext {
  circleId: string;
  circleName?: string;
  actor: CircleActorContext;
  policy?: CirclePolicy;
  notificationPreferences?: CircleNotificationPreferences;
  /** Optional override for user-level push preference. */
  userNotificationsEnabled?: boolean;
}

export async function dispatchAnnouncementNotification(options: {
  circleId: string;
  circleName?: string;
  announcement: CircleAnnouncement;
  circleNotificationsEnabled: boolean;
  userNotificationsEnabled?: boolean;
  notifyRequested: boolean;
}): Promise<{ queued: boolean; reason?: string }> {
  const userEnabled =
    options.userNotificationsEnabled !== undefined
      ? options.userNotificationsEnabled
      : await getStoredNotificationPreference();

  const eligibility = shouldNotifyCircleAnnouncement({
    userEnabled,
    circleEnabled: options.circleNotificationsEnabled,
    notifyRequested: options.notifyRequested,
  });

  if (!eligibility.allowed) {
    return { queued: false, reason: eligibility.reason };
  }

  // Enqueue backend fan-out notification job (non-fatal if unavailable locally).
  await authenticatedFetch(
    `/api/circles/${encodeURIComponent(options.circleId)}/announcements/${encodeURIComponent(options.announcement.id)}/notify`,
    {
      method: "POST",
      body: JSON.stringify({
        announcementId: options.announcement.id,
        title: options.announcement.title,
      }),
    }
  ).catch(() => {});

  // Deliver immediate local notification for the publishing device/preview
  // when notification preferences permit.
  return enqueueCircleAnnouncementNotification({
    circleId: options.circleId,
    circleName: options.circleName,
    announcementId: options.announcement.id,
    title: options.announcement.title,
    body: options.announcement.body,
    authorName: options.announcement.author.displayName,
    userNotificationsEnabled: userEnabled,
    circleNotificationsEnabled: options.circleNotificationsEnabled,
    notifyRequested: options.notifyRequested,
  });
}

export async function createCircleAnnouncement(
  context: CreateAnnouncementContext,
  input: CreateAnnouncementInput
): Promise<CircleAnnouncement> {
  const policy = context.policy ?? DEFAULT_CIRCLE_POLICY;
  if (!canCreateAnnouncement(context.actor.role, policy)) {
    throw new CirclePermissionError(
      "You do not have permission to publish announcements in this circle."
    );
  }

  const title = input.title.trim();
  const body = input.body.trim();
  if (!title || !body) {
    throw new CircleApiError("Announcement title and message are required.");
  }

  const shouldNotify = input.notifyMembers !== false;
  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(context.circleId)}/announcements`,
    {
      method: "POST",
      body: JSON.stringify({
        title,
        body,
        isPinned: Boolean(input.isPinned),
        notifyMembers: shouldNotify,
      }),
    }
  );

  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Failed to publish announcement"),
      response.status
    );
  }

  const created = (await response.json()) as CircleAnnouncement;

  const notifyResult = await dispatchAnnouncementNotification({
    circleId: context.circleId,
    circleName: context.circleName,
    announcement: created,
    circleNotificationsEnabled:
      context.notificationPreferences?.circleAnnouncementsEnabled !== false,
    userNotificationsEnabled: context.userNotificationsEnabled,
    notifyRequested: shouldNotify,
  });

  return {
    ...created,
    notificationStatus: notifyResult.queued ? "sent" : "skipped",
  };
}

export interface MutateAnnouncementContext {
  circleId: string;
  actor: CircleActorContext;
  existing: CircleAnnouncement;
  policy?: CirclePolicy;
}

export async function updateCircleAnnouncement(
  context: MutateAnnouncementContext,
  input: UpdateAnnouncementInput
): Promise<CircleAnnouncement> {
  const policy = context.policy ?? DEFAULT_CIRCLE_POLICY;
  if (
    !canEditAnnouncement(
      context.actor.role,
      context.actor.userId,
      context.existing,
      policy
    )
  ) {
    throw new CirclePermissionError(
      "You do not have permission to edit this announcement."
    );
  }

  const title = input.title.trim();
  const body = input.body.trim();
  if (!title || !body) {
    throw new CircleApiError("Announcement title and message are required.");
  }

  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(context.circleId)}/announcements/${encodeURIComponent(context.existing.id)}`,
    {
      method: "PATCH",
      body: JSON.stringify({
        title,
        body,
        isPinned: input.isPinned,
      }),
    }
  );

  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Failed to update announcement"),
      response.status
    );
  }

  return (await response.json()) as CircleAnnouncement;
}

export async function deleteCircleAnnouncement(
  context: MutateAnnouncementContext
): Promise<void> {
  const policy = context.policy ?? DEFAULT_CIRCLE_POLICY;
  if (
    !canDeleteAnnouncement(
      context.actor.role,
      context.actor.userId,
      context.existing,
      policy
    )
  ) {
    throw new CirclePermissionError(
      "You do not have permission to remove this announcement."
    );
  }

  const response = await authenticatedFetch(
    `/api/circles/${encodeURIComponent(context.circleId)}/announcements/${encodeURIComponent(context.existing.id)}`,
    {
      method: "DELETE",
    }
  );

  if (!response.ok) {
    throw new CircleApiError(
      await parseErrorMessage(response, "Failed to remove announcement"),
      response.status
    );
  }
}
