/**
 * Wire types for circle invitations (backend: /api/circles/.../invitations and
 * /api/circles/users/search). Field names match the backend JSON.
 */

export type InvitationStatus =
  "pending" | "accepted" | "declined" | "expired" | "revoked";

export type InviteType = "direct" | "link";

/** How the inviter looks someone up. */
export type InviteMethod = "username" | "email" | "phone";

export interface CircleInvitation {
  id: string;
  circle_id: string;
  invite_type: InviteType;
  inviter_address: string;
  /** Null for shareable-link invitations. */
  invitee_address: string | null;
  /** Effective status: a pending invitation past its expiry reports `expired`. */
  status: InvitationStatus;
  max_uses: number | null;
  use_count: number;
  expires_at: string | null;
  responded_at: string | null;
  created_at: string;
}

/** A Zaps user that the search endpoint says may be invited. */
export interface InvitableUser {
  username: string;
  address: string;
  display_name: string | null;
  avatar_url: string | null;
}

export interface InvitableUserPage {
  users: InvitableUser[];
  total: number;
  page: number;
  per_page: number;
}

export interface CreatedCircleInvitation {
  invitation: CircleInvitation;
  /** Raw link token. Present only for newly created link invitations. */
  token?: string;
  /** True when an active invitation for this user already existed. */
  reused_existing: boolean;
  deep_link?: string;
  web_fallback?: string;
}

export interface CircleInvitationPage {
  invitations: CircleInvitation[];
  total: number;
  page: number;
  per_page: number;
}
