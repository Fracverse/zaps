import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "../../../src/components/Button";
import { COLORS } from "../../../src/constants/colors";
import {
  cancelCircleInvitation,
  fetchCircleAdminOverview,
  postCircleAnnouncement,
  promoteCircleMember,
  removeCircleMember,
  reviewMembershipRequest,
} from "../../../src/services/circleService";
import type { CircleAdminOverview } from "../../../src/types/circle";
import { circleErrorMessage } from "../../../src/utils/circleErrors";

export default function CircleAdminControlsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const [overview, setOverview] = useState<CircleAdminOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [announcementTitle, setAnnouncementTitle] = useState("");
  const [announcementBody, setAnnouncementBody] = useState("");

  const loadOverview = useCallback(async () => {
    if (!circleId) {
      setError("Circle identifier is missing.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await fetchCircleAdminOverview(circleId);
      setOverview(data);
    } catch (err) {
      setError(
        circleErrorMessage(err, "circle admin")
      );
    } finally {
      setLoading(false);
    }
  }, [circleId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  const confirmDestructive = (
    title: string,
    message: string,
    onConfirm: () => Promise<void>
  ) => {
    Alert.alert(title, message, [
      { text: "Cancel", style: "cancel" },
      {
        text: "Confirm",
        style: "destructive",
        onPress: () => {
          void onConfirm();
        },
      },
    ]);
  };

  const handlePromote = async (memberId: string) => {
    if (!circleId) return;
    await promoteCircleMember(circleId, memberId);
    setOverview((prev) =>
      prev
        ? {
            ...prev,
            members: prev.members.map((m) =>
              m.id === memberId ? { ...m, role: "MODERATOR" } : m
            ),
          }
        : prev
    );
  };

  const handleRemoveMember = (memberId: string, username: string) => {
    if (!circleId) return;
    confirmDestructive(
      "Remove Member",
      `Remove @${username} from this circle?`,
      async () => {
        await removeCircleMember(circleId, memberId);
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                members: prev.members.filter((m) => m.id !== memberId),
              }
            : prev
        );
      }
    );
  };

  const handleCancelInvitation = (invitationId: string, invitee: string) => {
    if (!circleId) return;
    confirmDestructive(
      "Cancel Invitation",
      `Cancel pending invitation for ${invitee}?`,
      async () => {
        await cancelCircleInvitation(circleId, invitationId);
        setOverview((prev) =>
          prev
            ? {
                ...prev,
                pending_invitations: prev.pending_invitations.filter(
                  (inv) => inv.id !== invitationId
                ),
              }
            : prev
        );
      }
    );
  };

  const handleReviewRequest = async (
    requestId: string,
    decision: "APPROVE" | "REJECT"
  ) => {
    if (!circleId) return;
    await reviewMembershipRequest(circleId, requestId, decision);
    setOverview((prev) =>
      prev
        ? {
            ...prev,
            membership_requests: prev.membership_requests.filter(
              (r) => r.id !== requestId
            ),
          }
        : prev
    );
  };

  const handlePostAnnouncement = async () => {
    if (!circleId) return;
    try {
      const created = await postCircleAnnouncement(
        circleId,
        announcementTitle,
        announcementBody
      );
      setAnnouncementTitle("");
      setAnnouncementBody("");
      setOverview((prev) =>
        prev
          ? {
              ...prev,
              announcements: [created, ...prev.announcements],
            }
          : prev
      );
    } catch (err) {
      setError(
        circleErrorMessage(err, "circle admin")
      );
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Admin Controls</Text>
        <View style={styles.spacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : !overview || !overview.can_manage ? (
        <View style={styles.center} accessibilityRole="alert">
          <Text style={styles.errorText}>
            {error || "Only authorized administrators can access these controls."}
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {error ? <Text style={styles.errorText}>{error}</Text> : null}

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Members</Text>
            {overview.members.map((member) => (
              <View key={member.id} style={styles.rowItem}>
                <Text style={styles.itemTitle}>
                  @{member.username} ({member.role})
                </Text>
                <View style={styles.rowActions}>
                  {overview.supports_moderator_promotion &&
                  member.role === "MEMBER" ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => void handlePromote(member.id)}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>Promote</Text>
                    </TouchableOpacity>
                  ) : null}
                  {member.role !== "ADMIN" ? (
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() =>
                        handleRemoveMember(member.id, member.username)
                      }
                      style={styles.dangerBtn}
                    >
                      <Text style={styles.dangerBtnText}>Remove</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>
              </View>
            ))}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Pending Invitations</Text>
            {overview.pending_invitations.length === 0 ? (
              <Text style={styles.muted}>No pending invitations.</Text>
            ) : (
              overview.pending_invitations.map((inv) => (
                <View key={inv.id} style={styles.rowItem}>
                  <Text style={styles.itemTitle}>{inv.invitee}</Text>
                  <TouchableOpacity
                    accessibilityRole="button"
                    onPress={() =>
                      handleCancelInvitation(inv.id, inv.invitee)
                    }
                    style={styles.dangerBtn}
                  >
                    <Text style={styles.dangerBtnText}>Cancel Invite</Text>
                  </TouchableOpacity>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Membership Requests</Text>
            {overview.membership_requests.length === 0 ? (
              <Text style={styles.muted}>No pending membership requests.</Text>
            ) : (
              overview.membership_requests.map((req) => (
                <View key={req.id} style={styles.rowItem}>
                  <Text style={styles.itemTitle}>@{req.username}</Text>
                  <View style={styles.rowActions}>
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => void handleReviewRequest(req.id, "APPROVE")}
                      style={styles.secondaryBtn}
                    >
                      <Text style={styles.secondaryBtnText}>Approve</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      accessibilityRole="button"
                      onPress={() => void handleReviewRequest(req.id, "REJECT")}
                      style={styles.dangerBtn}
                    >
                      <Text style={styles.dangerBtnText}>Reject</Text>
                    </TouchableOpacity>
                  </View>
                </View>
              ))
            )}
          </View>

          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Announcements</Text>
            <TextInput
              accessibilityLabel="Announcement title"
              placeholder="Announcement title"
              value={announcementTitle}
              onChangeText={setAnnouncementTitle}
              style={styles.input}
            />
            <TextInput
              accessibilityLabel="Announcement message"
              placeholder="Write an announcement..."
              value={announcementBody}
              onChangeText={setAnnouncementBody}
              multiline
              style={[styles.input, styles.multiline]}
            />
            <Button
              title="Publish Announcement"
              onPress={() => void handlePostAnnouncement()}
            />
            {overview.announcements.map((a) => (
              <View key={a.id} style={styles.announcementItem}>
                <Text style={styles.itemTitle}>{a.title}</Text>
                <Text style={styles.muted}>{a.body}</Text>
              </View>
            ))}
          </View>
        </ScrollView>
      )}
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
  backButton: { padding: 6 },
  spacer: { width: 34 },
  headerTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  errorText: { color: "#B42318", fontSize: 14, textAlign: "center" },
  content: { padding: 16, gap: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    gap: 10,
  },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#111827" },
  rowItem: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingVertical: 6,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
    gap: 8,
  },
  itemTitle: { fontSize: 14, fontWeight: "600", color: "#111827" },
  muted: { fontSize: 13, color: "#6B7280" },
  rowActions: { flexDirection: "row", gap: 8 },
  secondaryBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#EFF6FF",
  },
  secondaryBtnText: { fontSize: 12, fontWeight: "600", color: COLORS.primary },
  dangerBtn: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 8,
    backgroundColor: "#FEF2F2",
  },
  dangerBtnText: { fontSize: 12, fontWeight: "600", color: "#B42318" },
  input: {
    backgroundColor: "#F9FAFB",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    fontSize: 14,
  },
  multiline: { minHeight: 64, textAlignVertical: "top" },
  announcementItem: {
    paddingTop: 8,
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
  },
});
