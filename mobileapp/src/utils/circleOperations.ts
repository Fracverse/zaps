import type {
  CircleMembershipRequest,
  CircleNotification,
  CircleNotificationCategory,
  CirclePayoutEligibility,
  CirclePayoutMethod,
  CirclePayoutRecord,
  CirclePayoutRequestPayload,
  CirclePayoutStatus,
  CirclePreview,
  MembershipRequestStatus,
} from "../types/circle";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
const STRKEY_VERSION_ED25519_PUBLIC_KEY = 6 << 3; // 'G' (32-byte payload -> 56 chars)
const STRKEY_VERSION_MUXED_ACCOUNT = 12 << 3; // 'M' (40-byte payload -> 69 chars)
const STRKEY_VERSION_CONTRACT = 2 << 3; // 'C' (32-byte payload -> 56 chars)

/**
 * Computes CRC16-XModem checksum per Stellar SEP-0023 (poly 0x1021, init 0x0000).
 * Time: O(B) where B <= 41 bytes (bounded O(1)). Space: O(1).
 */
function crc16XModem(bytes: Uint8Array, length: number): number {
  let crc = 0x0000;
  for (let i = 0; i < length; i++) {
    crc ^= bytes[i] << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc;
}

/**
 * Strict RFC 4648 unpadded Base32 decoder enforcing zero trailing bits
 * (SEP-0023 canonical round-trip rule).
 * Time: O(1) bounded by StrKey length. Space: O(1).
 */
function decodeCanonicalBase32(encoded: string, expectedBytes: number): Uint8Array | null {
  const out = new Uint8Array(expectedBytes);
  let bits = 0;
  let buffer = 0;
  let outIndex = 0;

  for (let i = 0; i < encoded.length; i++) {
    const val = BASE32_ALPHABET.indexOf(encoded[i]);
    if (val === -1) return null;
    buffer = (buffer << 5) | val;
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      if (outIndex >= expectedBytes) return null;
      out[outIndex++] = (buffer >>> bits) & 0xff;
      buffer &= (1 << bits) - 1;
    }
  }

  // Remaining unused bits MUST be 0 to guarantee canonical base32 round-trip.
  if (outIndex !== expectedBytes || buffer !== 0) return null;
  return out;
}

function verifySep23StrKey(
  value: string,
  versionByte: number,
  expectedChars: number,
  expectedBytes: number
): boolean {
  if (value.length !== expectedChars) return false;
  const decoded = decodeCanonicalBase32(value, expectedBytes);
  if (!decoded || decoded[0] !== versionByte) return false;
  const expectedCrc = crc16XModem(decoded, expectedBytes - 2);
  const actualCrc = decoded[expectedBytes - 2] | (decoded[expectedBytes - 1] << 8);
  return expectedCrc === actualCrc;
}

/**
 * Stellar protocol precision: 1 unit = 10^7 stroops (max 7 decimal places).
 * Using BigInt fixed-point representation eliminates IEEE-754 rounding errors
 * during financial balance and rule boundary comparisons.
 */
export const STROOP_DECIMALS = 7;
/**
 * Maximum Stellar asset amount encoded in XDR int64: 2^63 - 1 stroops
 * (922,337,203,685.4775807 asset units).
 */
export const MAX_STELLAR_STROOPS = 9_223_372_036_854_775_807n;
const DECIMAL_INPUT_PATTERN = /^\d+(?:\.(\d+))?$/;
const STELLAR_TX_HASH_PATTERN = /^[0-9a-fA-F]{64}$/;
const MAX_PURPOSE_LENGTH = 120;
const MAX_DESCRIPTION_LENGTH = 500;

/**
 * Parses a non-negative decimal amount string into scaled 7-decimal BigInt stroops.
 * Rejects negative numbers, scientific notation, invalid syntax, > 7 decimals,
 * and amounts exceeding Stellar's signed 64-bit integer cap (2^63 - 1 stroops).
 *
 * Time: O(L) where L is the string length.
 * Space: O(1) auxiliary space.
 */
