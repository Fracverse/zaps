import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  FlatList,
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
  CircleServiceError,
  fetchCircleMembershipRequests,
  fetchCirclePreview,
  fetchMyMembershipRequest,
  reviewCircleMembershipRequest,
  submitMembershipRequest,
} from "../../../src/services/circleService";
import type {
  CircleMembershipRequest,
  CirclePreview,
  MembershipRequestStatus,
} from "../../../src/types/circle";
import {
  canSubmitMembershipRequest,
  mergeUniqueById,
  truncateReference,
  upsertMembershipRequest,
} from "../../../src/utils/circleOperations";

type RequestStatusFilter = "ALL" | MembershipRequestStatus;

const FILTER_OPTIONS: { label: string; value: RequestStatusFilter }[] = [
  { label: "Pending", value: "PENDING" },
  { label: "Approved", value: "APPROVED" },
  { label: "Rejected", value: "REJECTED" },
  { label: "All", value: "ALL" },
];

function getStatusBadgeStyle(status: MembershipRequestStatus) {
  switch (status) {
    case "APPROVED":
      return {
        bg: "#EAF7EF",
        text: "#14804A",
        icon: "checkmark-circle-outline" as const,
        label: "Approved",
      };
    case "REJECTED":
      return {
        bg: "#FEF3F2",
        text: "#B42318",
        icon: "close-circle-outline" as const,
        label: "Rejected",
      };
    case "PENDING":
    default:
      return {
        bg: "#FFF4E5",
        text: "#B45309",
        icon: "time-outline" as const,
        label: "Pending Review",
      };
  }
}

