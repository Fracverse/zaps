/**
 * circleErrors.ts
 *
 * Single place that turns any error raised by a circle screen or service into
 * user-facing copy. Circle screens must never render raw error text: messages
 * can contain stack traces, SQL/internal details, or network-library wording.
 *
 * - Known backend error codes (snake_case `error` field) map to fixed copy.
 * - HTTP status codes map to a generic message for that class of failure.
 * - Network failures (fetch TypeError, offline) map to a connectivity message.
 * - The raw detail is logged with `logCircleError` for debugging only.
 */

export type CircleErrorKind =
  | "network"
  | "unauthorized"
  | "forbidden"
  | "not_found"
  | "conflict"
  | "rate_limited"
  | "server"
  | "invalid_response"
  | "unknown";

export interface CircleErrorInfo {
  kind: CircleErrorKind;
  /** Short heading suitable for an error card. */
  title: string;
  /** Explanation plus, where useful, what the user can do next. */
  message: string;
  /** Whether a retry button should be offered. */
  retryable: boolean;
  statusCode?: number;
}

/** Fixed copy for backend error codes that have a clear user meaning. */
const KNOWN_CODE_MESSAGES: Record<string, string> = {
  invitation_expired:
    "This invitation has expired. Ask the circle owner for a new one.",
  invitation_required:
    "This circle is invite-only. Ask a member for an invitation.",
  already_member: "You are already a member of this circle.",
  member_limit_reached: "This circle is full right now.",
  circle_not_found: "This circle could not be found. It may have been removed.",
  private_circle_direct_join_disabled:
    "This is a private circle. Request to join instead.",
  request_already_reviewed:
    "This membership request has already been reviewed.",
  already_approved: "This has already been approved.",
  duplicate_contribution: "This contribution was already recorded.",
  pending_obligations:
    "This action can't be completed while there are outstanding contributions.",
  insufficient_balance: "Your wallet balance is too low for this transaction.",
  insufficient_funds: "Your wallet balance is too low for this transaction.",
  transaction_failed:
    "The transaction did not go through. No funds were moved. Please try again.",
  horizon_unavailable:
    "The Stellar network is busy right now. Please try again shortly.",
  share_link_expired: "This link has expired. Ask for a new one.",
  denied_expired: "This request has expired.",
  insufficient_permission: "You don't have permission to do this.",
  invalid_invitee:
    "That user can't be invited. Check the details and try again.",
  invitee_required: "Choose a user to invite.",
  cannot_invite_self: "You can't invite yourself to your own circle.",
  invitation_revoked: "This invitation was withdrawn by the circle.",
  invitation_exhausted: "This invitation link has reached its limit.",
  invitation_already_accepted: "This invitation has already been accepted.",
  invitation_already_declined: "This invitation was already declined.",
  not_invitation_recipient: "This invitation was sent to a different user.",
  invitation_not_found: "This invitation could not be found.",
};

const NETWORK_MESSAGE =
  "No connection. Check your internet connection and try again.";

interface ErrorLike {
  statusCode?: unknown;
  status?: unknown;
  message?: unknown;
  name?: unknown;
  body?: unknown;
}

function readStatus(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as ErrorLike;
  const value = candidate.statusCode ?? candidate.status;
  return typeof value === "number" && Number.isInteger(value)
    ? value
    : undefined;
}

/** Recognise connectivity failures from fetch/RN networking without trusting their text. */
function isNetworkFailure(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const candidate = error as ErrorLike;
  if (candidate.name === "TypeError" && readStatus(error) === undefined) {
    return true;
  }
  const text = typeof candidate.message === "string" ? candidate.message : "";
  return /network request failed|network error|failed to fetch|offline|timed out|timeout/i.test(
    text
  );
}