export function parseDecimalToStroops(raw: string): bigint | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  const match = DECIMAL_INPUT_PATTERN.exec(trimmed);
  if (!match) return null;

  const fractional = match[1] ?? "";
  if (fractional.length > STROOP_DECIMALS) return null;

  const [wholePart] = trimmed.split(".");
  const paddedFraction = fractional.padEnd(STROOP_DECIMALS, "0");

  try {
    const stroops = BigInt(wholePart) * 10_000_000n + BigInt(paddedFraction);
    if (stroops > MAX_STELLAR_STROOPS) return null;
    return stroops;
  } catch {
    return null;
  }
}

/**
 * Converts an integer stroops value (i64 from Soroban / Zaps backend) into an
 * exact canonical decimal string without floating-point rounding loss.
 *
 * Time: O(L) where L is the digit length. Space: O(L).
 */
export function formatStroopsToDecimal(stroops: string | bigint): string {
  const value = typeof stroops === "bigint" ? stroops : BigInt(stroops.trim());
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const whole = abs / 10_000_000n;
  const frac = (abs % 10_000_000n)
    .toString()
    .padStart(STROOP_DECIMALS, "0")
    .replace(/0+$/, "");
  const sign = negative ? "-" : "";
  return frac.length > 0 ? `${sign}${whole.toString()}.${frac}` : `${sign}${whole.toString()}`;
}

/**
 * Validates a Stellar destination address per SEP-0023 StrKey specification
 * (RFC 4648 unpadded canonical Base32 + version byte + little-endian CRC16-XModem):
 * - Ed25519 classic account (`G...`, 56 chars, version byte `6 << 3`)
 * - Muxed account (`M...`, 69 chars, version byte `12 << 3`)
 * - Soroban contract (`C...`, 56 chars, version byte `2 << 3`)
 *
 * Time: O(1) bounded by fixed StrKey length (56 or 69 chars).
 * Space: O(1).
 */
export function isValidStellarDestination(address: string): boolean {
  const trimmed = address.trim();
  if (!trimmed) return false;
  return (
    verifySep23StrKey(trimmed, STRKEY_VERSION_ED25519_PUBLIC_KEY, 56, 35) ||
    verifySep23StrKey(trimmed, STRKEY_VERSION_MUXED_ACCOUNT, 69, 43) ||
    verifySep23StrKey(trimmed, STRKEY_VERSION_CONTRACT, 56, 35)
  );
}

/**
 * Validates a Stellar transaction reference (64-character hex-encoded SHA-256 hash).
 *
 * Time: O(1). Space: O(1).
 */
export function isValidStellarTxHash(txHash: string): boolean {
  return STELLAR_TX_HASH_PATTERN.test(txHash.trim());
}

/**
 * Formats a numeric amount string with thousands grouping while preserving decimals.
 *
 * Time: O(L). Space: O(L).
 */
export function formatCircleAmount(amount: string, currency: string): string {
  const trimmed = amount.trim();
  if (!trimmed) return `0 ${currency}`;
  const [whole, fraction] = trimmed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return fraction ? `${grouped}.${fraction} ${currency}` : `${grouped} ${currency}`;
}

/**
 * Truncates long Stellar addresses or 64-hex transaction hashes for compact display.
 *
 * Time: O(1). Space: O(1).
 */
export function truncateReference(value: string, head = 6, tail = 6): string {
  const trimmed = value.trim();
  if (trimmed.length <= head + tail + 3) return trimmed;
  return `${trimmed.slice(0, head)}...${trimmed.slice(-tail)}`;
}

// ── Generic Deduplicated Pagination Helper ────────────────────────────────────

/**
 * Merges incoming paginated items into an existing list while preserving order
 * and preventing duplicates across shifting page boundaries.
 *
 * Time: O(n + m) where n = existing.length and m = incoming.length.
 * Space: O(n + m) for the lookup Set and merged output array.
 */
export function mergeUniqueById<T extends { id: string }>(
  existing: readonly T[],
  incoming: readonly T[]
): T[] {
  if (incoming.length === 0) return existing.slice();
  if (existing.length === 0) {
    const seen = new Set<string>();
    const result: T[] = [];
    for (const item of incoming) {
      if (!seen.has(item.id)) {
        seen.add(item.id);
        result.push(item);
      }
    }
    return result;
  }

  const seen = new Set<string>();
  const merged: T[] = [];

  for (const item of existing) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }

  for (const item of incoming) {
    if (!seen.has(item.id)) {
      seen.add(item.id);
      merged.push(item);
    }
  }

  return merged;
}

