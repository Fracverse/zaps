/**
 * Types for the circle member list and member profile screens.
 *
 * Backend: GET /api/circles/:id/members. Today it returns only
 * `{ address, total_contributed, joined_at }` per member; the fields below the
 * address are optional so the client keeps working until the backend adds
 * profile, role, contribution status and pagination. `total_contributed` is a
 * financial amount and is deliberately not carried into these types.
 */

export type CircleMemberRole = "admin" | "moderator" | "member";

/** How a member is doing against the circle's contribution rules. */
export type MemberContributionStatus = "up_to_date" | "due" | "overdue";

export interface CircleMember {
  address: string;
  username: string | null;
  display_name: string | null;
  avatar_url: string | null;
  role: CircleMemberRole;
  /** Null when the backend does not share it with this viewer. */
  contribution_status: MemberContributionStatus | null;
  joined_at: string | null;
}

export interface CircleMembersPage {
  members: CircleMember[];
  /** Null when the backend does not report a total. */
  total: number | null;
  page: number;
  per_page: number;
  has_more: boolean;
}
