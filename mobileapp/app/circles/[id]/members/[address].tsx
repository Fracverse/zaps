import React, { useCallback, useEffect, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Avatar } from "../../../../src/components/Avatar";
import {
  CircleErrorState,
  CircleLoadingState,
} from "../../../../src/components/CircleStateViews";
import { COLORS } from "../../../../src/constants/colors";
import {
  fetchCircleMemberProfile,
  fetchMemberContributions,
} from "../../../../src/services/circleMembers";
import type {
  CircleMemberContribution,
  CircleMemberProfile,
} from "../../../../src/types/circleMember";
import {
  logCircleError,
  MISSING_CIRCLE_ERROR,
  toCircleErrorInfo,
  type CircleErrorInfo,
} from "../../../../src/utils/circleErrors";
import {
  contributionActivityLabel,
  contributionStatusMeta,
  formatContributionAmount,
  formatJoinedDate,
  memberDisplayName,
  memberHandle,
  memberRoleLabel,
} from "../../../../src/utils/circleMembers";

type ActivityState =
  | { kind: "loaded"; items: CircleMemberContribution[] }
  | { kind: "unavailable" };

export default function CircleMemberProfileScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    id: string | string[];
    address: string | string[];
  }>();
  const circleId = Array.isArray(params.id) ? params.id[0] : params.id;
  const address = Array.isArray(params.address)
    ? params.address[0]
    : params.address;

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<CircleErrorInfo | null>(null);
  const [profile, setProfile] = useState<CircleMemberProfile | null>(null);
  const [activity, setActivity] = useState<ActivityState>({
    kind: "unavailable",
  });

  const load = useCallback(async () => {
    if (!circleId || !address) return;
    setLoading(true);
    setError(null);
    try {
      const [profileResult, activityResult] = await Promise.allSettled([
        fetchCircleMemberProfile(circleId, address),
        fetchMemberContributions(circleId, address),
      ]);

      if (profileResult.status === "rejected") {
        logCircleError("circle member profile load", profileResult.reason);
        setProfile(null);
        setError(toCircleErrorInfo(profileResult.reason));
        return;
      }

      setProfile(
        profileResult.value.available ? profileResult.value.profile : null
      );
      if (activityResult.status === "fulfilled") {
        setActivity({ kind: "loaded", items: activityResult.value });
      } else {
        logCircleError("circle member activity load", activityResult.reason);
        setActivity({ kind: "unavailable" });
      }
    } finally {
      setLoading(false);
    }
  }, [circleId, address]);

  useEffect(() => {
    void load();
  }, [load]);

  let body: React.ReactNode;
  if (!circleId || !address) {
    body = <CircleErrorState error={MISSING_CIRCLE_ERROR} />;
  } else if (loading) {
    body = <CircleLoadingState label="Loading profile..." />;
  } else if (error) {
    body = <CircleErrorState error={error} onRetry={() => void load()} />;
  } else if (!profile) {
    body = (
      <View
        style={styles.center}
        accessibilityRole="alert"
        accessibilityLabel="This profile is unavailable"
      >
        <Ionicons name="person-circle-outline" size={56} color="#B8C4C4" />
        <Text style={styles.unavailableTitle}>Profile unavailable</Text>
        <Text style={styles.unavailableText}>
          This member&apos;s profile can&apos;t be shown. They may have left the
          circle or chosen not to share it.
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Back to members"
          onPress={() => router.back()}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>Back to members</Text>
        </TouchableOpacity>
      </View>
    );
  } else {
    const name = memberDisplayName(profile);
    const handle = memberHandle(profile);
    const joined = formatJoinedDate(profile.joined_at);
    const status = profile.contribution_status
      ? contributionStatusMeta(profile.contribution_status)
      : null;

    body = (
      <ScrollView contentContainerStyle={styles.content}>
        <View style={styles.card}>
          <View style={styles.identity}>
            <Avatar uri={profile.avatar_url} name={name} size={88} />
            <Text style={styles.name}>{name}</Text>
            {handle && handle !== name ? (
              <Text style={styles.meta}>{handle}</Text>
            ) : null}
            <View style={styles.badges}>
              <View style={styles.roleBadge}>
                <Text style={styles.roleBadgeText}>
                  {memberRoleLabel(profile.role)}
                </Text>
              </View>
              {status ? (
                <View
                  style={[
                    styles.roleBadge,
                    { backgroundColor: status.background },
                  ]}
                >
                  <Text style={[styles.roleBadgeText, { color: status.color }]}>
                    {status.label}
                  </Text>
                </View>
              ) : null}
            </View>
          </View>
          {joined ? (
            <View style={styles.infoRow}>
              <Text style={styles.infoLabel}>Member since</Text>
              <Text style={styles.infoValue}>{joined}</Text>
            </View>
          ) : null}
        </View>

        <View style={styles.card}>
          <Text style={styles.sectionTitle}>Contribution activity</Text>
          {activity.kind === "unavailable" ? (
            <Text style={styles.meta}>
              Contribution activity isn&apos;t available for this member.
            </Text>
          ) : activity.items.length === 0 ? (
            <Text style={styles.meta}>No contributions to show yet.</Text>
          ) : (
            activity.items.map((item) => (
              <View key={item.id} style={styles.activityRow}>
                <View style={styles.flex}>
                  <Text style={styles.infoValue}>
                    {formatContributionAmount(item.amount, item.asset)}
                  </Text>
                  <Text style={styles.meta}>
                    {new Date(item.created_at).toLocaleDateString()}
                    {item.is_late ? " - Late" : ""}
                  </Text>
                </View>
                <Text style={styles.activityStatus}>
                  {contributionActivityLabel(item.status)}
                </Text>
              </View>
            ))
          )}
        </View>
      </ScrollView>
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
        <Text style={styles.headerTitle}>Member Profile</Text>
        <View style={styles.iconButton} />
      </View>
      {body}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  flex: { flex: 1 },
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
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  unavailableTitle: { fontSize: 17, fontWeight: "700", color: "#111827" },
  unavailableText: { fontSize: 14, color: "#6B7280", textAlign: "center" },
  content: { padding: 16, gap: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    gap: 12,
  },
  identity: { alignItems: "center", gap: 6 },
  name: { fontSize: 20, fontWeight: "700", color: "#111827" },
  meta: { fontSize: 13, color: "#6B7280" },
  badges: { flexDirection: "row", gap: 8, marginTop: 4 },
  roleBadge: {
    paddingHorizontal: 12,
    paddingVertical: 4,
    borderRadius: 999,
    backgroundColor: "#F3F4F6",
  },
  roleBadgeText: { fontSize: 12, fontWeight: "700", color: "#374151" },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
  },
  infoLabel: { fontSize: 14, color: "#6B7280" },
  infoValue: { fontSize: 14, fontWeight: "600", color: "#111827" },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#111827" },
  activityRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
  },
  activityStatus: { fontSize: 12, fontWeight: "700", color: COLORS.primary },
  primaryButton: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  primaryButtonText: { color: COLORS.white, fontWeight: "600" },
});
