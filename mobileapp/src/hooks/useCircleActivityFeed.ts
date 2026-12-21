import { useCallback, useEffect, useRef, useState } from "react";
import { fetchCircleActivityFeed } from "../services/circleService";
import {
  ActivityFeedFilter,
  ActivityFeedItem,
  ActivitySelectionMode,
} from "../types/circle";

export interface UseCircleActivityFeedOptions {
  circleId: string;
  selectionMode?: ActivitySelectionMode;
  initialFilters?: ActivityFeedFilter[];
  pageSize?: number;
}

export function useCircleActivityFeed({
  circleId,
  selectionMode = "multi",
  initialFilters = [],
  pageSize = 20,
}: UseCircleActivityFeedOptions) {
  const [items, setItems] = useState<ActivityFeedItem[]>([]);
  const [selectedFilters, setSelectedFilters] =
    useState<ActivityFeedFilter[]>(initialFilters);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [page, setPage] = useState(1);

  const cursorRef = useRef<string | null>(null);
  const pageRef = useRef(1);
  const requestIdRef = useRef(0);
  const hasMoreRef = useRef(false);

  const loadPage = useCallback(
    async (
      filtersToUse: ActivityFeedFilter[],
      options: { cursor: string | null; pageNum: number; append: boolean }
    ) => {
      if (!circleId) return;
      const requestId = ++requestIdRef.current;

      try {
        const result = await fetchCircleActivityFeed(circleId, {
          types: filtersToUse,
          cursor: options.cursor,
          page: options.pageNum,
          limit: pageSize,
        });

        // Ignore stale responses from earlier filter/pagination requests.
        if (requestId !== requestIdRef.current) return;

        cursorRef.current = result.nextCursor;
        pageRef.current = result.page;
        hasMoreRef.current = result.hasMore;

        setPage(result.page);
        setHasMore(result.hasMore);
        setTotal(result.total);
        setItems((prev) =>
          options.append ? [...prev, ...result.items] : result.items
        );
        setError(null);
      } catch (err) {
        if (requestId !== requestIdRef.current) return;
        setError(
          err instanceof Error ? err.message : "Unable to load circle activity."
        );
      }
    },
    [circleId, pageSize]
  );

  const resetAndReload = useCallback(
    async (filtersToUse: ActivityFeedFilter[]) => {
      cursorRef.current = null;
      pageRef.current = 1;
      hasMoreRef.current = false;
      setPage(1);
      setHasMore(false);
      setItems([]);
      setLoading(true);
      await loadPage(filtersToUse, { cursor: null, pageNum: 1, append: false });
      setLoading(false);
    },
    [loadPage]
  );

  useEffect(() => {
    void resetAndReload(selectedFilters);
  }, [circleId, selectedFilters, resetAndReload]);

  const toggleFilter = useCallback(
    (filter: ActivityFeedFilter) => {
      setSelectedFilters((prev) => {
        if (selectionMode === "single") {
          return prev.includes(filter) ? [] : [filter];
        }
        return prev.includes(filter)
          ? prev.filter((item) => item !== filter)
          : [...prev, filter];
      });
    },
    [selectionMode]
  );

  const removeFilter = useCallback((filter: ActivityFeedFilter) => {
    setSelectedFilters((prev) => prev.filter((item) => item !== filter));
  }, []);

  const clearFilters = useCallback(() => {
    setSelectedFilters([]);
  }, []);

  const refresh = useCallback(async () => {
    setRefreshing(true);
    cursorRef.current = null;
    pageRef.current = 1;
    hasMoreRef.current = false;
    await loadPage(selectedFilters, {
      cursor: null,
      pageNum: 1,
      append: false,
    });
    setRefreshing(false);
  }, [loadPage, selectedFilters]);

  const loadMore = useCallback(async () => {
    if (loading || loadingMore || !hasMoreRef.current) return;
    setLoadingMore(true);
    await loadPage(selectedFilters, {
      cursor: cursorRef.current,
      pageNum: pageRef.current + 1,
      append: true,
    });
    setLoadingMore(false);
  }, [loadPage, loading, loadingMore, selectedFilters]);

  const retry = useCallback(() => {
    void resetAndReload(selectedFilters);
  }, [resetAndReload, selectedFilters]);

  return {
    items,
    selectedFilters,
    loading,
    refreshing,
    loadingMore,
    error,
    total,
    hasMore,
    page,
    toggleFilter,
    removeFilter,
    clearFilters,
    setFilters: setSelectedFilters,
    refresh,
    loadMore,
    retry,
  };
}
