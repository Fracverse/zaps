import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { InvitationStatusChip } from "../../src/components/InvitationStatusChip";
import { COLORS } from "../../src/constants/colors";
import {
  acceptInvitation,
  declineInvitation,
  fetchInvitationCircle,
  fetchMyInvitations,
  redeemInvitationLink,
} from "../../src/services/circleInvitations";
import type {
  CircleInvitation,
  InvitationCircleInfo,
} from "../../src/types/circleInvitation";
import { circleErrorMessage } from "../../src/utils/circleErrors";
import {
  circleDashboardPath,
  formatInvitationExpiry,
  isAlreadyMemberError,
  isInvitationExpired,
  shortAddress,
} from "../../src/utils/circleInvitations";

type CircleLookup = Record<string, InvitationCircleInfo | null>;

function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/** Name, description and member count; a private circle may hide them. */
function CircleDetails({ circle }: { circle: InvitationCircleInfo | null }) {
  if (!circle) {
    return (
      <>
        <Text style={styles.circleName}>Private circle</Text>
        <Text style={styles.meta}>
          Details are shared once you join this circle.
        </Text>
      </>
    );
  }
  return (
    <>
      <Text style={styles.circleName}>{circle.name}</Text>
      {circle.description ? (
        <Text style={styles.description}>{circle.description}</Text>
      ) : null}
      <Text style={styles.meta}>
        {circle.member_count} {circle.member_count === 1 ? "member" : "members"}
      </Text>
    </>
  );
}

