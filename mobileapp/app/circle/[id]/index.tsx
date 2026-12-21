import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { COLORS } from "../../../src/constants/colors";
import { AnnouncementComposerModal } from "../../../src/components/AnnouncementComposerModal";
import { CircleActivityFeed } from "../../../src/components/CircleActivityFeed";
import { CircleAnnouncementCard } from "../../../src/components/CircleAnnouncementCard";
import { useCircleActivityFeed } from "../../../src/hooks/useCircleActivityFeed";
import { useCircleAnnouncements } from "../../../src/hooks/useCircleAnnouncements";
import { fetchCircleSummary } from "../../../src/services/circleService";
import {
  ActivityFeedItem,
  CircleAnnouncement,
  CircleSummary,
  CreateAnnouncementInput,
  DEFAULT_CIRCLE_POLICY,
} from "../../../src/types/circle";
import { canCreateAnnouncement } from "../../../src/utils/circlePermissions";

export default function CircleScreen() {
  const { id: circleId } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();

  const [circle, setCircle] = useState<CircleSummary | null>(null);
  const [loadingCircle, setLoadingCircle] = useState(true);
  const [circleError, setCircleError] = useState<string | null>(null);

  const [composerVisible, setComposerVisible] = useState(false);
  const [editingAnnouncement, setEditingAnnouncement] =
    useState<CircleAnnouncement | null>(null);
  const [composerError, setComposerError] = useState<string | null>(null);

  const loadCircle = useCallback(async () => {
    if (!circleId) return;
    setLoadingCircle(true);
    setCircleError(null);
    try {
      const summary = await fetchCircleSummary(circleId);
      setCircle(summary);
    } catch (err) {
      setCircleError(
        err instanceof Error ? err.message : "Unable to load circle."
      );
    } finally {
      setLoadingCircle(false);
    }
  }, [circleId]);

  useEffect(() => {
    void loadCircle();
  }, [loadCircle]);

  const policy = circle?.policy ?? DEFAULT_CIRCLE_POLICY;
  const actor = circle?.currentUser ?? {
    userId: "",
    role: "member" as const,
    displayName: "Member",
  };
  const canPublish = canCreateAnnouncement(actor.role, policy);

  const announcementsState = useCircleAnnouncements({
    circleId: circleId ?? "",
    circleName: circle?.name,
    actor,
    policy,
    notificationPreferences: circle?.notificationPreferences,
  });

  const feedState = useCircleActivityFeed({
    circleId: circleId ?? "",
    selectionMode: "multi",
  });

  const handleOpenCreate = () => {
    setEditingAnnouncement(null);
    setComposerError(null);
    setComposerVisible(true);
  };

  const handleOpenEdit = useCallback((announcement: CircleAnnouncement) => {
    setEditingAnnouncement(announcement);
    setComposerError(null);
    setComposerVisible(true);
  }, []);

  const handleComposerSubmit = async (input: CreateAnnouncementInput) => {
    setComposerError(null);
    try {
      if (editingAnnouncement) {
        await announcementsState.editAnnouncement(editingAnnouncement, {
          title: input.title,
          body: input.body,
          isPinned: input.isPinned,
        });
        if (global.toast) {
          global.toast.success("Announcement updated");
        }
      } else {
        await announcementsState.publishAnnouncement(input);
        if (global.toast) {
          global.toast.success("Announcement published");
        }
      }
      setComposerVisible(false);
      setEditingAnnouncement(null);
      await feedState.refresh();
    } catch (err) {
      setComposerError(
        err instanceof Error ? err.message : "Unable to save announcement."
      );
    }
  };

  const handleDeleteAnnouncement = useCallback(
    (announcement: CircleAnnouncement) => {
      Alert.alert(
        "Remove Announcement",
        "Are you sure you want to remove this announcement from the circle?",
        [
          { text: "Cancel", style: "cancel" },
          {
            text: "Remove",
            style: "destructive",
            onPress: async () => {
              try {
                await announcementsState.removeAnnouncement(announcement);
                if (global.toast) {
                  global.toast.success("Announcement removed");
                }
                await feedState.refresh();
              } catch (err) {
                if (global.toast) {
                  global.toast.error(
                    err instanceof Error
                      ? err.message
                      : "Could not remove announcement."
                  );
                }
              }
            },
          },
        ]
      );
    },
    [announcementsState, feedState]
  );

  const handlePressTransaction = useCallback(
    (item: ActivityFeedItem) => {
      if (!circleId || !item.transactionId) return;
      router.push(
        `/circle/${circleId}/transaction/${item.transactionId}` as any
      );
    },
    [circleId, router]
  );

  const headerContent = (
    <View style={styles.announcementsSection}>
      <View style={styles.sectionHeaderRow}>
        <View style={styles.sectionTitleRow}>
          <Ionicons name="megaphone" size={18} color="#D97706" />
          <Text style={styles.sectionHeading}>Announcements</Text>
        </View>
        {canPublish ? (
          <TouchableOpacity
            style={styles.newAnnouncementBtn}
            onPress={handleOpenCreate}
            accessibilityRole="button"
            accessibilityLabel="Create announcement"
            testID="new-announcement-button"
          >
            <Ionicons name="add" size={16} color={COLORS.secondary} />
            <Text style={styles.newAnnouncementText}>Post</Text>
          </TouchableOpacity>
        ) : null}
      </View>

      {announcementsState.loading ? (
        <View style={styles.inlineLoader}>
          <ActivityIndicator size="small" color={COLORS.primary} />
        </View>
      ) : announcementsState.announcements.length === 0 ? (
        <View style={styles.emptyAnnouncements}>
          <Text style={styles.emptyAnnouncementsText}>
            No announcements posted yet.
          </Text>
        </View>
      ) : (
        <View style={styles.announcementsList}>
          {announcementsState.announcements.map((announcement) => (
            <CircleAnnouncementCard
              key={announcement.id}
              announcement={announcement}
              viewerRole={actor.role}
              viewerUserId={actor.userId}
              policy={policy}
              onEdit={handleOpenEdit}
              onDelete={handleDeleteAnnouncement}
            />
          ))}
        </View>
      )}
    </View>
  );

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={24} color={COLORS.black} />
        </TouchableOpacity>
        <View style={styles.headerTextGroup}>
          <Text style={styles.headerTitle} numberOfLines={1}>
            {circle?.name ?? "Circle"}
          </Text>
          {circle ? (
            <Text style={styles.headerSubtitle}>
              {circle.memberCount} member{circle.memberCount === 1 ? "" : "s"}
            </Text>
          ) : null}
        </View>
        <View style={styles.headerSpacer} />
      </View>

      {loadingCircle ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.loadingText}>Loading circle…</Text>
        </View>
      ) : circleError ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#9CA3AF" />
          <Text style={styles.errorText}>{circleError}</Text>
          <TouchableOpacity
            style={styles.retryBtn}
            onPress={() => void loadCircle()}
          >
            <Text style={styles.retryBtnText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <CircleActivityFeed
          items={feedState.items}
          selectedFilters={feedState.selectedFilters}
          selectionMode="multi"
          loading={feedState.loading}
          refreshing={feedState.refreshing}
          loadingMore={feedState.loadingMore}
          hasMore={feedState.hasMore}
          error={feedState.error}
          viewerRole={actor.role}
          viewerUserId={actor.userId}
          policy={policy}
          headerContent={headerContent}
          onToggleFilter={feedState.toggleFilter}
          onRemoveFilter={feedState.removeFilter}
          onClearFilters={feedState.clearFilters}
          onRefresh={() => {
            void announcementsState.reload();
            void feedState.refresh();
          }}
          onLoadMore={() => void feedState.loadMore()}
          onRetry={feedState.retry}
          onPressTransaction={handlePressTransaction}
          onEditAnnouncement={handleOpenEdit}
          onDeleteAnnouncement={handleDeleteAnnouncement}
        />
      )}

      <AnnouncementComposerModal
        visible={composerVisible}
        editingAnnouncement={editingAnnouncement}
        submitting={announcementsState.submitting}
        error={composerError}
        circleNotificationsEnabled={
          circle?.notificationPreferences.circleAnnouncementsEnabled !== false
        }
        onSubmit={handleComposerSubmit}
        onClose={() => {
          setComposerVisible(false);
          setEditingAnnouncement(null);
          setComposerError(null);
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTextGroup: {
    flex: 1,
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: "Outfit_700Bold",
    color: COLORS.black,
  },
  headerSubtitle: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  headerSpacer: {
    width: 40,
  },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
    gap: 12,
  },
  loadingText: {
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  errorText: {
    fontSize: 15,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
    textAlign: "center",
  },
  retryBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 100,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  retryBtnText: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
  },
  announcementsSection: {
    paddingHorizontal: 20,
    paddingTop: 14,
    gap: 10,
  },
  sectionHeaderRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  sectionTitleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sectionHeading: {
    fontSize: 17,
    fontFamily: "Outfit_700Bold",
    color: COLORS.black,
  },
  newAnnouncementBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    backgroundColor: COLORS.primary,
    borderRadius: 100,
    paddingHorizontal: 14,
    paddingVertical: 7,
  },
  newAnnouncementText: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
  },
  inlineLoader: {
    paddingVertical: 16,
    alignItems: "center",
  },
  emptyAnnouncements: {
    backgroundColor: "#FAFAFA",
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: "#EFEFEF",
    alignItems: "center",
  },
  emptyAnnouncementsText: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  announcementsList: {
    gap: 10,
  },
});
