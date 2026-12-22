/**
 * circleMembers.ts
 *
 * Pure helpers for the member list and profile screens.
 */

import { toCircleErrorInfo, type CircleErrorInfo } from "./circleErrors";
import { shortAddress } from "./circleInvitations";
import type {
  CircleMember,
  CircleMemberRole,
  MemberContributionStatus,
} from "../types/circleMember";

export function memberDisplayName(
  member: Pick<CircleMember, "display_name" | "username" | "address">
): string {
  return (
    member.display_name ||
    (member.username ? `@${member.username}` : shortAddress(member.address))
  );
}

export function memberHandle(
  member: Pick<CircleMember, "username">
): string | null {
  return member.username ? `@${member.username}` : null;
}

const ROLE_LABELS: Record<CircleMemberRole, string> = {
  admin: "Admin",
  moderator: "Moderator",
  member: "Member",
};

export function memberRoleLabel(role: CircleMemberRole): string {
  return ROLE_LABELS[role];
}

export interface ContributionStatusMeta {
  label: string;
  color: string;
  background: string;
}

const STATUS_META: Record<MemberContributionStatus, ContributionStatusMeta> = {
  up_to_date: { label: "Up to date", color: "#14804A", background: "#EAF7EF" },
  due: { label: "Due", color: "#B45309", background: "#FEF3C7" },
  overdue: { label: "Overdue", color: "#B42318", background: "#FEE4E2" },
};

export function contributionStatusMeta(
  status: MemberContributionStatus
): ContributionStatusMeta {
  return STATUS_META[status];
}

export function formatJoinedDate(joinedAt: string | null): string | null {
  if (!joinedAt) return null;
  const date = new Date(joinedAt);
  return Number.isNaN(date.getTime()) ? null : date.toLocaleDateString();
}

/** Append `next` to `prev`, skipping addresses that are already listed. */
export function mergeMembers(
  prev: readonly CircleMember[],
  next: readonly CircleMember[]
): CircleMember[] {
  const seen = new Set(prev.map((member) => member.address));
  const merged = [...prev];
  for (const member of next) {
    if (!seen.has(member.address)) {
      seen.add(member.address);
      merged.push(member);
    }
  }
  return merged;
}

/** Error copy for the member screens; privacy refusals get a clear reason. */
export function memberListError(error: unknown): CircleErrorInfo {
  const info = toCircleErrorInfo(error);
  return info.kind === "forbidden"
    ? {
        ...info,
        title: "Members only",
        message: "Only members of this circle can see who else is in it.",
      }
    : info;
}

/** "Confirmed", "Pending"... for a backend contribution status. */
export function contributionActivityLabel(status: string): string {
  const clean = status.trim().replace(/_/g, " ").toLowerCase();
  return clean ? clean.charAt(0).toUpperCase() + clean.slice(1) : "Unknown";
}

/** "100 USDC" (or just the amount when the asset is not recorded). */
export function formatContributionAmount(
  amount: string,
  asset: string | null
): string {
  return asset ? `${amount} ${asset}` : amount;
}
