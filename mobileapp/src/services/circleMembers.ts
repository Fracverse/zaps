/**
 * circleMembers.ts
 *
 * Client for the circle member list:
 *
 *   GET /api/circles/:id/members?page=&per_page=
 *   GET /api/circles/:id/members/:address                 (member profile)
 *   GET /api/circles/:id/contributions?member=&per_page=  (member activity)
 *
 * Only circle members may call it (others get 403 `not_member`). The wire
 * shape is normalised here so screens never see partial or private data:
 * unknown roles become "member", unknown contribution states are dropped, and
 * `total_contributed` is never passed on.
 *
 * Backend gaps (see CircleMember): the endpoint does not yet return
 * username / display_name / avatar_url, role, contribution_status or
 * pagination (`page`, `per_page`, `total`). Until it does the list shows a
 * short address, the "member" role and a single page.
 *
 * `GET /members/:address` does not exist yet either (the path only accepts
 * DELETE), so a profile request currently ends in the "unavailable" state.
 * Contribution activity uses the existing contributions history endpoint,
 * which already limits what each viewer may see.
 */

import { circleRequest, CircleRequestError } from "./circleRequest";
import type {
  CircleMember,
  CircleMemberContribution,
  CircleMemberProfile,
  CircleMemberProfileResult,
  CircleMembersPage,
  CircleMemberRole,
  MemberContributionStatus,
} from "../types/circleMember";

export const MEMBERS_PAGE_SIZE = 20;

type Raw = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value : null;
}

export function normalizeMemberRole(value: unknown): CircleMemberRole {
  const role = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (role === "owner" || role === "admin" || role === "administrator") {
    return "admin";
  }
  return role === "moderator" ? "moderator" : "member";
}

export function normalizeContributionStatus(
  value: unknown
): MemberContributionStatus | null {
  const status = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (["up_to_date", "paid", "confirmed", "current"].includes(status)) {
    return "up_to_date";
  }
  if (["due", "pending"].includes(status)) return "due";
  if (["overdue", "late"].includes(status)) return "overdue";
  return null;
}

/** Returns null for a row that has no usable address. */
export function normalizeCircleMember(raw: unknown): CircleMember | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as Raw;
  const address = text(row.address);
  if (!address) return null;
  return {
    address,
    username: text(row.username),
    display_name: text(row.display_name),
    avatar_url: text(row.avatar_url),
    role: normalizeMemberRole(row.role),
    contribution_status: normalizeContributionStatus(row.contribution_status),
    joined_at: text(row.joined_at),
  };
}

export async function fetchCircleMembers(
  circleId: string,
  options: { page?: number; perPage?: number } = {}
): Promise<CircleMembersPage> {
  const page = options.page ?? 1;
  const perPage = options.perPage ?? MEMBERS_PAGE_SIZE;
  const params = new URLSearchParams({
    page: String(page),
    per_page: String(perPage),
  });
  const body = await circleRequest<{ members?: unknown[]; total?: unknown }>(
    `/api/circles/${encodeURIComponent(circleId)}/members?${params.toString()}`
  );

  const members = (body?.members ?? [])
    .map(normalizeCircleMember)
    .filter((member): member is CircleMember => member !== null);
  const total = typeof body?.total === "number" ? body.total : null;

  return {
    members,
    total,
    page,
    per_page: perPage,
    // Without a reported total there is no safe way to know more exist.
    has_more: total !== null && page * perPage < total,
  };
}

/** Statuses that mean "this profile is not available to you". */
const UNAVAILABLE_STATUSES = [403, 404, 405, 410];

/**
 * Load one member's profile. A refused, missing or removed profile resolves to
 * `{ available: false }` so the screen can show a calm "unavailable" state;
 * network and server failures still throw so they can be retried.
 */
export async function fetchCircleMemberProfile(
  circleId: string,
  address: string
): Promise<CircleMemberProfileResult> {
  try {
    const body = await circleRequest<Raw & { member?: unknown }>(
      `/api/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(address)}`
    );
    if (body?.available === false) return { available: false };
    const member = normalizeCircleMember(body?.member ?? body);
    if (!member) return { available: false };
    const profile: CircleMemberProfile = {
      address: member.address,
      username: member.username,
      display_name: member.display_name,
      avatar_url: member.avatar_url,
      role: member.role,
      contribution_status: member.contribution_status,
      joined_at: member.joined_at,
    };
    return { available: true, profile };
  } catch (error) {
    if (
      error instanceof CircleRequestError &&
      UNAVAILABLE_STATUSES.includes(error.statusCode)
    ) {
      return { available: false };
    }
    throw error;
  }
}

/**
 * The member's most recent contributions that the backend lets this viewer
 * see. Only display fields are kept: transaction hashes, destinations,
 * references and failure details are dropped.
 */
export async function fetchMemberContributions(
  circleId: string,
  address: string,
  limit = 5
): Promise<CircleMemberContribution[]> {
  const params = new URLSearchParams({
    member: address,
    per_page: String(limit),
  });
  const body = await circleRequest<{ contributions?: unknown[] }>(
    `/api/circles/${encodeURIComponent(circleId)}/contributions?${params.toString()}`
  );
  const items: CircleMemberContribution[] = [];
  for (const raw of body?.contributions ?? []) {
    if (!raw || typeof raw !== "object") continue;
    const row = raw as Raw;
    const id = text(row.id);
    const amount = text(row.amount);
    const createdAt = text(row.created_at);
    if (!id || !amount || !createdAt) continue;
    items.push({
      id,
      amount,
      asset: text(row.asset),
      status: text(row.status) ?? "unknown",
      is_late: row.is_late === true,
      created_at: createdAt,
    });
  }
  return items;
}
