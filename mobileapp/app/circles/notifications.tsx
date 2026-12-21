import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "../../src/components/Button";
import { COLORS } from "../../src/constants/colors";
import {
  CircleServiceError,
  fetchCircleNotifications,
  fetchCircleUnreadNotificationCount,
  markAllCircleNotificationsRead,
  markCircleNotificationRead,
} from "../../src/services/circleService";
import type { CircleNotification } from "../../src/types/circle";
import {
  getNotificationVisualMeta,
  markNotificationReadInList,
  mergeUniqueById,
  resolveNotificationRoute,
} from "../../src/utils/circleOperations";
import { circleErrorMessage } from "../../src/utils/circleErrors";

type NotificationTab = "ALL" | "UNREAD";

function formatRelativeTimestamp(isoDate: string): string {
  const timestamp = new Date(isoDate).getTime();
  if (Number.isNaN(timestamp)) return "";
  const diffSeconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSeconds < 60) return "Just now";
  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}m ago`;
  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays < 7) return `${diffDays}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

export default function CircleNotificationCenterScreen() {
  const router = useRouter();
  const requestSeq = useRef(0);

  const [notifications, setNotifications] = useState<CircleNotification[]>([]);
  const [activeTab, setActiveTab] = useState<NotificationTab>("ALL");
  const [unreadCount, setUnreadCount] = useState(0);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [markingAll, setMarkingAll] = useState(false);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);

  const loadNotifications = useCallback(
    async (tab: NotificationTab, nextPage: number, append: boolean) => {
      const currentSeq = ++requestSeq.current;
      if (!append) {
        setError("");
        setUnauthorized(false);
      }

      try {
        const unreadOnly = tab === "UNREAD";
        const [pageData, count] = await Promise.all([
          fetchCircleNotifications({
            page: nextPage,
            perPage: 20,
            unreadOnly,
          }),
          append
            ? Promise.resolve(null)
            : fetchCircleUnreadNotificationCount().catch(() => null),
        ]);

        if (currentSeq !== requestSeq.current) return;

        setNotifications((prev) =>
          append
            ? mergeUniqueById(prev, pageData.notifications)
            : pageData.notifications
        );
        setPage(pageData.page);
        setHasMore(pageData.has_more);
        if (count !== null) {
          setUnreadCount(count);
        } else if (typeof pageData.unread_count === "number") {
          setUnreadCount(pageData.unread_count);
        }
      } catch (err) {
        if (currentSeq !== requestSeq.current) return;
        if (err instanceof CircleServiceError && err.statusCode === 401) {
          setUnauthorized(true);
          setNotifications([]);
          setError("Sign in to view your circle notifications.");
        } else {
          setError(
            circleErrorMessage(err, "circle notifications")
          );
        }
      } finally {
        if (currentSeq === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    setLoading(true);
    void loadNotifications(activeTab, 1, false);
    return () => {
      requestSeq.current += 1;
    };
  }, [activeTab, loadNotifications]);

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadNotifications(activeTab, 1, false);
  };

  const handleLoadMore = async () => {
    if (!hasMore || loadingMore || loading) return;
    setLoadingMore(true);
    await loadNotifications(activeTab, page + 1, true);
  };

  const handleMarkAsRead = async (notification: CircleNotification) => {
    if (notification.is_read) return;

    const previousItems = notifications;
    const previousUnread = unreadCount;

    if (activeTab === "UNREAD") {
      setNotifications((prev) => prev.filter((item) => item.id !== notification.id));
    } else {
      setNotifications((prev) => markNotificationReadInList(prev, notification.id).items);
    }
    setUnreadCount((prev) => Math.max(0, prev - 1));

    try {
      await markCircleNotificationRead(notification.id);
    } catch (err) {
      // Roll back optimistic state if the server rejected the update.
      setNotifications(previousItems);
      setUnreadCount(previousUnread);
      setError(
        circleErrorMessage(err, "circle notifications")
      );
    }
  };

  const handleMarkAllRead = async () => {
    if (markingAll || unreadCount === 0) return;
    setMarkingAll(true);
    setError("");
    try {
      await markAllCircleNotificationsRead();
      setUnreadCount(0);
      if (activeTab === "UNREAD") {
        setNotifications([]);
      } else {
        setNotifications((prev) =>
          prev.map((item) =>
            item.is_read ? item : { ...item, is_read: true }
          )
        );
      }
    } catch (err) {
      setError(
        circleErrorMessage(err, "circle notifications")
      );
    } finally {
      setMarkingAll(false);
    }
  };

  const handleOpenNotification = async (notification: CircleNotification) => {
    if (!notification.is_read) {
      void handleMarkAsRead(notification);
    }
    const target = resolveNotificationRoute(notification);
    if (!target) return;

    if (target.params) {
      router.push({
        pathname: target.pathname as never,
        params: target.params,
      });
    } else {
      router.push(target.pathname as never);
    }
  };

  const renderItem = ({ item }: { item: CircleNotification }) => {
    const visual = getNotificationVisualMeta(item);
    const hasDestination = resolveNotificationRoute(item) !== null;

    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`${item.is_read ? "Read" : "Unread"} ${visual.label} notification: ${item.title}. ${item.body}`}
        onPress={() => void handleOpenNotification(item)}
        activeOpacity={0.7}
        style={[
          styles.notificationCard,
          !item.is_read && styles.unreadCard,
        ]}
      >
        <View
          style={[
            styles.iconCircle,
            { backgroundColor: visual.badgeBackground },
          ]}
        >
          <Ionicons
            name={visual.icon as keyof typeof Ionicons.glyphMap}
            size={20}
            color={visual.accentColor}
          />
        </View>

        <View style={styles.cardBody}>
          <View style={styles.cardHeader}>
            <View
              style={[
                styles.categoryBadge,
                { backgroundColor: visual.badgeBackground },
              ]}
            >
              <Text
                style={[styles.categoryText, { color: visual.accentColor }]}
              >
                {visual.label}
              </Text>
            </View>
            <Text style={styles.timestampText}>
              {formatRelativeTimestamp(item.created_at)}
            </Text>
          </View>

          <Text
            style={[
              styles.titleText,
              !item.is_read && styles.unreadTitleText,
            ]}
          >
            {item.title}
          </Text>
          <Text style={styles.bodyText}>{item.body}</Text>

          <View style={styles.cardFooter}>
            {!item.is_read ? (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel={`Mark "${item.title}" as read`}
                onPress={() => void handleMarkAsRead(item)}
                style={styles.markReadButton}
              >
                <View style={styles.unreadDot} />
                <Text style={styles.markReadText}>Mark as read</Text>
              </TouchableOpacity>
            ) : (
              <Text style={styles.readIndicator}>Read</Text>
            )}

            {hasDestination ? (
              <View style={styles.navigateHint}>
                <Text style={styles.navigateHintText}>Open</Text>
                <Ionicons
                  name="chevron-forward"
                  size={14}
                  color={COLORS.primary}
                />
              </View>
            ) : null}
          </View>
        </View>
      </TouchableOpacity>
    );
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconButton}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Circle Notifications</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Mark all notifications as read"
          disabled={markingAll || unreadCount === 0}
          onPress={() => void handleMarkAllRead()}
          style={styles.markAllBtn}
        >
          {markingAll ? (
            <ActivityIndicator size="small" color={COLORS.primary} />
          ) : (
            <Text
              style={[
                styles.markAllText,
                unreadCount === 0 && styles.markAllDisabled,
              ]}
            >
              Read all
            </Text>
          )}
        </TouchableOpacity>
      </View>

      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="View circle invitations"
        onPress={() => router.push("/circles/invitations" as never)}
        style={styles.invitationsLink}
      >
        <Ionicons name="mail-unread-outline" size={18} color={COLORS.primary} />
        <Text style={styles.invitationsLinkText}>Circle invitations</Text>
        <Ionicons name="chevron-forward" size={16} color={COLORS.primary} />
      </TouchableOpacity>

      {unauthorized ? (
        <View style={styles.centered} accessibilityRole="alert">
          <Ionicons
            name="lock-closed-outline"
            size={44}
            color={COLORS.primary}
          />
          <Text style={styles.emptyTitle}>Sign in required</Text>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : (
        <>
          <View style={styles.tabsRow}>
            <TouchableOpacity
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === "ALL" }}
              onPress={() => setActiveTab("ALL")}
              style={[styles.tab, activeTab === "ALL" && styles.tabActive]}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === "ALL" && styles.tabTextActive,
                ]}
              >
                All
              </Text>
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="tab"
              accessibilityState={{ selected: activeTab === "UNREAD" }}
              onPress={() => setActiveTab("UNREAD")}
              style={[styles.tab, activeTab === "UNREAD" && styles.tabActive]}
            >
              <Text
                style={[
                  styles.tabText,
                  activeTab === "UNREAD" && styles.tabTextActive,
                ]}
              >
                Unread{unreadCount > 0 ? ` (${unreadCount})` : ""}
              </Text>
            </TouchableOpacity>
          </View>

          {error && notifications.length > 0 ? (
            <View accessibilityRole="alert" style={styles.alertBanner}>
              <Text style={styles.alertText}>{error}</Text>
            </View>
          ) : null}

          {loading ? (
            <View style={styles.centered}>
              <ActivityIndicator size="large" color={COLORS.primary} />
              <Text style={styles.mutedText}>Loading notifications...</Text>
            </View>
          ) : error && notifications.length === 0 ? (
            <View style={styles.centered} accessibilityRole="alert">
              <Ionicons
                name="alert-circle-outline"
                size={44}
                color={COLORS.primary}
              />
              <Text style={styles.errorText}>{error}</Text>
              <Button
                title="Try again"
                onPress={() => void loadNotifications(activeTab, 1, false)}
                style={styles.retryBtn}
              />
            </View>
          ) : (
            <FlatList
              data={notifications}
              keyExtractor={(item) => item.id}
              renderItem={renderItem}
              contentContainerStyle={
                notifications.length === 0
                  ? styles.emptyListContainer
                  : styles.listContent
              }
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              onEndReached={() => void handleLoadMore()}
              onEndReachedThreshold={0.3}
              ListEmptyComponent={
                <View style={styles.centered}>
                  <Ionicons
                    name="notifications-off-outline"
                    size={44}
                    color="#9CA3AF"
                  />
                  <Text style={styles.emptyTitle}>
                    {activeTab === "UNREAD"
                      ? "All caught up!"
                      : "No circle notifications yet"}
                  </Text>
                  <Text style={styles.mutedText}>
                    {activeTab === "UNREAD"
                      ? "You have no unread circle notifications."
                      : "Invitations, contributions, reminders, comments, goals, payouts, and rule updates will appear here."}
                  </Text>
                </View>
              }
              ListFooterComponent={
                loadingMore ? (
                  <View style={styles.footerLoader}>
                    <ActivityIndicator size="small" color={COLORS.primary} />
                  </View>
                ) : null
              }
            />
          )}
        </>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F9F8" },
  header: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: "#E9EEEB",
  },
  iconButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  invitationsLink: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: "#E9EEEB",
  },
  invitationsLinkText: {
    flex: 1,
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  headerTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
  },
  markAllBtn: {
    minWidth: 56,
    height: 44,
    justifyContent: "center",
    alignItems: "flex-end",
  },
  markAllText: {
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  markAllDisabled: { color: "#9CA3AF" },
  tabsRow: {
    flexDirection: "row",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: "#E9EEEB",
  },
  tab: {
    paddingHorizontal: 16,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: COLORS.white,
  },
  tabActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  tabText: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  tabTextActive: { color: COLORS.white },
  listContent: { padding: 16, gap: 10, paddingBottom: 32 },
  emptyListContainer: { flexGrow: 1, padding: 16 },
  notificationCard: {
    flexDirection: "row",
    gap: 12,
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E9EEEB",
  },
  unreadCard: {
    backgroundColor: "#F2FBF4",
    borderColor: "#B7E4C7",
  },
  iconCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: "center",
    justifyContent: "center",
  },
  cardBody: { flex: 1, gap: 5 },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    gap: 8,
  },
  categoryBadge: {
    borderRadius: 999,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  categoryText: {
    fontFamily: "Outfit_500Medium",
    fontSize: 11,
  },
  timestampText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
  },
  titleText: {
    color: "#111827",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  unreadTitleText: {
    fontFamily: "Outfit_700Bold",
  },
  bodyText: {
    color: "#4B5563",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
    lineHeight: 19,
  },
  cardFooter: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginTop: 4,
  },
  markReadButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingVertical: 3,
  },
  unreadDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: COLORS.primary,
  },
  markReadText: {
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  readIndicator: {
    color: "#9CA3AF",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  navigateHint: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
  },
  navigateHintText: {
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  alertBanner: {
    backgroundColor: "#FEF3F2",
    marginHorizontal: 16,
    marginTop: 10,
    padding: 10,
    borderRadius: 10,
  },
  alertText: {
    color: "#B42318",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  emptyTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
  },
  mutedText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  errorText: {
    color: "#B42318",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  retryBtn: { marginTop: 8 },
  footerLoader: { paddingVertical: 12, alignItems: "center" },
});