// ── #1178: Circle Membership Request Logic ────────────────────────────────────

export interface MembershipRequestGuardResult {
  allowed: boolean;
  reason: string | null;
}

/**
 * Evaluates whether the current user can submit a membership request.
 * Prevents duplicate pending requests, already-member submissions, and full-circle requests.
 *
 * Time: O(1). Space: O(1).
 */
export function canSubmitMembershipRequest(
  circle: CirclePreview,
  existingStatus: MembershipRequestStatus | null,
  inFlight: boolean
): MembershipRequestGuardResult {
  if (inFlight) {
    return { allowed: false, reason: "Your request is currently being submitted." };
  }
  if (circle.is_member) {
    return { allowed: false, reason: "You are already a member of this circle." };
  }
  if (existingStatus === "PENDING") {
    return {
      allowed: false,
      reason: "You already have a pending membership request for this circle.",
    };
  }
  if (existingStatus === "APPROVED") {
    return {
      allowed: false,
      reason: "Your membership request has already been approved.",
    };
  }
  if (
    circle.member_limit !== null &&
    circle.member_count >= circle.member_limit
  ) {
    return {
      allowed: false,
      reason: "This circle has reached its maximum member limit.",
    };
  }
  if (circle.visibility === "PRIVATE" && !circle.requires_approval) {
    return {
      allowed: false,
      reason: "Private circles require a direct invitation to join.",
    };
  }
  return { allowed: true, reason: null };
}

/**
 * Updates or inserts a membership request in a list immutably.
 *
 * Time: O(n). Space: O(n).
 */
export function upsertMembershipRequest(
  list: readonly CircleMembershipRequest[],
  updated: CircleMembershipRequest
): CircleMembershipRequest[] {
  let found = false;
  const next = list.map((item) => {
    if (item.id === updated.id) {
      found = true;
      return updated;
    }
    return item;
  });
  return found ? next : [updated, ...next];
}

// ── #1179: Circle Payout Request Validation ───────────────────────────────────

export interface PayoutFieldErrors {
  permission?: string;
  amount?: string;
  destination_wallet?: string;
  purpose?: string;
  description?: string;
  payout_method?: string;
}

export interface PayoutValidationResult {
  isValid: boolean;
  errors: PayoutFieldErrors;
}

/**
 * Validates a payout request against permissions, available balance, circle rules,
 * Stellar StrKey destination rules, and required metadata.
 *
 * Time: O(1) (fixed-size checks and bounded string lengths).
 * Space: O(1).
 */
export function validatePayoutRequest(
  payload: CirclePayoutRequestPayload,
  eligibility: CirclePayoutEligibility
): PayoutValidationResult {
  const errors: PayoutFieldErrors = {};

  if (!eligibility.can_request_payout) {
    errors.permission =
      eligibility.unavailable_reason ||
      "You do not have permission to request payouts from this circle.";
  }

  if (
    eligibility.allowed_methods.length > 0 &&
    !eligibility.allowed_methods.includes(payload.payout_method)
  ) {
    errors.payout_method = "Selected payout method is not enabled for this circle.";
  }

  const requestedStroops = parseDecimalToStroops(payload.amount);
  const availableStroops = parseDecimalToStroops(eligibility.available_balance);
  const minStroops = eligibility.min_payout
    ? parseDecimalToStroops(eligibility.min_payout)
    : null;
  const maxStroops = eligibility.max_payout
    ? parseDecimalToStroops(eligibility.max_payout)
    : null;

  if (requestedStroops === null || requestedStroops <= 0n) {
    errors.amount =
      "Enter a valid positive amount (up to 7 decimal places for Stellar assets).";
  } else if (availableStroops !== null && requestedStroops > availableStroops) {
    errors.amount = `Requested amount exceeds available circle funds (${formatCircleAmount(
      eligibility.available_balance,
      eligibility.currency
    )}).`;
  } else if (minStroops !== null && minStroops > 0n && requestedStroops < minStroops) {
    errors.amount = `Minimum payout amount is ${formatCircleAmount(
      eligibility.min_payout as string,
      eligibility.currency
    )}.`;
  } else if (maxStroops !== null && maxStroops > 0n && requestedStroops > maxStroops) {
    errors.amount = `Maximum payout allowed by circle rules is ${formatCircleAmount(
      eligibility.max_payout as string,
      eligibility.currency
    )}.`;
  }

  const destination = payload.destination_wallet.trim();
  if (!destination) {
    errors.destination_wallet = "Destination wallet or account is required.";
  } else if (
    payload.payout_method === "STELLAR_WALLET" &&
    !isValidStellarDestination(destination)
  ) {
    errors.destination_wallet =
      "Enter a valid Stellar address (G... account, M... muxed account, or C... contract).";
  } else if (
    payload.payout_method !== "STELLAR_WALLET" &&
    destination.length < 6
  ) {
    errors.destination_wallet =
      "Enter a valid destination account reference (at least 6 characters).";
  }

  const purpose = payload.purpose.trim();
  if (!purpose) {
    errors.purpose = "Purpose of withdrawal is required.";
  } else if (purpose.length > MAX_PURPOSE_LENGTH) {
    errors.purpose = `Purpose must be ${MAX_PURPOSE_LENGTH} characters or fewer.`;
  }

  const description = payload.description.trim();
  if (!description) {
    errors.description = "Supporting description is required.";
  } else if (description.length > MAX_DESCRIPTION_LENGTH) {
    errors.description = `Supporting description must be ${MAX_DESCRIPTION_LENGTH} characters or fewer.`;
  }

  return {
    isValid: Object.keys(errors).length === 0,
    errors,
  };
}

