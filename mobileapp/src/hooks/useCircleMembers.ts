import { useCallback, useEffect, useRef, useState } from "react";
import {
  fetchCircleMembers,
  MEMBERS_PAGE_SIZE,
} from "../services/circleMembers";
import type { CircleMember } from "../types/circleMember";
import { logCircleError, type CircleErrorInfo } from "../utils/circleErrors";
import { memberListError, mergeMembers } from "../utils/circleMembers";

export interface UseCircleMembersOptions {
  circleId?: string;
  pageSize?: number;
}

/** Paginated circle member list backed by GET /api/circles/:id/members. */
export function useCircleMembers({
  circleId,
  pageSize = MEMBERS_PAGE_SIZE,
}: UseCircleMembersOptions) {
  const [members, setMembers] = useState<CircleMember[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<CircleErrorInfo | null>(null);
  const [loadMoreFailed, setLoadMoreFailed] = useState(false);

  const pageRef = useRef(1);
  const requestIdRef = useRef(0);

  const load = useCallback(
    async (page: number, append: boolean): Promise<void> => {
      if (!circleId) return;
      const requestId = ++requestIdRef.current;
      try {
        const result = await fetchCircleMembers(circleId, {
          page,
          perPage: pageSize,
        });
        // Ignore responses from a superseded request (refresh, circle change).
        if (requestId !== requestIdRef.current) return;
        pageRef.current = page;
        setTotal(result.total);
        setHasMore(result.has_more);
        setMembers((prev) =>
          append ? mergeMembers(prev, result.members) : result.members
        );
        setError(null);
        setLoadMoreFailed(false);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        logCircleError("circle members load", err);
        if (append) {
          setLoadMoreFailed(true);
        } else {
          setError(memberListError(err));
        }
      }
    },
    [circleId, pageSize]
  );

  const reload = useCallback(async () => {
    setLoading(true);
    await load(1, false);
    setLoading(false);
  }, [load]);

  useEffect(() => {
    void reload();
    return () => {
      requestIdRef.current += 1;
    };
  }, [reload]);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    await load(1, false);
    setRefreshing(false);
  }, [load]);

  const loadMore = useCallback(async () => {
    if (loading || refreshing || loadingMore || !hasMore) return;
    setLoadingMore(true);
    await load(pageRef.current + 1, true);
    setLoadingMore(false);
  }, [hasMore, load, loading, loadingMore, refreshing]);

  return {
    members,
    total,
    hasMore,
    loading,
    refreshing,
    loadingMore,
    error,
    loadMoreFailed,
    reload,
    refresh,
    loadMore,
  };
}
