/**
 * Shared types for Zaps Circles:
 * - Transaction Details (Contributions & Payouts)
 * - Activity Feed Filtering & Pagination
 * - Circle Announcements (Issue #1189)
 */

export type StellarNetwork = "public" | "testnet" | "futurenet";

export type CircleTransactionType = "contribution" | "payout";

/** Off-chain backend processing lifecycle state (distinct from on-chain state). */
export type BackendProcessingStatus =
  | "queued"
  | "processing"
  | "recorded"
  | "failed";

/** Stellar ledger confirmation lifecycle state (distinct from backend state). */
export type OnChainStatus =
  | "unsubmitted"
  | "pending"
  | "confirmed"
  | "failed";

export interface TransactionParty {
  id?: string;
  displayName?: string;
  username?: string;
  stellarAddress?: string;
  /** When true, the backend has already masked/redacted this party. */
  isRedacted?: boolean;
}

export interface TransactionViewerPermissions {
  canViewSender: boolean;
  canViewRecipient: boolean;
  canViewAddresses: boolean;
}

export interface CircleReference {
  id: string;
  name: string;
  slug?: string;
}

export interface CircleTransaction {
  id: string;
  type: CircleTransactionType;
  amount: string;
  asset: string;
  fiatValue?: string;
  fiatCurrency?: string;
  circle: CircleReference;
  sender?: TransactionParty | null;
  recipient?: TransactionParty | null;
  permissions: TransactionViewerPermissions;
  backendStatus: BackendProcessingStatus;
  onChainStatus: OnChainStatus;
  txHash?: string | null;
  network: StellarNetwork;
  timestamp: string;
  memo?: string | null;
  fee?: string | null;
  feeAsset?: string | null;
  /** Human-readable error message when backendStatus or onChainStatus is failed. */
  failureReason?: string | null;
  /** Optional machine-readable error code for troubleshooting/support. */
  failureCode?: string | null;
  /** Whether the viewer can trigger a retry for this transaction. */
  canRetry?: boolean;
  retryCount?: number;
}

// ── Activity Feed Types ───────────────────────────────────────────────────────

export type ActivityFeedFilter =
  | "contributions"
  | "membership_changes"
  | "comments"
  | "announcements"
  | "goals"
  | "payouts";

export type ActivitySelectionMode = "multi" | "single";

export interface ActivityFeedFilterOption {
  value: ActivityFeedFilter;
  label: string;
  shortLabel: string;
}

export interface ActivityFeedQueryParams {
  types: ActivityFeedFilter[];
  cursor?: string | null;
  page?: number;
  limit?: number;
}

export interface ActivityFeedItem {
  id: string;
  circleId: string;
  type: ActivityFeedFilter;
  title: string;
  summary: string;
  actorName: string;
  actorRole?: CircleRole;
  timestamp: string;
  /** Linked transaction id for contribution / payout activity items. */
  transactionId?: string;
  amount?: string;
  asset?: string;
  /** Embedded announcement payload when type === "announcements". */
  announcement?: CircleAnnouncement;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface ActivityFeedPage {
  items: ActivityFeedItem[];
  nextCursor: string | null;
  page: number;
  hasMore: boolean;
  total: number;
}

// ── Circle Roles, Policy & Announcements (Issue #1189) ────────────────────────

export type CircleRole = "admin" | "moderator" | "member";

export interface CirclePolicy {
  moderatorsCanPublishAnnouncements: boolean;
  moderatorsCanEditOwnAnnouncements: boolean;
  moderatorsCanEditAnyAnnouncement: boolean;
  moderatorsCanDeleteOwnAnnouncements: boolean;
  moderatorsCanDeleteAnyAnnouncement: boolean;
}

export interface CircleAnnouncementAuthor {
  id: string;
  displayName: string;
  username?: string;
  role: CircleRole;
}

export interface CircleAnnouncement {
  id: string;
  circleId: string;
  title: string;
  body: string;
  author: CircleAnnouncementAuthor;
  publishedAt: string;
  updatedAt?: string | null;
  isPinned?: boolean;
  notifyMembers?: boolean;
  notificationStatus?: "sent" | "skipped" | "pending" | "failed";
}

export interface CreateAnnouncementInput {
  title: string;
  body: string;
  isPinned?: boolean;
  notifyMembers?: boolean;
}

export interface UpdateAnnouncementInput {
  title: string;
  body: string;
  isPinned?: boolean;
}

export interface CircleNotificationPreferences {
  circleAnnouncementsEnabled: boolean;
}

export interface AnnouncementNotificationPayload {
  circleId: string;
  circleName?: string;
  announcementId: string;
  title: string;
  body: string;
  authorName: string;
}

export interface CircleActorContext {
  userId: string;
  role: CircleRole;
  displayName: string;
  username?: string;
}

export interface CircleSummary {
  id: string;
  name: string;
  slug?: string;
  description?: string;
  memberCount: number;
  policy: CirclePolicy;
  currentUser: CircleActorContext;
  notificationPreferences: CircleNotificationPreferences;
}

export const DEFAULT_CIRCLE_POLICY: CirclePolicy = {
  moderatorsCanPublishAnnouncements: true,
  moderatorsCanEditOwnAnnouncements: true,
  moderatorsCanEditAnyAnnouncement: false,
  moderatorsCanDeleteOwnAnnouncements: true,
  moderatorsCanDeleteAnyAnnouncement: false,
};

export const ACTIVITY_FEED_FILTER_OPTIONS: ActivityFeedFilterOption[] = [
  {
    value: "contributions",
    label: "Contributions",
    shortLabel: "Contributions",
  },
  {
    value: "membership_changes",
    label: "Membership changes",
    shortLabel: "Membership",
  },
  {
    value: "comments",
    label: "Comments",
    shortLabel: "Comments",
  },
  {
    value: "announcements",
    label: "Announcements",
    shortLabel: "Announcements",
  },
  {
    value: "goals",
    label: "Goals",
    shortLabel: "Goals",
  },
  {
    value: "payouts",
    label: "Payouts",
    shortLabel: "Payouts",
  },
];