export default function CircleInvitationsScreen() {
  const router = useRouter();
  const params = useLocalSearchParams<{
    token?: string | string[];
    circleId?: string | string[];
  }>();
  const linkToken = firstParam(params.token);
  const linkCircleId = firstParam(params.circleId);

  const [invitations, setInvitations] = useState<CircleInvitation[]>([]);
  const [circles, setCircles] = useState<CircleLookup>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [alreadyMember, setAlreadyMember] = useState<Record<string, boolean>>(
    {}
  );
  const [notice, setNotice] = useState("");

  const loadCircles = useCallback(async (circleIds: string[]) => {
    const unique = Array.from(new Set(circleIds));
    const settled = await Promise.allSettled(
      unique.map((id) => fetchInvitationCircle(id))
    );
    setCircles((prev) => {
      const next = { ...prev };
      unique.forEach((id, index) => {
        const result = settled[index];
        next[id] = result.status === "fulfilled" ? result.value : null;
      });
      return next;
    });
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const mine = await fetchMyInvitations();
      setInvitations(mine);
      await loadCircles([
        ...mine.map((invitation) => invitation.circle_id),
        ...(linkCircleId ? [linkCircleId] : []),
      ]);
    } catch (error) {
      setLoadError(circleErrorMessage(error, "circle invitations load"));
    } finally {
      setLoading(false);
    }
  }, [linkCircleId, loadCircles]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCircle = (circleId: string) => {
    router.replace(circleDashboardPath(circleId) as never);
  };

  const setError = (key: string, message: string) =>
    setErrors((prev) => ({ ...prev, [key]: message }));

  const handleAccept = async (invitation: CircleInvitation) => {
    if (busyId) return;
    setBusyId(invitation.id);
    setError(invitation.id, "");
    try {
      const outcome = await acceptInvitation(invitation.id);
      openCircle(outcome.circle_id);
    } catch (error) {
      if (isAlreadyMemberError(error)) {
        setAlreadyMember((prev) => ({
          ...prev,
          [invitation.circle_id]: true,
        }));
      }
      setError(
        invitation.id,
        circleErrorMessage(error, "circle invitation accept")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleDecline = async (invitation: CircleInvitation) => {
    if (busyId) return;
    setBusyId(invitation.id);
    setError(invitation.id, "");
    try {
      await declineInvitation(invitation.id);
      setInvitations((prev) =>
        prev.filter((item) => item.id !== invitation.id)
      );
      setNotice("Invitation declined.");
    } catch (error) {
      setError(
        invitation.id,
        circleErrorMessage(error, "circle invitation decline")
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleRedeem = async () => {
    if (!linkToken || busyId) return;
    setBusyId("link");
    setError("link", "");
    try {
      const outcome = await redeemInvitationLink(linkToken);
      openCircle(outcome.circle_id);
    } catch (error) {
      if (isAlreadyMemberError(error) && linkCircleId) {
        setAlreadyMember((prev) => ({ ...prev, [linkCircleId]: true }));
      }
      setError("link", circleErrorMessage(error, "circle invitation redeem"));
    } finally {
      setBusyId(null);
    }
  };

  const renderInvitation = (invitation: CircleInvitation) => {
    const circle = circles[invitation.circle_id] ?? null;
    const isMember =
      alreadyMember[invitation.circle_id] || circle?.caller_is_member;
    const expired = isInvitationExpired(invitation);
    const busy = busyId === invitation.id;

    return (
      <View key={invitation.id} style={styles.card}>
        <View style={styles.cardHeader}>
          <View style={styles.flex}>
            <CircleDetails circle={circle} />
          </View>
          <InvitationStatusChip
            status={expired ? "expired" : invitation.status}
          />
        </View>
        <Text style={styles.meta}>
          Invited by {shortAddress(invitation.inviter_address)} -{" "}
          {formatInvitationExpiry(invitation.expires_at)}
        </Text>

        {errors[invitation.id] ? (
          <Text style={styles.errorText} accessibilityRole="alert">
            {errors[invitation.id]}
          </Text>
        ) : null}

        {isMember ? (
          <>
            <Text style={styles.meta}>You are already a member.</Text>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Open circle"
              onPress={() => openCircle(invitation.circle_id)}
              style={styles.primaryButton}
            >
              <Text style={styles.primaryButtonText}>Open circle</Text>
            </TouchableOpacity>
          </>
        ) : expired ? (
          <Text style={styles.errorText} accessibilityRole="alert">
            This invitation has expired. Ask the circle admin for a new one.
          </Text>
        ) : (
          <View style={styles.actions}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Decline invitation"
              onPress={() => void handleDecline(invitation)}
              disabled={busyId !== null}
              style={styles.secondaryButton}
            >
              <Text style={styles.secondaryButtonText}>Decline</Text>
            </TouchableOpacity>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Accept invitation"
              onPress={() => void handleAccept(invitation)}
              disabled={busyId !== null}
              style={[styles.primaryButton, styles.flex]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <Text style={styles.primaryButtonText}>Accept</Text>
              )}
            </TouchableOpacity>
          </View>
        )}
      </View>
    );
  };

  const linkCircle = linkCircleId ? (circles[linkCircleId] ?? null) : null;
  const linkIsMember =
    linkCircleId &&
    (alreadyMember[linkCircleId] || linkCircle?.caller_is_member);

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
        <Text style={styles.headerTitle}>Circle Invitations</Text>
        <View style={styles.iconButton} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {notice ? <Text style={styles.notice}>{notice}</Text> : null}

          {linkToken ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Invitation link</Text>
              {linkCircleId ? <CircleDetails circle={linkCircle} /> : null}
              <Text style={styles.meta}>
                Join this circle with the invitation link you opened.
              </Text>
              {errors.link ? (
                <Text style={styles.errorText} accessibilityRole="alert">
                  {errors.link}
                </Text>
              ) : null}
              {linkIsMember && linkCircleId ? (
                <TouchableOpacity
                  accessibilityRole="button"
                  accessibilityLabel="Open circle"
                  onPress={() => openCircle(linkCircleId)}
                  style={styles.primaryButton}
                >
                  <Text style={styles.primaryButtonText}>Open circle</Text>
                </TouchableOpacity>
              ) : (
                <View style={styles.actions}>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Not now"
                    onPress={() => router.back()}
                    style={styles.secondaryButton}
                  >
                    <Text style={styles.secondaryButtonText}>Not now</Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    accessibilityRole="button"
                    accessibilityLabel="Join with invitation link"
                    onPress={() => void handleRedeem()}
                    disabled={busyId !== null}
                    style={[styles.primaryButton, styles.flex]}
                  >
                    {busyId === "link" ? (
                      <ActivityIndicator size="small" color={COLORS.white} />
                    ) : (
                      <Text style={styles.primaryButtonText}>Join circle</Text>
                    )}
                  </TouchableOpacity>
                </View>
              )}
            </View>
          ) : null}

          {loadError ? (
            <View style={styles.card} accessibilityRole="alert">
              <Text style={styles.errorText}>{loadError}</Text>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Try again"
                onPress={() => void load()}
                style={styles.secondaryButton}
              >
                <Text style={styles.secondaryButtonText}>Try again</Text>
              </TouchableOpacity>
            </View>
          ) : invitations.length === 0 && !linkToken ? (
            <View style={styles.center}>
              <Ionicons name="mail-open-outline" size={44} color="#B8C4C4" />
              <Text style={styles.circleName}>No invitations</Text>
              <Text style={styles.meta}>
                Invitations to join a circle will appear here.
              </Text>
            </View>
          ) : (
            invitations.map(renderInvitation)
          )}
        </ScrollView>
      )}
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
    gap: 8,
  },
  content: { padding: 16, gap: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
    gap: 10,
  },
  cardHeader: { flexDirection: "row", gap: 12, alignItems: "flex-start" },
  sectionTitle: { fontSize: 16, fontWeight: "700", color: "#111827" },
  circleName: { fontSize: 17, fontWeight: "700", color: "#111827" },
  description: { fontSize: 14, color: "#374151" },
  meta: { fontSize: 13, color: "#6B7280" },
  notice: {
    padding: 12,
    borderRadius: 12,
    backgroundColor: "#EAF7EF",
    color: "#14804A",
    fontSize: 13,
  },
  errorText: { fontSize: 13, color: "#B42318" },
  actions: { flexDirection: "row", gap: 10 },
  primaryButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
  },
  primaryButtonText: { color: COLORS.white, fontWeight: "700" },
  secondaryButton: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 12,
    paddingHorizontal: 16,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  secondaryButtonText: { color: COLORS.primary, fontWeight: "700" },
});