export const PAYOUT_METHOD_LABELS: Record<CirclePayoutMethod, string> = {
  STELLAR_WALLET: "Stellar Wallet (On-Chain)",
  BANK_TRANSFER: "Bank Transfer (Anchor Settlement)",
  MOBILE_MONEY: "Mobile Money",
};

// ── #1180: Circle Payout History Helpers ──────────────────────────────────────

export type PayoutStatusFilter = "ALL" | CirclePayoutStatus;

/**
 * Filters payout records by status in a single pass.
 *
 * Time: O(n). Space: O(n).
 */
export function filterPayoutsByStatus(
  payouts: readonly CirclePayoutRecord[],
  filter: PayoutStatusFilter
): CirclePayoutRecord[] {
  if (filter === "ALL") return payouts.slice();
  return payouts.filter((item) => item.payout_status === filter);
}

// ── #1181: Circle Notification Center Helpers ─────────────────────────────────

const NOTIFICATION_CATEGORY_MAP: Record<string, CircleNotificationCategory> = {
  invitation: "invitation",
  new_member: "new_member",
  membership_change: "new_member",
  contribution: "contribution",
  contribution_reminder: "contribution_reminder",
  comment: "comment_reaction",
  reaction: "comment_reaction",
  goal_completed: "goal_completed",
  payout_request: "payout_request",
  payout_approval: "payout_approval",
  rule_change: "rule_change",
  announcement: "rule_change",
};

export interface NotificationVisualMeta {
  category: CircleNotificationCategory;
  label: string;
  icon: string;
  accentColor: string;
  badgeBackground: string;
}

const CATEGORY_VISUALS: Record<
  CircleNotificationCategory,
  Omit<NotificationVisualMeta, "category">
> = {
  invitation: {
    label: "Invitation",
    icon: "mail-unread-outline",
    accentColor: "#1D4ED8",
    badgeBackground: "#EFF6FF",
  },
  new_member: {
    label: "New Member",
    icon: "person-add-outline",
    accentColor: "#14804A",
    badgeBackground: "#EAF7EF",
  },
  contribution: {
    label: "Contribution",
    icon: "wallet-outline",
    accentColor: "#1A4B4A",
    badgeBackground: "#E6F5E9",
  },
  contribution_reminder: {
    label: "Reminder",
    icon: "alarm-outline",
    accentColor: "#B45309",
    badgeBackground: "#FEF3C7",
  },
  comment_reaction: {
    label: "Activity",
    icon: "chatbubbles-outline",
    accentColor: "#7C3AED",
    badgeBackground: "#F5F3FF",
  },
  goal_completed: {
    label: "Goal Complete",
    icon: "trophy-outline",
    accentColor: "#047857",
    badgeBackground: "#ECFDF5",
  },
  payout_request: {
    label: "Payout Request",
    icon: "arrow-up-circle-outline",
    accentColor: "#C2410C",
    badgeBackground: "#FFF7ED",
  },
  payout_approval: {
    label: "Payout Approval",
    icon: "checkmark-done-circle-outline",
    accentColor: "#0F766E",
    badgeBackground: "#F0FDFA",
  },
  rule_change: {
    label: "Rule Change",
    icon: "document-text-outline",
    accentColor: "#4338CA",
    badgeBackground: "#EEF2FF",
  },
};