/** Known backend code from an error's `error` field, if the code is in our table. */
function readKnownCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as ErrorLike;
  const body = candidate.body;
  const code =
    body && typeof body === "object" && "error" in body
      ? (body as { error?: unknown }).error
      : undefined;
  if (typeof code === "string" && code in KNOWN_CODE_MESSAGES) return code;
  // Services that flatten the body into `message` still carry the bare code.
  const message =
    typeof candidate.message === "string" ? candidate.message.trim() : "";
  return message in KNOWN_CODE_MESSAGES ? message : undefined;
}

const KIND_COPY: Record<
  CircleErrorKind,
  { title: string; message: string; retryable: boolean }
> = {
  network: {
    title: "You're offline",
    message: NETWORK_MESSAGE,
    retryable: true,
  },
  unauthorized: {
    title: "Sign in required",
    message: "Your session has ended. Sign in again to continue.",
    retryable: false,
  },
  forbidden: {
    title: "Not allowed",
    message: "You don't have permission to see this circle content.",
    retryable: false,
  },
  not_found: {
    title: "Not found",
    message:
      "This circle or item could not be found. It may have been removed.",
    retryable: false,
  },
  conflict: {
    title: "Couldn't complete that",
    message:
      "This conflicts with the circle's current state. Refresh and try again.",
    retryable: true,
  },
  rate_limited: {
    title: "Too many requests",
    message: "You're going a bit fast. Wait a moment, then try again.",
    retryable: true,
  },
  server: {
    title: "Something went wrong",
    message: "We couldn't load this right now. Please try again in a moment.",
    retryable: true,
  },
  invalid_response: {
    title: "Something went wrong",
    message: "We received an unexpected response. Please try again.",
    retryable: true,
  },
  unknown: {
    title: "Something went wrong",
    message: "We couldn't complete that. Please try again.",
    retryable: true,
  },
};

function kindFromStatus(status: number): CircleErrorKind {
  if (status === 401) return "unauthorized";
  if (status === 403) return "forbidden";
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "server";
  return "unknown";
}

/**
 * Map any thrown value to user-facing circle error copy.
 * Never returns raw error text: the returned `message` is always fixed copy.
 */
export function toCircleErrorInfo(error: unknown): CircleErrorInfo {
  const statusCode = readStatus(error);
  const knownCode = readKnownCode(error);

  let kind: CircleErrorKind;
  if (knownCode) {
    const knownKind =
      statusCode !== undefined ? kindFromStatus(statusCode) : "unknown";
    const retryable =
      knownKind === "server" ||
      knownKind === "rate_limited" ||
      knownCode === "transaction_failed" ||
      knownCode === "horizon_unavailable";
    return {
      kind: knownKind,
      title: KIND_COPY[knownKind].title,
      message: KNOWN_CODE_MESSAGES[knownCode],
      retryable,
      statusCode,
    };
  }

  if (statusCode !== undefined) {
    kind = kindFromStatus(statusCode);
  } else if (isNetworkFailure(error)) {
    kind = "network";
  } else if (error instanceof SyntaxError) {
    kind = "invalid_response";
  } else {
    kind = "unknown";
  }

  const copy = KIND_COPY[kind];
  return {
    kind,
    title: copy.title,
    message: copy.message,
    retryable: copy.retryable,
    statusCode,
  };
}

/**
 * Log the raw error detail for developers. Never shown to users.
 * `context` names the screen or action, e.g. "circle activity load".
 */
export function logCircleError(context: string, error: unknown): void {
  const detail =
    error instanceof Error
      ? { name: error.name, message: error.message, stack: error.stack }
      : { value: error };
  console.warn(`[circles] ${context} failed`, detail);
}

/** Error copy for a screen opened without a circle id (a route/navigation problem). */
export const MISSING_CIRCLE_ERROR: CircleErrorInfo = {
  kind: "not_found",
  title: "Circle not found",
  message: "We couldn't find this circle. Go back and open it again.",
  retryable: false,
};

/**
 * Log the raw detail and return the user-facing message for a circle error.
 * Use in catch blocks that store a string message in component state.
 */
export function circleErrorMessage(error: unknown, context: string): string {
  logCircleError(context, error);
  return toCircleErrorInfo(error).message;
}
