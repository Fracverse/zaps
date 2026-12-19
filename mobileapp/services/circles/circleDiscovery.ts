import type { CircleSummary } from "./circleSearch.ts";

export type CircleSortOption =
  | "recently_created"
  | "most_members"
  | "most_active"
  | "highest_progress";

export interface CircleFilterOptions {
  category?: string;
  publicOnly?: boolean;
  hasAvailableMembership?: boolean;
  minSavingsTarget?: number;
  maxSavingsTarget?: number;
  minMembers?: number;
}

export function resetCircleFilters(): CircleFilterOptions {
  return {};
}

export function filterAndSortCircles(
  circles: CircleSummary[],
  filters: CircleFilterOptions,
  sortBy: CircleSortOption = "recently_created",
  page = 1,
  pageSize = 20,
): { items: CircleSummary[]; page: number; total: number } {
  const filtered = circles.filter((c) => {
    if (filters.category && c.category !== filters.category) return false;
    if (filters.publicOnly && !c.isPublic) return false;
    if (filters.hasAvailableMembership && c.memberCount >= c.maxMembers) return false;
    if (filters.minSavingsTarget !== undefined && c.savingsTarget < filters.minSavingsTarget) return false;
    if (filters.maxSavingsTarget !== undefined && c.savingsTarget > filters.maxSavingsTarget) return false;
    if (filters.minMembers !== undefined && c.memberCount < filters.minMembers) return false;
    return true;
  });

  const sorted = [...filtered].sort((a, b) => {
    switch (sortBy) {
      case "most_members":
        return b.memberCount - a.memberCount;
      case "most_active":
        return b.activityScore - a.activityScore;
      case "highest_progress":
        return b.progressPercent - a.progressPercent;
      case "recently_created":
      default:
        return b.createdAtIso.localeCompare(a.createdAtIso);
    }
  });

  const start = Math.max(0, (page - 1) * pageSize);
  return {
    items: sorted.slice(start, start + pageSize),
    page,
    total: sorted.length,
  };
}
