export type DeadlineResult =
  { ok: true; deadline: string | null } | { ok: false; error: string };

/**
 * Parses a YYYY-MM-DD input into the end of that day in the user's time zone,
 * as the ISO timestamp the API expects. Blank means no deadline.
 */
export function parseDeadline(input: string, now = new Date()): DeadlineResult {
  const text = input.trim();
  if (!text) return { ok: true, deadline: null };
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return { ok: false, error: "Use the format YYYY-MM-DD." };
  const [year, month, day] = match.slice(1).map(Number);
  const date = new Date(year, month - 1, day, 23, 59, 59, 999);
  // Date rolls 2026-02-30 over into March, so compare the parts back.
  if (
    date.getFullYear() !== year ||
    date.getMonth() !== month - 1 ||
    date.getDate() !== day
  ) {
    return { ok: false, error: "That date does not exist." };
  }
  if (date.getTime() <= now.getTime()) {
    return { ok: false, error: "The deadline cannot be in the past." };
  }
  return { ok: true, deadline: date.toISOString() };
}

export function timeRemaining(deadline: string, now = new Date()): string {
  const ms = new Date(deadline).getTime() - now.getTime();
  if (Number.isNaN(ms)) return "Unknown";
  if (ms <= 0) return "Overdue";
  const minutes = Math.floor(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor((minutes % 1440) / 60);
  if (days > 0) return `${days}d ${hours}h left`;
  if (hours > 0) return `${hours}h ${minutes % 60}m left`;
  return `${Math.max(1, minutes)}m left`;
}
