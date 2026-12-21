import {
  CircleAnnouncement,
  CirclePolicy,
  CircleRole,
  DEFAULT_CIRCLE_POLICY,
} from "../types/circle";

export class CirclePermissionError extends Error {
  readonly code = "FORBIDDEN" as const;

  constructor(message: string) {
    super(message);
    this.name = "CirclePermissionError";
  }
}

/**
 * Checks whether a user with the given role can publish a new announcement.
 * - Admins: always allowed.
 * - Moderators: allowed when `policy.moderatorsCanPublishAnnouncements` is true.
 * - Members: never allowed.
 */
export function canCreateAnnouncement(
  role: CircleRole,
  policy: CirclePolicy = DEFAULT_CIRCLE_POLICY
): boolean {
  if (role === "admin") return true;
  if (role === "moderator") return policy.moderatorsCanPublishAnnouncements;
  return false;
}

/**
 * Checks whether a user can edit an existing announcement.
 * - Admins: always allowed.
 * - Moderators: allowed if `moderatorsCanEditAnyAnnouncement` is true, or
 *   if they authored it and `moderatorsCanEditOwnAnnouncements` is true.
 * - Members: never allowed.
 */
export function canEditAnnouncement(
  role: CircleRole,
  currentUserId: string,
  announcement: Pick<CircleAnnouncement, "author">,
  policy: CirclePolicy = DEFAULT_CIRCLE_POLICY
): boolean {
  if (role === "admin") return true;
  if (role === "moderator") {
    if (policy.moderatorsCanEditAnyAnnouncement) return true;
    const isAuthor =
      Boolean(currentUserId) && announcement.author.id === currentUserId;
    return isAuthor && policy.moderatorsCanEditOwnAnnouncements;
  }
  return false;
}

/**
 * Checks whether a user can remove/delete an existing announcement.
 * - Admins: always allowed.
 * - Moderators: allowed if `moderatorsCanDeleteAnyAnnouncement` is true, or
 *   if they authored it and `moderatorsCanDeleteOwnAnnouncements` is true.
 * - Members: never allowed.
 */
export function canDeleteAnnouncement(
  role: CircleRole,
  currentUserId: string,
  announcement: Pick<CircleAnnouncement, "author">,
  policy: CirclePolicy = DEFAULT_CIRCLE_POLICY
): boolean {
  if (role === "admin") return true;
  if (role === "moderator") {
    if (policy.moderatorsCanDeleteAnyAnnouncement) return true;
    const isAuthor =
      Boolean(currentUserId) && announcement.author.id === currentUserId;
    return isAuthor && policy.moderatorsCanDeleteOwnAnnouncements;
  }
  return false;
}

export function getRoleDisplayLabel(role: CircleRole): string {
  switch (role) {
    case "admin":
      return "Admin";
    case "moderator":
      return "Moderator";
    case "member":
    default:
      return "Member";
  }
}
