/**
 * circleInvitations.ts
 *
 * Client for the circle invitation endpoints (all under /api/circles):
 *
 *   GET  /users/search?circle_id=&q=      find Zaps users to invite
 *   POST /:id/invitations                 {invitee} direct invite, {} link invite
 *   GET  /:id/invitations?status=         invitation status list
 *   GET  /invitations/mine                the caller's pending invitations
 *   POST /invitations/:id/accept|decline  respond to a direct invitation
 *   POST /invitations/redeem              {token} accept a link invitation
 *   GET  /:id                             circle details for an invitation card
 *
 * Search matches usernames and Stellar addresses, plus verified email and
 * phone identifiers (exact match; the backend stores them hashed and never
 * returns them). Direct invitations are addressed by the Stellar address that
 * the search returns.
 */

import { circleRequest } from "./circleRequest";
import type {
  CircleInvitation,
  CircleInvitationPage,
  CreatedCircleInvitation,
  InvitableUserPage,
  InvitationCircleInfo,
  InvitationResponseOutcome,
  InvitationStatus,
} from "../types/circleInvitation";

const DEFAULT_PER_PAGE = 20;

function enc(value: string): string {
  return encodeURIComponent(value);
}

export function searchInvitableUsers(
  circleId: string,
  query: string,
  page = 1,
  perPage = DEFAULT_PER_PAGE
): Promise<InvitableUserPage> {
  const params = new URLSearchParams({
    circle_id: circleId,
    q: query,
    page: String(page),
    per_page: String(perPage),
  });
  return circleRequest<InvitableUserPage>(
    `/api/circles/users/search?${params.toString()}`
  );
}

/** Invite one Zaps user (by the address returned from search). */
export function inviteCircleUser(
  circleId: string,
  inviteeAddress: string
): Promise<CreatedCircleInvitation> {
  return circleRequest<CreatedCircleInvitation>(
    `/api/circles/${enc(circleId)}/invitations`,
    { method: "POST", body: JSON.stringify({ invitee: inviteeAddress }) }
  );
}

/** Create a shareable invitation link (an invitation with no invitee). */
export function createCircleInviteLink(
  circleId: string
): Promise<CreatedCircleInvitation> {
  return circleRequest<CreatedCircleInvitation>(
    `/api/circles/${enc(circleId)}/invitations`,
    { method: "POST", body: JSON.stringify({}) }
  );
}

export function fetchCircleInvitations(
  circleId: string,
  options: { status?: InvitationStatus; page?: number; perPage?: number } = {}
): Promise<CircleInvitationPage> {
  const params = new URLSearchParams({
    page: String(options.page ?? 1),
    per_page: String(options.perPage ?? 50),
  });
  if (options.status) params.set("status", options.status);
  return circleRequest<CircleInvitationPage>(
    `/api/circles/${enc(circleId)}/invitations?${params.toString()}`
  );
}

export async function fetchMyInvitations(): Promise<CircleInvitation[]> {
  const body = await circleRequest<{ invitations: CircleInvitation[] }>(
    "/api/circles/invitations/mine"
  );
  return body.invitations;
}

export function acceptInvitation(
  invitationId: string
): Promise<InvitationResponseOutcome> {
  return circleRequest<InvitationResponseOutcome>(
    `/api/circles/invitations/${enc(invitationId)}/accept`,
    { method: "POST" }
  );
}

export function declineInvitation(
  invitationId: string
): Promise<InvitationResponseOutcome> {
  return circleRequest<InvitationResponseOutcome>(
    `/api/circles/invitations/${enc(invitationId)}/decline`,
    { method: "POST" }
  );
}

/** Accept a shareable-link invitation. The token travels in the body. */
export function redeemInvitationLink(
  token: string
): Promise<InvitationResponseOutcome> {
  return circleRequest<InvitationResponseOutcome>(
    "/api/circles/invitations/redeem",
    { method: "POST", body: JSON.stringify({ token }) }
  );
}

/**
 * Circle details for an invitation card. Private circles answer 403 to
 * people who are not members yet, so callers must treat a failure as
 * "details unavailable" rather than an error.
 */
export async function fetchInvitationCircle(
  circleId: string
): Promise<InvitationCircleInfo> {
  const body = await circleRequest<{
    id: string;
    name: string;
    description?: string | null;
    visibility: string;
    member_count: number;
    caller_is_member: boolean;
  }>(`/api/circles/${enc(circleId)}`);
  return {
    id: body.id,
    name: body.name,
    description: body.description ?? null,
    visibility: body.visibility,
    member_count: body.member_count,
    caller_is_member: body.caller_is_member,
  };
}
