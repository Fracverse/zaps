import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Image,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import { CircleServiceError, fetchCircleActivity } from "../services/circleService";
import type { CircleActivity } from "../types/circleActivity";

interface CircleActivityFeedProps {
  circleId: string;
  onActivityPress?: (activity: CircleActivity) => void;
  onRefresh?: () => void;
}

function getActivityIcon(
  activityType: CircleActivity["activity_type"]
): keyof typeof Ionicons.glyphMap {
  switch (activityType) {
    case "MEMBER_JOINED":
      return "person-add-outline";
    case "CONTRIBUTION_MADE":
      return "wallet-outline";
    case "GOAL_ACHIEVED":
      return "checkmark-circle-outline";
    case "INFO_UPDATED":
      return "create-outline";
    case "PAYOUT_COMPLETED":
      return "send-outline";
    case "MEMBER_POSTED":
      return "chatbox-outline";
    default:
      return "information-circle-outline";
  }
}

function getActivityDescription(activity: CircleActivity): string {
  switch (activity.activity_type) {
    case "MEMBER_JOINED":
      return `${activity.actor_display_name} joined the circle`;
    case "CONTRIBUTION_MADE":
      return `${activity.actor_display_name} made a contribution`;
    case "GOAL_ACHIEVED":
      return "Circle goal has been achieved!";
    case "INFO_UPDATED":
      return `${activity.actor_display_name} updated circle information`;
    case "PAYOUT_COMPLETED":
      return "Circle payout completed";
    case "MEMBER_POSTED":
      return `${activity.actor_display_name} posted an update`;
    default:
      return activity.description;
  }
}

function ActivityItem({
  activity,
  onPress,
}: {
  activity: CircleActivity;
  onPress?: () => void;
}) {
  const icon = getActivityIcon(activity.activity_type);
  const timestamp = new Date(activity.created_at);
  const timeAgo = getTimeAgo(timestamp);

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`Activity: ${getActivityDescription(activity)}`}
      accessibilityHint={`${activity.comment_count} comments, ${activity.reaction_count} reactions`}
      onPress={onPress}
      activeOpacity={0.6}
      style={styles.activityItem}
    >
      <View style={styles.activityContent}>
        <View style={styles.iconContainer}>
          <Ionicons
            name={icon}
            size={20}
            color={COLORS.primary}
            accessibilityHidden={true}
          />
        </View>
        <View style={styles.activityBody}>
          <Text style={styles.activityText}>
            {getActivityDescription(activity)}
          </Text>
          <Text style={styles.timestamp}>{timeAgo}</Text>
        </View>
      </View>

      <View style={styles.activityMeta}>
        <View style={styles.metaItem}>
          <Ionicons
            name="chatbox-outline"
            size={14}
            color="#999"
            accessibilityHidden={true}
          />
          <Text style={styles.metaText}>{activity.comment_count}</Text>
        </View>
        <View style={styles.metaItem}>
          <Ionicons
            name="heart-outline"
            size={14}
            color="#999"
            accessibilityHidden={true}
          />
          <Text style={styles.metaText}>{activity.reaction_count}</Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

export function CircleActivityFeed({
  circleId,
  onActivityPress,
  onRefresh,
}: CircleActivityFeedProps) {
  const requestId = useRef(0);
  const [activities, setActivities] = useState<CircleActivity[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [cursor, setCursor] = useState<string | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);

  const loadActivities = useCallback(
    async (append: boolean = false) => {
      const currentRequestId = ++requestId.current;
      const isInitialLoad = !append;

      if (isInitialLoad) {
        setLoading(true);
        setError("");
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
        setError(
          loadError instanceof CircleServiceError
            ? loadError.message
            : loadError instanceof Error
              ? loadError.message
              : "Unable to load activities"
        );
      } finally {
        if (currentRequestId === requestId.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [circleId, cursor]
  );

  useEffect(() => {
    void loadActivities();
    return () => {
      requestId.current += 1;
    };
  }, [circleId]);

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
    return (
      <View
        style={styles.centered}
        accessibilityRole="status"
        accessibilityLabel="Loading activities"
      >
        <ActivityIndicator size="large" color={COLORS.primary} />
        <Text style={styles.loadingText}>Loading activities...</Text>
      </View>
    );
  }

  if (error && activities.length === 0) {
    return (
      <View
        style={styles.centered}
        accessibilityRole="alert"
        accessibilityLabel="Error loading activities"
      >
        <Ionicons
          name="alert-circle-outline"
          size={44}
          color={COLORS.primary}
          accessibilityHidden={true}
        />
        <Text style={styles.errorText}>{error}</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Retry loading activities"
          onPress={() => void loadActivities()}
          style={styles.retryButton}
        >
          <Text style={styles.retryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (activities.length === 0) {
    return (
      <View
        style={styles.centered}
        accessibilityRole="status"
        accessibilityLabel="No activities"
      >
        <Ionicons
          name="inbox-outline"
          size={44}
          color="#CCC"
          accessibilityHidden={true}
        />
        <Text style={styles.emptyText}>No activities yet</Text>
      </View>
    );
  }

  return (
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
  );
}

function getTimeAgo(date: Date): string {
  const seconds = Math.floor((new Date().getTime() - date.getTime()) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
    minHeight: 200,
  },
  loadingText: {
    marginTop: 12,
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
  },
  errorText: {
    marginTop: 12,
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  retryButtonText: {
    color: COLORS.white,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 14,
  },
  emptyText: {
    marginTop: 12,
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
  },
  activityItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
  },
  activityContent: {
    flex: 1,
    flexDirection: "row",
    alignItems: "flex-start",
    marginRight: 12,
  },
  iconContainer: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: "#E6F5E9",
    justifyContent: "center",
    alignItems: "center",
    marginRight: 12,
  },
  activityBody: {
    flex: 1,
  },
  activityText: {
    color: "#333",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
    lineHeight: 20,
  },
  timestamp: {
    marginTop: 4,
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  activityMeta: {
    flexDirection: "row",
    gap: 12,
  },
  metaItem: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
  },
  metaText: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  footerLoader: {
    paddingVertical: 12,
    alignItems: "center",
  },
});
