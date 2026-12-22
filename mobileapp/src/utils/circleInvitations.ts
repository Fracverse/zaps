/**
 * circleInvitations.ts
 *
 * Pure helpers for the circle invitation screens: input validation per invite
 * method, status presentation and invitee labels.
 */

import { toCircleErrorInfo } from "./circleErrors";
import type {
  CircleInvitation,
  InvitableUser,
  InviteMethod,
  InvitationStatus,
} from "../types/circleInvitation";

export interface InviteMethodOption {
  value: InviteMethod;
  label: string;
  placeholder: string;
}

export const INVITE_METHODS: InviteMethodOption[] = [
  { value: "username", label: "Username", placeholder: "@username" },
  { value: "email", label: "Email", placeholder: "name@example.com" },
  { value: "phone", label: "Phone", placeholder: "+2348012345678" },
];

export type InviteQueryResult =
  { ok: true; query: string } | { ok: false; message: string };

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^\+?\d{7,15}$/;

/** Validate and normalise what the user typed for the chosen invite method. */
export function buildInviteQuery(
  method: InviteMethod,
  raw: string
): InviteQueryResult {
  const value = raw.trim();

  if (method === "email") {
    const email = value.toLowerCase();
    return EMAIL_PATTERN.test(email) && email.length <= 64
      ? { ok: true, query: email }
      : { ok: false, message: "Enter a valid email address." };
  }

  if (method === "phone") {
    const phone = value.replace(/[\s().-]/g, "");
    return PHONE_PATTERN.test(phone)
      ? { ok: true, query: phone }
      : {
          ok: false,
          message: "Enter a valid phone number, including the country code.",
        };
  }

  const username = value.replace(/^@/, "");
  return /^\S{2,64}$/.test(username)
    ? { ok: true, query: username }
    : { ok: false, message: "Enter at least 2 characters of a username." };
}

export function shortAddress(address: string): string {
  return address.length > 12
    ? `${address.slice(0, 6)}...${address.slice(-4)}`
    : address;
}

export interface InvitationStatusMeta {
  label: string;
  color: string;
  background: string;
}

const STATUS_META: Record<InvitationStatus, InvitationStatusMeta> = {
  pending: { label: "Pending", color: "#B45309", background: "#FEF3C7" },
  accepted: { label: "Accepted", color: "#14804A", background: "#EAF7EF" },
  declined: { label: "Declined", color: "#B42318", background: "#FEE4E2" },
  expired: { label: "Expired", color: "#6B7280", background: "#F3F4F6" },
  revoked: { label: "Revoked", color: "#6B7280", background: "#F3F4F6" },
};

export function invitationStatusMeta(
  status: InvitationStatus
): InvitationStatusMeta {
  return STATUS_META[status] ?? STATUS_META.pending;
}

/** "@alice" when the user is known from a search, otherwise a short address. */
export function inviteeLabel(
  invitation: Pick<CircleInvitation, "invite_type" | "invitee_address">,
  knownUsers: Record<string, InvitableUser> = {}
): string {
  if (invitation.invite_type === "link" || !invitation.invitee_address) {
    return "Shareable link";
  }
  const user = knownUsers[invitation.invitee_address];
  return user ? `@${user.username}` : shortAddress(invitation.invitee_address);
}

export function formatInvitationExpiry(
  expiresAt: string | null,
  now: Date = new Date()
): string {
  if (!expiresAt) return "No expiry";
  const expires = new Date(expiresAt);
  if (Number.isNaN(expires.getTime())) return "No expiry";
  return expires.getTime() <= now.getTime()
    ? "Expired"
    : `Expires ${expires.toLocaleDateString()}`;
}

/** User-facing copy for a failed invite request. */
export function describeInviteError(error: unknown): string {
  const info = toCircleErrorInfo(error);
  return info.kind === "forbidden"
    ? "Only circle admins and moderators can invite members."
    : info.message;
}

/** A pending invitation whose expiry has passed, or one the server marks expired. */
export function isInvitationExpired(
  invitation: Pick<CircleInvitation, "status" | "expires_at">,
  now: Date = new Date()
): boolean {
  if (invitation.status === "expired") return true;
  if (!invitation.expires_at) return false;
  const expires = new Date(invitation.expires_at).getTime();
  return !Number.isNaN(expires) && expires <= now.getTime();
}

/** Route of the circle dashboard that accepted users are sent to. */
export function circleDashboardPath(circleId: string): string {
  return `/circles/${encodeURIComponent(circleId)}`;
}

/** True when the failure means the caller already belongs to the circle. */
export function isAlreadyMemberError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const body = (error as { body?: unknown }).body;
  return (
    !!body &&
    typeof body === "object" &&
    (body as { error?: unknown }).error === "already_member"
  );
}