/**
 * Classifies any backend Circle notification into one of the 9 Zaps Circle
 * notification categories using O(1) table lookup + metadata subtyping.
 *
 * Time: O(1). Space: O(1).
 */
export function resolveNotificationCategory(
  notification: CircleNotification
): CircleNotificationCategory {
  const subtype =
    typeof notification.metadata?.subtype === "string"
      ? notification.metadata.subtype.toLowerCase()
      : "";

  if (subtype === "reminder" || subtype === "contribution_reminder") {
    return "contribution_reminder";
  }
  if (subtype === "rule_change" || subtype === "rules_updated") {
    return "rule_change";
  }
  if (subtype === "new_member" || subtype === "member_joined") {
    return "new_member";
  }

  return (
    NOTIFICATION_CATEGORY_MAP[notification.notification_type] ?? "rule_change"
  );
}

/**
 * Returns icon, badge label, and color palette for a notification.
 *
 * Time: O(1). Space: O(1).
 */
export function getNotificationVisualMeta(
  notification: CircleNotification
): NotificationVisualMeta {
  const category = resolveNotificationCategory(notification);
  return {
    category,
    ...CATEGORY_VISUALS[category],
  };
}

export interface NotificationTargetRoute {
  pathname: string;
  params?: Record<string, string>;
}

/**
 * Computes the in-app Expo Router destination for a circle notification.
 *
 * Time: O(1). Space: O(1).
 */
export function resolveNotificationRoute(
  notification: CircleNotification
): NotificationTargetRoute | null {
  if (!notification.circle_id) return null;
  const encodedCircleId = encodeURIComponent(notification.circle_id);
  const category = resolveNotificationCategory(notification);

  switch (category) {
    case "comment_reaction":
    case "contribution":
    case "goal_completed":
    case "new_member": {
      const activityId =
        typeof notification.metadata?.activity_id === "string"
          ? notification.metadata.activity_id
          : undefined;
      return activityId
        ? {
            pathname: `/circles/${encodedCircleId}/activity`,
            params: { activityId },
          }
        : { pathname: `/circles/${encodedCircleId}/activity` };
    }
    case "contribution_reminder":
      return { pathname: `/circles/${encodedCircleId}/contribute` };
    case "payout_request":
    case "payout_approval": {
      const payoutId =
        notification.metadata?.payout_id !== undefined
          ? String(notification.metadata.payout_id)
          : notification.metadata?.request_id !== undefined
            ? String(notification.metadata.request_id)
            : undefined;
      return payoutId
        ? {
            pathname: `/circles/${encodedCircleId}/payout-history`,
            params: { payoutId },
          }
        : { pathname: `/circles/${encodedCircleId}/payout-history` };
    }
    case "rule_change":
      return { pathname: `/circles/${encodedCircleId}/rules` };
    case "invitation":
    default:
      return { pathname: `/circles/${encodedCircleId}` };
  }
}

/**
 * Marks a single notification as read in an immutable list without cloning
 * when the item is already read or missing.
 *
 * Time: O(n). Space: O(n) on mutation, O(1) on no-op.
 */
export function markNotificationReadInList(
  notifications: readonly CircleNotification[],
  id: string
): { items: CircleNotification[]; changed: boolean } {
  const targetIndex = notifications.findIndex((n) => n.id === id);
  if (targetIndex === -1 || notifications[targetIndex].is_read) {
    return { items: notifications as CircleNotification[], changed: false };
  }

  const next = notifications.slice();
  next[targetIndex] = { ...next[targetIndex], is_read: true };
  return { items: next, changed: true };
}
