import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import {
  CircleEmptyState,
  CircleErrorState,
  CircleLoadingState,
} from "../../../src/components/CircleStateViews";
import { COLORS } from "../../../src/constants/colors";
import { fetchCirclePayoutHistory } from "../../../src/services/circleService";
import type {
  CirclePayoutApprovalStatus,
  CirclePayoutRecord,
  CirclePayoutStatus,
} from "../../../src/types/circle";
import {
  PAYOUT_METHOD_LABELS,
  type PayoutStatusFilter,
  filterPayoutsByStatus,
  formatCircleAmount,
  isValidStellarTxHash,
  mergeUniqueById,
  truncateReference,
} from "../../../src/utils/circleOperations";
import {
  MISSING_CIRCLE_ERROR,
  logCircleError,
  toCircleErrorInfo,
  type CircleErrorInfo,
} from "../../../src/utils/circleErrors";

const STATUS_FILTERS: { label: string; value: PayoutStatusFilter }[] = [
  { label: "All", value: "ALL" },
  { label: "Pending", value: "PENDING" },
  { label: "Approved", value: "APPROVED" },
  { label: "Rejected", value: "REJECTED" },
  { label: "Completed", value: "COMPLETED" },
];

function getPayoutBadgeStyle(
  status: CirclePayoutStatus | CirclePayoutApprovalStatus
) {
  switch (status) {
    case "COMPLETED":
      return { bg: "#EAF7EF", text: "#14804A", label: "Completed" };
    case "APPROVED":
      return { bg: "#EFF6FF", text: "#1D4ED8", label: "Approved" };
    case "REJECTED":
    case "FAILED":
      return {
        bg: "#FEF3F2",
        text: "#B42318",
        label: status === "FAILED" ? "Failed" : "Rejected",
      };
    case "PENDING":
    default:
      return { bg: "#FFF4E5", text: "#B45309", label: "Pending" };
  }
}

