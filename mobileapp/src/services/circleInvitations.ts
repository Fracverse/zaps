/**
 * circleInvitations.ts
 *
 * Client for the circle invitation endpoints (all under /api/circles):
 *
 *   GET  /users/search?circle_id=&q=      find Zaps users to invite
 *   POST /:id/invitations                 {invitee} direct invite, {} link invite
 *   GET  /:id/invitations?status=         invitation status list
 *
 * Search matches usernames and Stellar addresses, plus verified email and
 * phone identifiers (exact match; the backend stores them hashed and never
 * returns them). Direct invitations are addressed by the Stellar address that
 * the search returns.
 */

import { circleRequest } from "./circleRequest";
import type {
  CircleInvitationPage,
  CreatedCircleInvitation,
  InvitableUserPage,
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
