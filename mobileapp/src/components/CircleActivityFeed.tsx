import React, { useCallback } from "react";
import {
  ActivityIndicator,
  FlatList,
  RefreshControl,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Feather, Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import { fetchCircleActivity } from "../services/circleService";
import { isCircleActivityEvent } from "../services/circleRealtime";
import { useCircleRealtime } from "../hooks/useCircleRealtime";
import { mergeUniqueById } from "../utils/circleOperations";
import type { CircleActivity } from "../types/circleActivity";
import {
  CircleEmptyState,
  CircleErrorState,
  CircleLoadingState,
} from "./CircleStateViews";
import {
  logCircleError,
  toCircleErrorInfo,
  type CircleErrorInfo,
} from "../utils/circleErrors";

interface CircleActivityFeedProps {
  items: ActivityFeedItem[];
  selectedFilters: ActivityFeedFilter[];
  selectionMode?: ActivitySelectionMode;
  loading?: boolean;
  refreshing?: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  error?: string | null;
  viewerRole: CircleRole;
  viewerUserId: string;
  policy?: CirclePolicy;
  headerContent?: React.ReactNode;
  onToggleFilter: (filter: ActivityFeedFilter) => void;
  onRemoveFilter: (filter: ActivityFeedFilter) => void;
  onClearFilters: () => void;
  onRefresh?: () => void;
  /** Optional next step shown when the circle has no activity yet. */
  emptyAction?: { label: string; onPress: () => void };
}

function getActivityVisual(type: ActivityFeedFilter): {
  icon: React.ComponentProps<typeof Ionicons>["name"];
  color: string;
  backgroundColor: string;
  label: string;
} {
  switch (type) {
    case "contributions":
      return {
        icon: "arrow-down-circle",
        color: "#15803D",
        backgroundColor: "#DCFCE7",
        label: "Contribution",
      };
    case "payouts":
      return {
        icon: "arrow-up-circle",
        color: COLORS.primary,
        backgroundColor: "#E6F4F1",
        label: "Payout",
      };
    case "membership_changes":
      return {
        icon: "people",
        color: "#7C3AED",
        backgroundColor: "#EDE9FE",
        label: "Membership",
      };
    case "comments":
      return {
        icon: "chatbubble-ellipses",
        color: "#2563EB",
        backgroundColor: "#DBEAFE",
        label: "Comment",
      };
    case "goals":
      return {
        icon: "flag",
        color: "#0F766E",
        backgroundColor: "#CCFBF1",
        label: "Goal",
      };
    case "announcements":
    default:
      return {
        icon: "megaphone",
        color: "#D97706",
        backgroundColor: "#FEF3C7",
        label: "Announcement",
      };
  }
}

function StandardActivityRow({
  item,
  onPress,
}: {
  item: ActivityFeedItem;
  onPress?: () => void;
}) {
  const visual = getActivityVisual(item.type);
  const isTxLinkable = Boolean(
    item.transactionId &&
      (item.type === "contributions" || item.type === "payouts") &&
      onPress
  );

  const formattedTime = formatDate(item.timestamp, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });

  const content = (
    <View style={styles.activityCard}>
      <View
        style={[
          styles.iconCircle,
          { backgroundColor: visual.backgroundColor },
        ]}
      >
        <Ionicons name={visual.icon} size={20} color={visual.color} />
      </View>

      <View style={styles.activityBody}>
        <View style={styles.activityTopRow}>
          <Text style={styles.activityTitle} numberOfLines={1}>
            {item.title}
          </Text>
          {item.amount && item.asset ? (
            <Text style={[styles.activityAmount, { color: visual.color }]}>
              {item.type === "payouts" ? "−" : "+"}
              {item.amount} {item.asset}
            </Text>
          ) : null}
        </View>
        <Text style={styles.activitySummary} numberOfLines={2}>
          {item.summary}
        </Text>
        <View style={styles.activityMetaRow}>
          <Text style={styles.activityMeta}>
            {item.actorName} · {formattedTime}
          </Text>
          <View style={styles.typeChip}>
            <Text style={styles.typeChipText}>{visual.label}</Text>
          </View>
        </View>
      </View>

      {isTxLinkable ? (
        <Ionicons name="chevron-forward" size={18} color="#9CA3AF" />
      ) : null}
    </View>
  );

  if (isTxLinkable) {
    return (
      <TouchableOpacity
        onPress={onPress}
        activeOpacity={0.75}
        accessibilityRole="button"
        accessibilityLabel={`Open details for ${item.title}`}
        testID={`activity-tx-row-${item.id}`}
      >
        {content}
      </TouchableOpacity>
    );
  }

  return content;
}

