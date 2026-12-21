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
import {
  ActivityFeedFilter,
  ActivityFeedItem,
  ActivitySelectionMode,
  CircleAnnouncement,
  CirclePolicy,
  CircleRole,
  DEFAULT_CIRCLE_POLICY,
} from "../types/circle";
import { formatDate } from "../utils/formatting";
import { CircleActivityFeedFilters } from "./CircleActivityFeedFilters";
import { CircleAnnouncementCard } from "./CircleAnnouncementCard";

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
  onLoadMore?: () => void;
  onRetry?: () => void;
  onPressTransaction?: (item: ActivityFeedItem) => void;
  onEditAnnouncement?: (announcement: CircleAnnouncement) => void;
  onDeleteAnnouncement?: (announcement: CircleAnnouncement) => void;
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
  onLoadMore,
  onRetry,
  onPressTransaction,
  onEditAnnouncement,
  onDeleteAnnouncement,
}: CircleActivityFeedProps) {
  const hasActiveFilters = selectedFilters.length > 0;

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

        return (
          <View style={styles.rowWrap}>
            <CircleAnnouncementCard
              announcement={announcement}
              viewerRole={viewerRole}
              viewerUserId={viewerUserId}
              policy={policy}
              onEdit={item.announcement ? onEditAnnouncement : undefined}
              onDelete={item.announcement ? onDeleteAnnouncement : undefined}
            />
          </View>
        );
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

  const ListHeader = (
    <View style={styles.headerBlock}>
      {headerContent}
      <View style={styles.feedHeadingRow}>
        <Text style={styles.feedHeading}>Activity Feed</Text>
      </View>
      <CircleActivityFeedFilters
        selectedFilters={selectedFilters}
        selectionMode={selectionMode}
        onToggleFilter={onToggleFilter}
        onRemoveFilter={onRemoveFilter}
        onClearAll={onClearFilters}
      />
    </View>
  );

  const ListFooter = () => {
    if (loadingMore) {
      return (
        <View style={styles.footerLoader}>
          <ActivityIndicator size="small" color={COLORS.primary} />
        </View>
      );
    }
    if (hasMore && onLoadMore && items.length > 0) {
      return (
        <TouchableOpacity
          style={styles.loadMoreBtn}
          onPress={onLoadMore}
          accessibilityRole="button"
          testID="load-more-activity-button"
        >
          <Text style={styles.loadMoreText}>Load more activity</Text>
        </TouchableOpacity>
      );
    }
    return null;
  };

  const ListEmpty = () => {
    if (loading) {
      return (
        <View style={styles.stateBox} testID="activity-loading-state">
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.stateSubtitle}>Loading circle activity…</Text>
        </View>
      );
    }

    if (error) {
      return (
        <View style={styles.stateBox} testID="activity-error-state">
          <Ionicons name="cloud-offline-outline" size={40} color="#9CA3AF" />
          <Text style={styles.stateTitle}>Unable to load activity</Text>
          <Text style={styles.stateSubtitle}>{error}</Text>
          {onRetry ? (
            <TouchableOpacity
              style={styles.stateActionBtn}
              onPress={onRetry}
              accessibilityRole="button"
            >
              <Text style={styles.stateActionText}>Retry</Text>
            </TouchableOpacity>
          ) : null}
        </View>
      );
    }

    return (
      <View style={styles.stateBox} testID="activity-empty-state">
        <Feather name="inbox" size={44} color="#D1D5DB" />
        <Text style={styles.stateTitle}>
          {hasActiveFilters
            ? "No matching activity found"
            : "No activity yet"}
        </Text>
        <Text style={styles.stateSubtitle}>
          {hasActiveFilters
            ? "No circle activity matches the selected filters. Try removing a filter or clearing all filters."
            : "Contributions, announcements, goals, and payouts will appear here."}
        </Text>
        {hasActiveFilters ? (
          <TouchableOpacity
            style={styles.stateActionBtn}
            onPress={onClearFilters}
            accessibilityRole="button"
            testID="empty-state-clear-filters-button"
          >
            <Text style={styles.stateActionText}>Clear filters</Text>
          </TouchableOpacity>
        ) : null}
      </View>
    );
  };

  return (
    <FlatList
      data={items}
      keyExtractor={(item) => item.id}
      renderItem={renderItem}
      ListHeaderComponent={ListHeader}
      ListEmptyComponent={ListEmpty}
      ListFooterComponent={ListFooter}
      contentContainerStyle={styles.listContent}
      showsVerticalScrollIndicator={false}
      onEndReached={hasMore && !loading && !loadingMore ? onLoadMore : undefined}
      onEndReachedThreshold={0.3}
      refreshControl={
        onRefresh ? (
          <RefreshControl
            refreshing={refreshing}
            onRefresh={onRefresh}
            tintColor={COLORS.primary}
            colors={[COLORS.primary]}
          />
        ) : undefined
      }
    />
  );
}

const styles = StyleSheet.create({
  listContent: {
    paddingBottom: 32,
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