export default function CirclePayoutHistoryScreen() {
  const router = useRouter();
  const { id, payoutId } = useLocalSearchParams<{
    id: string | string[];
    payoutId?: string | string[];
  }>();
  const circleId = Array.isArray(id) ? id[0] : id;
  const targetPayoutId = Array.isArray(payoutId) ? payoutId[0] : payoutId;

  const requestSeq = useRef(0);
  const autoOpenedRef = useRef(false);

  const [payouts, setPayouts] = useState<CirclePayoutRecord[]>([]);
  const [filter, setFilter] = useState<PayoutStatusFilter>("ALL");
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<CircleErrorInfo | null>(null);
  const [unauthorized, setUnauthorized] = useState(false);
  const [selectedPayout, setSelectedPayout] =
    useState<CirclePayoutRecord | null>(null);

  const loadPayouts = useCallback(
    async (
      statusFilter: PayoutStatusFilter,
      nextPage: number,
      append: boolean
    ) => {
      const currentSeq = ++requestSeq.current;

      if (!circleId) {
        setError(MISSING_CIRCLE_ERROR);
        setLoading(false);
        return;
      }

      if (!append) {
        setError(null);
        setUnauthorized(false);
      }

      try {
        const result = await fetchCirclePayoutHistory(circleId, {
          status: statusFilter === "ALL" ? undefined : statusFilter,
          page: nextPage,
          perPage: 20,
        });
        if (currentSeq !== requestSeq.current) return;

        setPayouts((prev) =>
          append ? mergeUniqueById(prev, result.payouts) : result.payouts
        );
        setPage(result.page);
        setHasMore(result.has_more);
      } catch (err) {
        if (currentSeq !== requestSeq.current) return;
        logCircleError("payout history load", err);
        const info = toCircleErrorInfo(err);
        if (info.kind === "unauthorized" || info.kind === "forbidden") {
          setPayouts([]);
          setUnauthorized(true);
        }
        setError(info);
      } finally {
        if (currentSeq === requestSeq.current) {
          setLoading(false);
          setRefreshing(false);
          setLoadingMore(false);
        }
      }
    },
    [circleId]
  );

  useEffect(() => {
    setLoading(true);
    void loadPayouts(filter, 1, false);
    return () => {
      requestSeq.current += 1;
    };
  }, [circleId, filter, loadPayouts]);

  // Auto-open payout detail modal when navigated from a payout notification
  useEffect(() => {
    if (!targetPayoutId || autoOpenedRef.current || payouts.length === 0) {
      return;
    }
    const matched = payouts.find(
      (item) =>
        item.id === targetPayoutId ||
        String(item.request_id) === targetPayoutId
    );
    if (matched) {
      autoOpenedRef.current = true;
      setSelectedPayout(matched);
    }
  }, [targetPayoutId, payouts]);

  const visiblePayouts = useMemo(
    () => filterPayoutsByStatus(payouts, filter),
    [payouts, filter]
  );

  const handleRefresh = async () => {
    setRefreshing(true);
    await loadPayouts(filter, 1, false);
  };

  const handleLoadMore = async () => {
    if (!hasMore || loadingMore || loading) return;
    setLoadingMore(true);
    await loadPayouts(filter, page + 1, true);
  };

  const renderPayoutItem = ({ item }: { item: CirclePayoutRecord }) => {
    const approvalBadge = getPayoutBadgeStyle(item.approval_status);
    const payoutBadge = getPayoutBadgeStyle(item.payout_status);
    const recipientLabel = item.recipient_username
      ? `@${item.recipient_username}`
      : truncateReference(item.recipient);

    return (
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={`Payout of ${formatCircleAmount(item.amount, item.currency)} to ${recipientLabel}, status ${payoutBadge.label}`}
        onPress={() => setSelectedPayout(item)}
        activeOpacity={0.7}
        style={styles.payoutCard}
      >
        <View style={styles.cardTopRow}>
          <View style={styles.recipientBlock}>
            <Text style={styles.recipientText}>{recipientLabel}</Text>
            <Text style={styles.dateText}>
              {new Date(item.created_at).toLocaleDateString(undefined, {
                year: "numeric",
                month: "short",
                day: "numeric",
              })}
            </Text>
          </View>
          <Text style={styles.amountText}>
            {formatCircleAmount(item.amount, item.currency)}
          </Text>
        </View>

        <View style={styles.referenceRow}>
          <Ionicons name="receipt-outline" size={14} color="#6B7280" />
          <Text style={styles.referenceText}>
            {item.transaction_reference
              ? `Ref: ${truncateReference(item.transaction_reference, 8, 8)}`
              : "Transaction reference pending"}
          </Text>
        </View>

        <View style={styles.badgesRow}>
          <View style={[styles.badge, { backgroundColor: approvalBadge.bg }]}>
            <Text style={[styles.badgeText, { color: approvalBadge.text }]}>
              Approval: {approvalBadge.label} ({item.current_approvals}/
              {item.required_threshold})
            </Text>
          </View>
          <View style={[styles.badge, { backgroundColor: payoutBadge.bg }]}>
            <Text style={[styles.badgeText, { color: payoutBadge.text }]}>
              Payout: {payoutBadge.label}
            </Text>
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
        <Text style={styles.headerTitle}>Payout History</Text>
        {circleId && !unauthorized ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Request new payout"
            onPress={() =>
              router.push(
                `/circles/${encodeURIComponent(circleId)}/payout-request`
              )
            }
            style={styles.iconButton}
          >
            <Ionicons
              name="add-circle-outline"
              size={24}
              color={COLORS.primary}
            />
          </TouchableOpacity>
        ) : (
          <View style={styles.iconButton} />
        )}
      </View>

      {unauthorized ? (
        <View style={styles.centered} accessibilityRole="alert">
          <Ionicons
            name="lock-closed-outline"
            size={46}
            color={COLORS.primary}
          />
          <Text style={styles.emptyTitle}>{error?.title ?? "Access Restricted"}</Text>
          <Text style={styles.errorText}>{error?.message}</Text>
        </View>
      ) : (
        <>
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.filterRow}
            style={styles.filterBar}
          >
            {STATUS_FILTERS.map((option) => (
              <TouchableOpacity
                key={option.value}
                accessibilityRole="button"
                accessibilityState={{ selected: filter === option.value }}
                onPress={() => setFilter(option.value)}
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
          </ScrollView>

          {loading ? (
            <CircleLoadingState label="Loading payout records..." />
          ) : error && visiblePayouts.length === 0 ? (
            <CircleErrorState
              error={error}
              onRetry={() => void loadPayouts(filter, 1, false)}
            />
          ) : (
            <FlatList
              data={visiblePayouts}
              keyExtractor={(item) => item.id}
              renderItem={renderPayoutItem}
              contentContainerStyle={
                visiblePayouts.length === 0
                  ? styles.emptyListContainer
                  : styles.listContent
              }
              refreshing={refreshing}
              onRefresh={() => void handleRefresh()}
              onEndReached={() => void handleLoadMore()}
              onEndReachedThreshold={0.3}
              ListEmptyComponent={
                <CircleEmptyState
                  icon="cash-outline"
                  title="No payouts found"
                  message={
                    filter === "ALL"
                      ? "No payout requests have been recorded for this circle yet."
                      : `There are no ${filter.toLowerCase()} payouts right now.`
                  }
                  actionLabel={
                    unauthorized ? undefined : "Request a payout"
                  }
                  onAction={() => router.push(`/circles/${circleId}/payout-request`)}
                />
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

      {/* Payout Detail Modal */}
      <Modal
        visible={selectedPayout !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setSelectedPayout(null)}
      >
        <SafeAreaView style={styles.modalContainer} edges={["top"]}>
          <View style={styles.header}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Close payout details"
              onPress={() => setSelectedPayout(null)}
              style={styles.iconButton}
            >
              <Ionicons name="close" size={24} color={COLORS.primary} />
            </TouchableOpacity>
            <Text style={styles.headerTitle}>Payout Details</Text>
            <View style={styles.iconButton} />
          </View>

          {selectedPayout ? (
            <ScrollView contentContainerStyle={styles.modalContent}>
              <View style={styles.detailCard}>
                <Text style={styles.detailAmount}>
                  {formatCircleAmount(
                    selectedPayout.amount,
                    selectedPayout.currency
                  )}
                </Text>
                <Text style={styles.detailSubheading}>
                  Request #{String(selectedPayout.request_id)}
                </Text>

                <DetailRow
                  label="Recipient"
                  value={
                    selectedPayout.recipient_username
                      ? `@${selectedPayout.recipient_username}`
                      : truncateReference(selectedPayout.recipient, 8, 8)
                  }
                />
                <DetailRow
                  label="Destination Address"
                  value={selectedPayout.recipient}
                />
                {selectedPayout.payout_method ? (
                  <DetailRow
                    label="Payout Method"
                    value={PAYOUT_METHOD_LABELS[selectedPayout.payout_method]}
                  />
                ) : null}
                <DetailRow
                  label="Approval Status"
                  value={`${selectedPayout.approval_status} (${selectedPayout.current_approvals}/${selectedPayout.required_threshold})`}
                />
                <DetailRow
                  label="Payout Status"
                  value={selectedPayout.payout_status}
                />
                <DetailRow
                  label="Requested Date"
                  value={new Date(selectedPayout.created_at).toLocaleString()}
                />
                {selectedPayout.executed_at ? (
                  <DetailRow
                    label="Executed Date"
                    value={new Date(selectedPayout.executed_at).toLocaleString()}
                  />
                ) : null}
                <DetailRow
                  label="Transaction Reference"
                  value={
                    selectedPayout.transaction_reference
                      ? isValidStellarTxHash(
                          selectedPayout.transaction_reference
                        )
                        ? `${selectedPayout.transaction_reference} (Stellar Tx)`
                        : selectedPayout.transaction_reference
                      : "Pending settlement"
                  }
                />
                {selectedPayout.purpose ? (
                  <DetailRow label="Purpose" value={selectedPayout.purpose} />
                ) : null}
                {selectedPayout.description ? (
                  <DetailRow
                    label="Description"
                    value={selectedPayout.description}
                  />
                ) : null}
              </View>

              {selectedPayout.approvers.length > 0 ? (
                <View style={styles.detailCard}>
                  <Text style={styles.sectionTitle}>Approvers</Text>
                  {selectedPayout.approvers.map((approver) => (
                    <View key={approver} style={styles.approverRow}>
                      <Ionicons
                        name="checkmark-circle"
                        size={16}
                        color="#14804A"
                      />
                      <Text style={styles.approverText}>
                        {truncateReference(approver, 10, 8)}
                      </Text>
                    </View>
                  ))}
                </View>
              ) : null}
            </ScrollView>
          ) : null}
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={styles.detailValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F9F8" },
  modalContainer: { flex: 1, backgroundColor: "#F7F9F8" },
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
  filterBar: { maxHeight: 56, flexGrow: 0 },
  filterRow: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 8,
    alignItems: "center",
  },
  filterChip: {
    paddingHorizontal: 14,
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
  listContent: { padding: 16, gap: 12, paddingBottom: 32 },
  emptyListContainer: { flexGrow: 1, padding: 16 },
  payoutCard: {
    backgroundColor: COLORS.white,
    borderRadius: 14,
    padding: 14,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    gap: 10,
  },
  cardTopRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 10,
  },
  recipientBlock: { flex: 1 },
  recipientText: {
    color: "#111827",
    fontFamily: "Outfit_700Bold",
    fontSize: 15,
  },
  dateText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
    marginTop: 2,
  },
  amountText: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 16,
  },
  referenceRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  referenceText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  badgesRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
  },
  badge: {
    borderRadius: 999,
    paddingHorizontal: 10,
    paddingVertical: 4,
  },
  badgeText: {
    fontFamily: "Outfit_500Medium",
    fontSize: 11,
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
  modalContent: { padding: 16, gap: 14, paddingBottom: 32 },
  detailCard: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    gap: 10,
  },
  detailAmount: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 24,
    textAlign: "center",
  },
  detailSubheading: {
    color: "#6B7280",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
    textAlign: "center",
    marginBottom: 8,
  },
  detailRow: {
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
    paddingTop: 10,
    gap: 3,
  },
  detailLabel: {
    color: "#6B7280",
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  detailValue: {
    color: "#111827",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  sectionTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 15,
  },
  approverRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  approverText: {
    color: "#374151",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
  },
});
