import React from "react";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Avatar } from "../../../src/components/Avatar";
import {
  CircleEmptyState,
  CircleErrorState,
  CircleLoadingState,
} from "../../../src/components/CircleStateViews";
import { COLORS } from "../../../src/constants/colors";
import { useCircleMembers } from "../../../src/hooks/useCircleMembers";
import type { CircleMember } from "../../../src/types/circleMember";
import { MISSING_CIRCLE_ERROR } from "../../../src/utils/circleErrors";
import {
  contributionStatusMeta,
  formatJoinedDate,
  memberDisplayName,
  memberHandle,
  memberRoleLabel,
} from "../../../src/utils/circleMembers";

function MemberRow({
  member,
  onPress,
}: {
  member: CircleMember;
  onPress: () => void;
}) {
  const name = memberDisplayName(member);
  const handle = memberHandle(member);
  const joined = formatJoinedDate(member.joined_at);
  const status = member.contribution_status
    ? contributionStatusMeta(member.contribution_status)
    : null;

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`View ${name}'s profile`}
      onPress={onPress}
      style={styles.row}
    >
      <Avatar uri={member.avatar_url} name={name} size={44} />
      <View style={styles.rowText}>
        <Text style={styles.name} numberOfLines={1}>
          {name}
        </Text>
        {handle && handle !== name ? (
          <Text style={styles.meta} numberOfLines={1}>
            {handle}
          </Text>
        ) : null}
        {joined ? <Text style={styles.meta}>Joined {joined}</Text> : null}
      </View>
      <View style={styles.badges}>
        <View
          style={[
            styles.badge,
            member.role === "member" ? styles.badgeMember : styles.badgeAdmin,
          ]}
        >
          <Text
            style={[
              styles.badgeText,
              member.role === "member"
                ? styles.badgeTextMember
                : styles.badgeTextAdmin,
            ]}
          >
            {memberRoleLabel(member.role)}
          </Text>
        </View>
        {status ? (
          <View style={[styles.badge, { backgroundColor: status.background }]}>
            <Text style={[styles.badgeText, { color: status.color }]}>
              {status.label}
            </Text>
          </View>
        ) : null}
      </View>
    </TouchableOpacity>
  );
}

export default function CircleMembersScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const {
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
  } = useCircleMembers({ circleId });

  const openProfile = (member: CircleMember) => {
    if (!circleId) return;
    router.push(
      `/circles/${encodeURIComponent(circleId)}/members/${encodeURIComponent(member.address)}` as never
    );
  };

  let body: React.ReactNode;
  if (!circleId) {
    body = <CircleErrorState error={MISSING_CIRCLE_ERROR} />;
  } else if (loading) {
    body = <CircleLoadingState label="Loading members..." />;
  } else if (error && members.length === 0) {
    body = <CircleErrorState error={error} onRetry={() => void reload()} />;
  } else if (members.length === 0) {
    body = (
      <CircleEmptyState
        icon="people-outline"
        title="No members yet"
        message="People who join this circle will appear here."
      />
    );
  } else {
    body = (
      <FlatList
        data={members}
        keyExtractor={(member) => member.address}
        renderItem={({ item }) => (
          <MemberRow member={item} onPress={() => openProfile(item)} />
        )}
        contentContainerStyle={styles.list}
        refreshing={refreshing}
        onRefresh={() => void refresh()}
        onEndReached={() => void loadMore()}
        onEndReachedThreshold={0.4}
        ListFooterComponent={
          loadingMore ? (
            <ActivityIndicator
              style={styles.footer}
              size="small"
              color={COLORS.primary}
            />
          ) : loadMoreFailed ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Load more members"
              onPress={() => void loadMore()}
              style={styles.footer}
            >
              <Text style={styles.retryText}>
                Couldn&apos;t load more. Tap to retry.
              </Text>
            </TouchableOpacity>
          ) : hasMore ? (
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Load more members"
              onPress={() => void loadMore()}
              style={styles.footer}
            >
              <Text style={styles.retryText}>Load more</Text>
            </TouchableOpacity>
          ) : null
        }
      />
    );
  }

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
        <Text style={styles.headerTitle}>
          Members{total !== null ? ` (${total})` : ""}
        </Text>
        <View style={styles.iconButton} />
      </View>
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  iconButton: { padding: 6, width: 34 },
  headerTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  list: { padding: 16, gap: 10 },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    padding: 12,
    borderRadius: 14,
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  rowText: { flex: 1 },
  name: { fontSize: 15, fontWeight: "600", color: "#111827" },
  meta: { fontSize: 12, color: "#6B7280" },
  badges: { alignItems: "flex-end", gap: 6 },
  badge: {
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  badgeMember: { backgroundColor: "#F3F4F6" },
  badgeAdmin: { backgroundColor: COLORS.primary },
  badgeText: { fontSize: 11, fontWeight: "700" },
  badgeTextMember: { color: "#374151" },
  badgeTextAdmin: { color: COLORS.white },
  footer: { paddingVertical: 16, alignItems: "center" },
  retryText: { color: COLORS.primary, fontWeight: "600" },
});
