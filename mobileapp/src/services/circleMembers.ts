/**
 * circleMembers.ts
 *
 * Client for the circle member list:
 *
 *   GET /api/circles/:id/members?page=&per_page=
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
 */

import { circleRequest } from "./circleRequest";
import type {
  CircleMember,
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