export default function CircleMembershipRequestsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const requestSeq = useRef(0);
  const [circle, setCircle] = useState<CirclePreview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);

  // Requester mode state
  const [myRequest, setMyRequest] = useState<CircleMembershipRequest | null>(
    null
  );
  const [note, setNote] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submitSuccess, setSubmitSuccess] = useState("");

  // Administrator review mode state
  const [requests, setRequests] = useState<CircleMembershipRequest[]>([]);
  const [filter, setFilter] = useState<RequestStatusFilter>("PENDING");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [reviewReason, setReviewReason] = useState("");
  const [processingIds, setProcessingIds] = useState<Set<string>>(
    () => new Set()
  );

  const isAdmin = circle?.role === "ADMIN";

  const loadAdminRequests = useCallback(
    async (
      targetCircleId: string,
      statusFilter: RequestStatusFilter,
      nextPage: number,
      append: boolean
    ) => {
      const result = await fetchCircleMembershipRequests(targetCircleId, {
        status: statusFilter === "ALL" ? undefined : statusFilter,
        page: nextPage,
        perPage: 20,
      });

      setRequests((prev) =>
        append ? mergeUniqueById(prev, result.requests) : result.requests
      );
      setPage(result.page);
      setHasMore(result.has_more);
    },
    []
  );

  const loadInitial = useCallback(
    async (statusFilter: RequestStatusFilter = filter) => {
      const currentSeq = ++requestSeq.current;
      setError("");
      setUnauthorized(false);
      setSubmitError("");

      if (!circleId) {
        setError("Circle identifier is missing.");
        setLoading(false);
        return;
      }

      setLoading(true);
      try {
        const preview = await fetchCirclePreview(circleId);
        if (currentSeq !== requestSeq.current) return;
        setCircle(preview);

        if (preview.role === "ADMIN") {
          await loadAdminRequests(circleId, statusFilter, 1, false);
        } else {
          const existing = await fetchMyMembershipRequest(circleId);
          if (currentSeq !== requestSeq.current) return;
          setMyRequest(existing);
        }
      } catch (err) {
        if (currentSeq !== requestSeq.current) return;
        if (err instanceof CircleServiceError && err.statusCode === 401) {
          setUnauthorized(true);
          setError("Sign in to manage circle membership requests.");
        } else if (err instanceof CircleServiceError && err.statusCode === 403) {
          setUnauthorized(true);
          setError(
            "You do not have permission to view membership requests for this circle."
          );
        } else {
          setError(
            err instanceof Error
              ? err.message
              : "Unable to load membership requests."
          );
        }
      } finally {
        if (currentSeq === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [circleId, filter, loadAdminRequests]
  );

  useEffect(() => {
    void loadInitial(filter);
    return () => {
      requestSeq.current += 1;
    };
  }, [circleId]);

  const handleFilterChange = async (nextFilter: RequestStatusFilter) => {
    if (nextFilter === filter || !circleId || !isAdmin) return;
    setFilter(nextFilter);
    setLoading(true);
    setError("");
    try {
      await loadAdminRequests(circleId, nextFilter, 1, false);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to filter membership requests."
      );
    } finally {
      setLoading(false);
    }
  };

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadInitial(filter);
  };

  const handleLoadMore = async () => {
    if (!circleId || !isAdmin || !hasMore || loadingMore || loading) return;
    setLoadingMore(true);
    try {
      await loadAdminRequests(circleId, filter, page + 1, true);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to load additional requests."
      );
    } finally {
      setLoadingMore(false);
    }
  };

  const requestGuard = useMemo(() => {
    if (!circle) {
      return { allowed: false, reason: "Circle details unavailable." };
    }
    return canSubmitMembershipRequest(
      circle,
      myRequest?.status ?? circle.membership_request_status ?? null,
      submitting
    );
  }, [circle, myRequest, submitting]);

  const handleSubmitRequest = async () => {
    if (!circleId || !requestGuard.allowed) return;
    setSubmitting(true);
    setSubmitError("");
    setSubmitSuccess("");
    try {
      const created = await submitMembershipRequest(circleId, note);
      setMyRequest(created);
      setNote("");
      setSubmitSuccess(
        "Your membership request has been submitted and is awaiting administrator review."
      );
    } catch (err) {
      if (err instanceof CircleServiceError && err.statusCode === 409) {
        setSubmitError(
          "You already have an active membership request for this circle."
        );
        const latest = await fetchMyMembershipRequest(circleId).catch(() => null);
        if (latest) setMyRequest(latest);
      } else {
        setSubmitError(
          err instanceof Error
            ? err.message
            : "Unable to submit membership request."
        );
      }
    } finally {
      setSubmitting(false);
    }
  };

  const executeReview = async (
    reqItem: CircleMembershipRequest,
    approve: boolean
  ) => {
    if (!circleId || processingIds.has(reqItem.id)) return;
    setProcessingIds((prev) => {
      const next = new Set(prev);
      next.add(reqItem.id);
      return next;
    });
    setError("");
    try {
      const updated = await reviewCircleMembershipRequest(
        circleId,
        reqItem.id,
        approve,
        reviewReason
      );
      setRequests((prev) => {
        const merged = upsertMembershipRequest(prev, {
          ...reqItem,
          ...updated,
          status: approve ? "APPROVED" : "REJECTED",
          reason: reviewReason.trim() || updated.reason || null,
          reviewed_at: updated.reviewed_at ?? new Date().toISOString(),
        });
        if (filter === "ALL") return merged;
        return merged.filter((item) => item.status === filter);
      });
      setReviewReason("");
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : "Unable to update membership request."
      );
    } finally {
      setProcessingIds((prev) => {
        const next = new Set(prev);
        next.delete(reqItem.id);
        return next;
      });
    }
  };

  const confirmReview = (reqItem: CircleMembershipRequest, approve: boolean) => {
    const actionLabel = approve ? "Approve" : "Reject";
    Alert.alert(
      `${actionLabel} Membership Request`,
      `${actionLabel} @${reqItem.username}'s request to join ${circle?.name ?? "this circle"}?`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: actionLabel,
          style: approve ? "default" : "destructive",
          onPress: () => {
            void executeReview(reqItem, approve);
          },
        },
      ]
    );
  };

  const renderAdminItem = ({ item }: { item: CircleMembershipRequest }) => {
    const badge = getStatusBadgeStyle(item.status);
    const busy = processingIds.has(item.id);

    return (
      <View style={styles.requestCard}>
        <View style={styles.requestHeader}>
          <View style={styles.requesterInfo}>
            <Text style={styles.requesterName}>@{item.username}</Text>
            {item.requester_address ? (
              <Text style={styles.addressText}>
                {truncateReference(item.requester_address)}
              </Text>
            ) : null}
          </View>
          <View style={[styles.statusBadge, { backgroundColor: badge.bg }]}>
            <Ionicons name={badge.icon} size={14} color={badge.text} />
            <Text style={[styles.statusBadgeText, { color: badge.text }]}>
              {badge.label}
            </Text>
          </View>
        </View>

        {item.message ? (
          <Text style={styles.noteText}>"{item.message}"</Text>
        ) : null}

        <Text style={styles.metaText}>
          Requested {new Date(item.requested_at).toLocaleString()}
        </Text>

        {item.reason ? (
          <Text style={styles.reasonText}>Review note: {item.reason}</Text>
        ) : null}

        {item.status === "PENDING" ? (
          <View style={styles.actionRow}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Approve ${item.username}`}
              disabled={busy}
              onPress={() => confirmReview(item, true)}
              style={[styles.approveButton, busy && styles.buttonDisabled]}
            >
              {busy ? (
                <ActivityIndicator size="small" color={COLORS.white} />
              ) : (
                <>
                  <Ionicons
                    name="checkmark-outline"
                    size={16}
                    color={COLORS.white}
                  />
                  <Text style={styles.approveButtonText}>Approve</Text>
                </>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel={`Reject ${item.username}`}
              disabled={busy}
              onPress={() => confirmReview(item, false)}
              style={[styles.rejectButton, busy && styles.buttonDisabled]}
            >
              <Ionicons name="close-outline" size={16} color="#B42318" />
              <Text style={styles.rejectButtonText}>Reject</Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>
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
        <Text style={styles.headerTitle}>
          {isAdmin ? "Membership Requests" : "Request Membership"}
        </Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Refresh membership requests"
          onPress={() => void handleRefresh()}
          style={styles.iconButton}
        >
          <Ionicons name="refresh" size={20} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.mutedText}>Loading membership status...</Text>
        </View>
      ) : unauthorized ? (
        <View style={styles.centered} accessibilityRole="alert">
          <Ionicons
            name="lock-closed-outline"
            size={44}
            color={COLORS.primary}
          />
          <Text style={styles.emptyTitle}>Access restricted</Text>
          <Text style={styles.errorText}>{error}</Text>
        </View>
      ) : !circle ? (
        <View style={styles.centered} accessibilityRole="alert">
          <Ionicons
            name="alert-circle-outline"
            size={44}
            color={COLORS.primary}
          />
          <Text style={styles.errorText}>
            {error || "Unable to load circle membership requests."}
          </Text>
          <Button
            title="Try again"
            onPress={() => void loadInitial(filter)}
            style={styles.retryBtn}
          />
        </View>
      ) : isAdmin ? (
        <View style={styles.adminContainer}>
          {error ? (
            <View accessibilityRole="alert" style={styles.alertBanner}>
              <Text style={styles.alertText}>{error}</Text>
            </View>
          ) : null}

          <View style={styles.filterRow}>
            {FILTER_OPTIONS.map((option) => (
              <TouchableOpacity
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === option.value }}
                onPress={() => void handleFilterChange(option.value)}
                style={[
                  styles.filterChip,
                  filter === option.value && styles.filterChipActive,
                ]}
              >
                <Text
                  style={[
                    styles.filterChipText,
                    filter === option.value && styles.filterChipTextActive,
                  ]}
                >
                  {option.label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          <View style={styles.reasonBox}>
            <TextInput
              accessibilityLabel="Optional review reason"
              placeholder="Optional note to include with approval or rejection..."
              placeholderTextColor="#9CA3AF"
              value={reviewReason}
              onChangeText={setReviewReason}
              maxLength={240}
              style={styles.reasonInput}
            />
          </View>

          <FlatList
            data={requests}
            keyExtractor={(item) => item.id}
            renderItem={renderAdminItem}
            contentContainerStyle={
              requests.length === 0 ? styles.emptyListContainer : styles.listContent
            }
            refreshing={refreshing}
            onRefresh={() => void handleRefresh()}
            onEndReached={() => void handleLoadMore()}
            onEndReachedThreshold={0.3}
            ListEmptyComponent={
              <View style={styles.centered}>
                <Ionicons
                  name="people-outline"
                  size={44}
                  color="#9CA3AF"
                />
                <Text style={styles.emptyTitle}>No membership requests</Text>
                <Text style={styles.mutedText}>
                  There are no {filter === "ALL" ? "" : `${filter.toLowerCase()} `}
                  requests for this circle right now.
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
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.scrollContent}>
          <View style={styles.card}>
            <Text style={styles.circleTitle}>{circle.name}</Text>
            <Text style={styles.mutedText}>{circle.description}</Text>
            {circle.membership_restrictions ? (
              <View style={styles.rulesBlock}>
                <Text style={styles.fieldLabel}>Membership Requirements</Text>
                <Text style={styles.bodyText}>
                  {circle.membership_restrictions}
                </Text>
              </View>
            ) : null}
          </View>

          {myRequest ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Your Request Status</Text>
              {(() => {
                const badge = getStatusBadgeStyle(myRequest.status);
                return (
                  <View
                    style={[
                      styles.statusBadge,
                      styles.statusBadgeLarge,
                      { backgroundColor: badge.bg },
                    ]}
                  >
                    <Ionicons name={badge.icon} size={18} color={badge.text} />
                    <Text
                      style={[styles.statusBadgeText, { color: badge.text }]}
                    >
                      {badge.label}
                    </Text>
                  </View>
                );
              })()}
              <Text style={styles.metaText}>
                Submitted {new Date(myRequest.requested_at).toLocaleString()}
              </Text>
              {myRequest.reviewed_at ? (
                <Text style={styles.metaText}>
                  Reviewed {new Date(myRequest.reviewed_at).toLocaleString()}
                </Text>
              ) : null}
              {myRequest.reason ? (
                <Text style={styles.reasonText}>
                  Administrator note: {myRequest.reason}
                </Text>
              ) : null}
            </View>
          ) : null}

          {submitSuccess ? (
            <View style={styles.successBanner}>
              <Ionicons name="checkmark-circle" size={18} color="#14804A" />
              <Text style={styles.successText}>{submitSuccess}</Text>
            </View>
          ) : null}

          {submitError ? (
            <View accessibilityRole="alert" style={styles.alertBanner}>
              <Ionicons name="alert-circle-outline" size={18} color="#B42318" />
              <Text style={styles.alertText}>{submitError}</Text>
            </View>
          ) : null}

          {requestGuard.allowed ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Submit Request</Text>
              <Text style={styles.fieldLabel}>
                Introduction message (optional)
              </Text>
              <TextInput
                accessibilityLabel="Membership request message"
                placeholder="Share a short note with the circle administrators..."
                placeholderTextColor="#9CA3AF"
                value={note}
                onChangeText={setNote}
                multiline
                maxLength={300}
                editable={!submitting}
                style={styles.messageInput}
              />
              <Button
                title="Request Membership"
                onPress={() => void handleSubmitRequest()}
                loading={submitting}
                accessibilityHint="Submit a request to join this circle"
              />
            </View>
          ) : (
            <View style={styles.infoBanner}>
              <Ionicons
                name="information-circle-outline"
                size={18}
                color={COLORS.primary}
              />
              <Text style={styles.infoBannerText}>{requestGuard.reason}</Text>
            </View>
          )}
        </ScrollView>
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
  headerTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  adminContainer: { flex: 1 },
  scrollContent: { padding: 16, gap: 14, paddingBottom: 32 },
  listContent: { padding: 16, gap: 12, paddingBottom: 32 },
  emptyListContainer: { flexGrow: 1, padding: 16 },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    gap: 10,
  },
  requestCard: {
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    gap: 8,
  },
  requestHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
  },
  requesterInfo: { flex: 1 },
  requesterName: {
    color: "#111827",
    fontFamily: "Outfit_700Bold",
    fontSize: 15,
  },
  addressText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
    marginTop: 2,
  },
  statusBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
    alignSelf: "flex-start",
  },
  statusBadgeLarge: {
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  statusBadgeText: {
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  noteText: {
    color: "#374151",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    fontStyle: "italic",
  },
  metaText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  reasonText: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  actionRow: {
    flexDirection: "row",
    gap: 10,
    marginTop: 4,
  },
  approveButton: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  approveButtonText: {
    color: COLORS.white,
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  rejectButton: {
    flex: 1,
    minHeight: 40,
    borderRadius: 10,
    backgroundColor: "#FEF3F2",
    borderWidth: 1,
    borderColor: "#FECDCA",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
  },
  rejectButtonText: {
    color: "#B42318",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  buttonDisabled: { opacity: 0.55 },
  filterRow: {
    flexDirection: "row",
    gap: 8,
    paddingHorizontal: 16,
    paddingTop: 12,
    paddingBottom: 8,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: COLORS.white,
  },
  filterChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  filterChipText: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  filterChipTextActive: { color: COLORS.white },
  reasonBox: {
    paddingHorizontal: 16,
    paddingBottom: 6,
  },
  reasonInput: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 9,
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
    color: "#111827",
  },
  circleTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 20,
  },
  sectionTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 16,
  },
  fieldLabel: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  bodyText: {
    color: "#4B5563",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    lineHeight: 20,
  },
  mutedText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  rulesBlock: {
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
    paddingTop: 10,
    gap: 4,
  },
  messageInput: {
    backgroundColor: "#F9FAFB",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    padding: 12,
    minHeight: 84,
    textAlignVertical: "top",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    color: "#111827",
  },
  alertBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FEF3F2",
    borderRadius: 10,
    padding: 12,
    marginHorizontal: 16,
    marginTop: 10,
  },
  alertText: {
    flex: 1,
    color: "#B42318",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  successBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#EAF7EF",
    borderRadius: 10,
    padding: 12,
  },
  successText: {
    flex: 1,
    color: "#14804A",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  infoBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#E6F5E9",
    borderRadius: 12,
    padding: 14,
  },
  infoBannerText: {
    flex: 1,
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  emptyTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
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
