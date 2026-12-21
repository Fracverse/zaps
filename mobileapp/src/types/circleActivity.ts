export type ActivityType = 
  | "MEMBER_JOINED"
  | "CONTRIBUTION_MADE"
  | "GOAL_ACHIEVED"
  | "INFO_UPDATED"
  | "PAYOUT_COMPLETED"
  | "MEMBER_POSTED";

export type ReactionType = "LIKE" | "LOVE" | "CELEBRATE" | "SUPPORT" | "THANK_YOU";

export interface CircleActivity {
  id: string;
  circle_id: string;
  activity_type: ActivityType;
  actor_username: string;
  actor_avatar_url: string | null;
  actor_display_name: string;
  description: string;
  details: Record<string, unknown>; // Store activity-specific data
  created_at: string;
  comment_count: number;
  reaction_count: number;
}

export interface CircleComment {
  id: string;
  activity_id: string;
  author_username: string;
  author_avatar_url: string | null;
  author_display_name: string;
  content: string;
  created_at: string;
  updated_at: string | null;
  can_edit: boolean;
  can_delete: boolean;
  reaction_count: number;
}

export interface CircleReaction {
  id: string;
  target_id: string; // Can be activity_id or comment_id
  target_type: "ACTIVITY" | "COMMENT";
  user_username: string;
  user_avatar_url: string | null;
  user_display_name: string;
  reaction_type: ReactionType;
  created_at: string;
}

export interface ActivityPage {
  activities: CircleActivity[];
  cursor: string | null;
  has_more: boolean;
}

export interface ContributionData {
  amount: string;
  asset: string;
  wallet_balance: string;
  transaction_fee: string;
  total_amount: string;
  circle_requirements: {
    min_amount: string;
    max_amount: string;
    contribution_frequency: "DAILY" | "WEEKLY" | "MONTHLY";
  };
}

export interface ContributionResponse {
  transaction_hash: string;
  status: "PENDING" | "COMPLETED" | "FAILED";
  confirmation_time: string;
}
