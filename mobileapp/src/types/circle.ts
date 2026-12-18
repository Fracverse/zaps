export type CircleVisibility = "PUBLIC" | "PRIVATE";

export interface CirclePreview {
  id: string;
  name: string;
  description: string;
  objective: string;
  goal_amount: string;
  currency: string;
  progress_amount: string;
  contribution_amount: string;
  contribution_frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  contribution_rules: string;
  membership_restrictions: string;
  visibility: CircleVisibility;
  member_count: number;
  member_limit: number | null;
  is_member: boolean;
  can_join: boolean;
  join_unavailable_reason: string | null;
  owner_username: string;
  created_at: string;
  role?: "ADMIN" | "MODERATOR" | "MEMBER";
  category?: string;
  profile_image_url?: string | null;
}

export interface CircleContributionRules {
  circle_id: string;
  min_contribution: string | null;
  max_contribution: string | null;
  fixed_contribution: string | null;
  currency: string;
  frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  deadline: string | null;
  late_policy: string;
  withdrawal_permissions: string;
  restricted_actions: string[];
  can_edit: boolean;
  updated_at: string;
}

export interface CircleSettingsUpdate {
  name: string;
  description: string;
  profile_image_url?: string | null;
  category: string;
  visibility: CircleVisibility;
  member_limit: number | null;
  membership_restrictions: string;
  contribution_amount: string;
  contribution_frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  contribution_rules: string;
}

export interface CircleMemberSummary {
  id: string;
  username: string;
  role: "ADMIN" | "MODERATOR" | "MEMBER";
}

export interface CircleInvitationSummary {
  id: string;
  invitee: string;
  status: "PENDING" | "ACCEPTED" | "CANCELLED";
}

export interface CircleJoinRequest {
  id: string;
  username: string;
  requested_at: string;
}

export interface CircleAnnouncement {
  id: string;
  title: string;
  body: string;
  created_at: string;
}

export interface CircleAdminOverview {
  can_manage: boolean;
  supports_moderator_promotion: boolean;
  members: CircleMemberSummary[];
  pending_invitations: CircleInvitationSummary[];
  membership_requests: CircleJoinRequest[];
  announcements: CircleAnnouncement[];
}
