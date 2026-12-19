export interface CircleSummary {
  id: string;
  name: string;
  adminUsername: string;
  category: string;
  keywords: string[];
  isPublic: boolean;
  viewerIsMember: boolean;
  memberCount: number;
  maxMembers: number;
  savingsTarget: number;
  progressPercent: number;
  activityScore: number;
  createdAtIso: string;
}

export interface CircleSearchResponse {
  query: string;
  items: CircleSummary[];
  emptyState: "none" | "empty_query" | "no_results";
}

export function filterVisibleCircles(circles: CircleSummary[]): CircleSummary[] {
  return circles.filter((c) => c.isPublic || c.viewerIsMember);
}

export async function searchCircles(
  query: string,
  fetchCircles: (q: string) => Promise<CircleSummary[]>,
): Promise<CircleSearchResponse> {
  const trimmed = query.trim();
  if (!trimmed) {
    return { query: "", items: [], emptyState: "empty_query" };
  }
  const needle = trimmed.toLowerCase();
  const raw = await fetchCircles(trimmed);
  const visible = filterVisibleCircles(raw).filter(
    (c) =>
      c.name.toLowerCase().includes(needle) ||
      c.adminUsername.toLowerCase().includes(needle) ||
      c.category.toLowerCase().includes(needle) ||
      c.keywords.some((kw) => kw.toLowerCase().includes(needle)),
  );
  return {
    query: trimmed,
    items: visible,
    emptyState: visible.length === 0 ? "no_results" : "none",
  };
}