export function CircleActivityFeed({
  items,
  selectedFilters,
  selectionMode = "multi",
  loading = false,
  refreshing = false,
  loadingMore = false,
  hasMore = false,
  error = null,
  viewerRole,
  viewerUserId,
  policy = DEFAULT_CIRCLE_POLICY,
  headerContent,
  onToggleFilter,
  onRemoveFilter,
  onClearFilters,
  onRefresh,
  emptyAction,
}: CircleActivityFeedProps) {
  const requestId = useRef(0);
  const [activities, setActivities] = useState<CircleActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<CircleErrorInfo | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const renderItem = useCallback(
    ({ item }: { item: ActivityFeedItem }) => {
      if (item.type === "announcements") {
        const announcement: CircleAnnouncement = item.announcement ?? {
          id: item.id,
          circleId: item.circleId,
          title: item.title,
          body: item.summary,
          author: {
            id:
              typeof item.metadata?.authorId === "string"
                ? item.metadata.authorId
                : "",
            displayName: item.actorName,
            role: item.actorRole ?? "admin",
          },
          publishedAt: item.timestamp,
          isPinned: Boolean(item.metadata?.isPinned),
        };

      if (isInitialLoad) {
        setLoading(true);
        setError(null);
        setCursor(null);
        setActivities([]);
      }

      try {
        const page = await fetchCircleActivity(
          circleId,
          append ? cursor : null,
          20
        );
        if (currentRequestId !== requestId.current) return;

        if (append) {
          setActivities((prev) => [...prev, ...page.activities]);
        } else {
          setActivities(page.activities);
        }
        setCursor(page.cursor);
        setHasMore(page.has_more);
      } catch (loadError) {
        if (currentRequestId !== requestId.current) return;
        logCircleError("circle activity load", loadError);
        setError(toCircleErrorInfo(loadError));
      } finally {
        if (currentRequestId === requestId.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }

      return (
        <View style={styles.rowWrap}>
          <StandardActivityRow
            item={item}
            onPress={
              onPressTransaction ? () => onPressTransaction(item) : undefined
            }
          />
        </View>
      );
    },
    [
      onDeleteAnnouncement,
      onEditAnnouncement,
      onPressTransaction,
      policy,
      viewerRole,
      viewerUserId,
    ]
  );

  useEffect(() => {
    void loadActivities();
    return () => {
      requestId.current += 1;
    };
  }, [circleId]);

  // Silent refresh of the first page for live updates and the polling fallback.
  // Fresh items go first and existing items are kept once each (deduped by id),
  // so the list is never cleared and no activity appears twice.
  const refreshInFlight = useRef(false);
  const refreshPending = useRef(false);
  const refreshFirstPage = useCallback(async () => {
    if (refreshInFlight.current) {
      refreshPending.current = true;
      return;
    }
    refreshInFlight.current = true;
    try {
      const page = await fetchCircleActivity(circleId, null, 20);
      setActivities((prev) => mergeUniqueById(page.activities, prev));
      setError(null);
    } catch (refreshError) {
      // Keep the list on screen; the next event or fallback tick retries.
      logCircleError("circle activity refresh", refreshError);
    } finally {
      refreshInFlight.current = false;
      if (refreshPending.current) {
        refreshPending.current = false;
        void refreshFirstPage();
      }
    }
  }, [circleId]);

  const { status: realtimeStatus } = useCircleRealtime({
    circleId,
    onEvent: (event) => {
      if (isCircleActivityEvent(event.type)) void refreshFirstPage();
    },
    onFallbackRefresh: () => void refreshFirstPage(),
  });

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadActivities(false);
    onRefresh?.();
  };

  const handleLoadMore = async () => {
    if (hasMore && !loadingMore && !loading) {
      setLoadingMore(true);
      await loadActivities(true);
    }
  };

  if (loading) {
    return <CircleLoadingState label="Loading activities..." />;
  }

  if (error && activities.length === 0) {
    return (
      <CircleErrorState error={error} onRetry={() => void loadActivities()} />
    );
  }

    return (
      <CircleEmptyState
        icon="chatbubbles-outline"
        title="No activity yet"
        message="Joins, contributions, goals and payouts will appear here as the circle gets going."
        actionLabel={emptyAction?.label}
        onAction={emptyAction?.onPress}
      />
    );
  };

  return (
    <>
      {realtimeStatus === "reconnecting" ? (
        <Text style={styles.liveBanner} accessibilityRole="text">
          Reconnecting to live updates. Showing the latest activity.
        </Text>
      ) : null}
      <FlatList
        data={activities}
        keyExtractor={(item) => item.id}
        renderItem={({ item }) => (
          <ActivityItem
            activity={item}
            onPress={() => onActivityPress?.(item)}
          />
        )}
        onRefresh={handleRefresh}
        refreshing={refreshing}
        onEndReached={handleLoadMore}
        onEndReachedThreshold={0.3}
        ListFooterComponent={
          loadingMore ? (
            <View
              style={styles.footerLoader}
              accessibilityRole="status"
              accessibilityLabel="Loading more activities"
            >
              <ActivityIndicator size="small" color={COLORS.primary} />
            </View>
          ) : null
        }
        scrollIndicatorInsets={{ right: 1 }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  liveBanner: {
    paddingHorizontal: 16,
    paddingVertical: 8,
    fontSize: 13,
    color: "#666",
    backgroundColor: "#FFF7E6",
    textAlign: "center",
  },
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    minHeight: 200,
  },
  headerBlock: {
    paddingBottom: 8,
  },
  feedHeadingRow: {
    paddingHorizontal: 20,
    paddingTop: 16,
    paddingBottom: 4,
  },
  feedHeading: {
    fontSize: 17,
    fontFamily: "Outfit_700Bold",
    color: COLORS.black,
  },
  rowWrap: {
    paddingHorizontal: 20,
    paddingVertical: 6,
  },
  activityCard: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 14,
    borderRadius: 16,
    backgroundColor: "#FAFAFA",
    borderWidth: 1,
    borderColor: "#EFEFEF",
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  activityBody: {
    flex: 1,
    gap: 4,
  },
  activityTopRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  activityTitle: {
    flex: 1,
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.black,
  },
  activityAmount: {
    fontSize: 13,
    fontFamily: "Outfit_700Bold",
  },
  activitySummary: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#4B5563",
    lineHeight: 18,
  },
  activityMetaRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginTop: 2,
  },
  activityMeta: {
    flex: 1,
    fontSize: 11,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  typeChip: {
    backgroundColor: "#F3F4F6",
    borderRadius: 100,
    paddingHorizontal: 8,
    paddingVertical: 2,
  },
  typeChipText: {
    fontSize: 10,
    fontFamily: "Outfit_600SemiBold",
    color: "#4B5563",
  },
  footerLoader: {
    paddingVertical: 18,
    alignItems: "center",
  },
  loadMoreBtn: {
    marginHorizontal: 20,
    marginTop: 8,
    paddingVertical: 12,
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: COLORS.primary,
    alignItems: "center",
  },
  loadMoreText: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  stateBox: {
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    paddingVertical: 48,
    gap: 10,
  },
  stateTitle: {
    fontSize: 17,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
    textAlign: "center",
  },
  stateSubtitle: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
    textAlign: "center",
    lineHeight: 19,
  },
  stateActionBtn: {
    marginTop: 6,
    backgroundColor: COLORS.primary,
    borderRadius: 100,
    paddingHorizontal: 20,
    paddingVertical: 11,
  },
  stateActionText: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
  },
});
