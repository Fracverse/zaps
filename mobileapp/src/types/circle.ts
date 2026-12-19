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
  requires_approval?: boolean;
  membership_request_status?: MembershipRequestStatus | null;
  available_balance?: string;
  max_payout?: string | null;
  can_request_payout?: boolean;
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
  status?: MembershipRequestStatus;
  reason?: string | null;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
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

// ── #1178: Circle Membership Requests ────────────────────────────────────────

export type MembershipRequestStatus = "PENDING" | "APPROVED" | "REJECTED";

export interface CircleMembershipRequest {
  id: string;
  circle_id: string;
  username: string;
  requester_address?: string;
  status: MembershipRequestStatus;
  message?: string | null;
  reason?: string | null;
  requested_at: string;
  reviewed_at?: string | null;
  reviewed_by?: string | null;
}

export interface CircleMembershipRequestPage {
  requests: CircleMembershipRequest[];
  page: number;
  per_page: number;
  has_more: boolean;
  total?: number;
}

// ── #1179 & #1180: Circle Payout Request & Payout History ────────────────────

export type CirclePayoutMethod =
  | "STELLAR_WALLET"
  | "BANK_TRANSFER"
  | "MOBILE_MONEY";

export type CirclePayoutApprovalStatus = "PENDING" | "APPROVED" | "REJECTED";

export type CirclePayoutStatus =
  | "PENDING"
  | "APPROVED"
  | "REJECTED"
  | "COMPLETED"
  | "FAILED";

export interface CirclePayoutEligibility {
  circle_id: string;
  can_request_payout: boolean;
  unavailable_reason: string | null;
  available_balance: string;
  reserved_balance: string;
  min_payout: string | null;
  max_payout: string | null;
  currency: string;
  asset: string;
  required_threshold: number;
  allowed_methods: CirclePayoutMethod[];
  withdrawal_permissions: string;
}

export interface CirclePayoutRequestPayload {
  amount: string;
  destination_wallet: string;
  purpose: string;
  description: string;
  payout_method: CirclePayoutMethod;
  asset?: string;
}

export interface CirclePayoutRecord {
  id: string;
  request_id: string | number;
  circle_id: string;
  recipient: string;
  recipient_username?: string | null;
  requester?: string | null;
  amount: string;
  currency: string;
  payout_method?: CirclePayoutMethod;
  purpose?: string | null;
  description?: string | null;
  transaction_reference: string | null;
  approval_status: CirclePayoutApprovalStatus;
  payout_status: CirclePayoutStatus;
  current_approvals: number;
  required_threshold: number;
  approvers: string[];
  created_at: string;
  updated_at?: string | null;
  executed_at?: string | null;
}

export interface CirclePayoutHistoryPage {
  payouts: CirclePayoutRecord[];
  page: number;
  per_page: number;
  has_more: boolean;
  total?: number;
}

// ── #1181: Circle Notification Center ────────────────────────────────────────

export type CircleNotificationType =
  | "invitation"
  | "new_member"
  | "membership_change"
  | "contribution"
  | "contribution_reminder"
  | "comment"
  | "reaction"
  | "goal_completed"
  | "payout_request"
  | "payout_approval"
  | "rule_change"
  | "announcement";

export type CircleNotificationCategory =
  | "invitation"
  | "new_member"
  | "contribution"
  | "contribution_reminder"
  | "comment_reaction"
  | "goal_completed"
  | "payout_request"
  | "payout_approval"
  | "rule_change";

export interface CircleNotification {
  id: string;
  circle_id: string | null;
  notification_type: CircleNotificationType;
  title: string;
  body: string;
  metadata: Record<string, unknown>;
  is_read: boolean;
  created_at: string;
}

export interface CircleNotificationPage {
  notifications: CircleNotification[];
  page: number;
  per_page: number;
  has_more: boolean;
  unread_count?: number;
}
