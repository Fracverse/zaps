/**
 * Split Payment Details  (#1288, #1299)
 *
 * Loads a single split by its id and shows the bill, method, deadline,
 * paid / outstanding figures and each participant's contribution status.
 * A 401/403 from the backend hides all figures behind an access message.
 * Creators can review cancellation consequences and cancel when permitted.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  RefreshControl,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../../src/constants/colors";
import {
  cancelSplitPayment,
  createSplitShareLink,
  fetchSplitById,
  getSplitCancellationPreview,
  type SplitCancellationPreview,
  type SplitPayment,
} from "../../src/services/splitService";
import {
  contributionPaymentStatus,
  outstandingContribution,
  participantPaidAmount,
} from "../../src/utils/splitContribution";

const fmt = (amount: number, asset: string) => `${amount.toLocaleString()} ${asset}`;

function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.row}>
      <Text style={styles.label}>{label}</Text>
      <Text style={styles.value}>{value}</Text>
    </View>
  );
}

export default function SplitDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [split, setSplit] = useState<SplitPayment | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [cancelPreview, setCancelPreview] = useState<SplitCancellationPreview | null>(null);
  const [cancelling, setCancelling] = useState(false);
  const [sharing, setSharing] = useState(false);

  const load = useCallback(async (isRefresh = false) => {
    if (!id) return;
    if (isRefresh) setRefreshing(true);
    setError("");
    try {
      const result = await fetchSplitById(id);
      setSplit(result);
      // Permission-aware cancellation preview (backend enforces access).
      try {
        const preview = await getSplitCancellationPreview(id);
        setCancelPreview(preview);
      } catch {
        // No permission or not cancellable; hide cancel action.
        setCancelPreview(null);
      }
    } catch (e) {
      setSplit(null);
      setCancelPreview(null);
      const msg = e instanceof Error ? e.message : "";
      setError(/HTTP 40[13]/.test(msg)
        ? "You don't have access to this split payment."
        : "Could not load this split. Pull down to retry.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [id]);

  useEffect(() => { load(); }, [load]);

  async function onShare() {
    if (!split || sharing) return;
    setSharing(true);
    try {
      const link = await createSplitShareLink(split.id);
      if (link.is_expired || (link.expires_at && new Date(link.expires_at).getTime() < Date.now())) {
        Alert.alert("Invitation expired", "This invitation link has expired. Generate a new link to share.");
        return;
      }
      const url = link.invite_url;
      Alert.alert("Share split", "Share an invitation link. The link does not expose private payment details.", [
        {
          text: "Copy link",
          onPress: async () => {
            await Clipboard.setStringAsync(url);
            Alert.alert("Link copied", "Invitation link copied to clipboard.");
          },
        },
        {
          text: "Share",
          onPress: async () => {
            await Share.share({
              message: `Join my split payment "${split.title}" on Zaps: ${url}`,
              url,
              title: "Split payment invitation",
            });
          },
        },
        { text: "Close", style: "cancel" },
      ]);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "";
      Alert.alert(
        "Could not share split",
        /expired/i.test(msg)
          ? "This invitation link has expired. Please try again to generate a new one."
          : "Unable to create a share link. Please try again."
      );
    } finally {
      setSharing(false);
    }
  }

  async function onCancel() {
    if (!split || !cancelPreview?.can_cancel || cancelling) return;

    const consequences = [
      `Cancel "${split.title}"?`,
      "",
      cancelPreview.has_contributions
        ? `Participants have already contributed ${fmt(cancelPreview.contributed_amount, split.asset)}. Existing payments will not be discarded.`
        : "No contributions have been recorded yet.",
      cancelPreview.refund_required
        ? "Refunds will be required for contributed amounts."
        : "No refunds are required.",
      cancelPreview.settlement_required
        ? "Settlement review is required before closure."
        : "No settlement action is required.",
      `Affected participants will be notified (${cancelPreview.affected_participants}).`,
      cancelPreview.notice ? `\n${cancelPreview.notice}` : "",
      "\nThis action cannot be undone and the split will stop accepting contributions.",
    ]
      .filter(Boolean)
      .join("\n");

    Alert.alert("Cancel split payment", consequences, [
      { text: "Keep split", style: "cancel" },
      {
        text: "Cancel split",
        style: "destructive",
        onPress: async () => {
          setCancelling(true);
          try {
            const res = await cancelSplitPayment(split.id);
            Alert.alert(
              "Split cancelled",
              res.refund_required || res.settlement_required
                ? "The split was cancelled. Existing contributions remain recorded and required refunds/settlements are shown below."
                : "The split was cancelled. Affected participants were notified."
            );
            await load();
          } catch (e) {
            const msg = e instanceof Error ? e.message : "";
            Alert.alert(
              "Could not cancel split",
              /HTTP 40[13]/.test(msg)
                ? "You do not have permission to cancel this split."
                : "The split could not be cancelled. Please try again."
            );
          } finally {
            setCancelling(false);
          }
        },
      },
    ]);
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </SafeAreaView>
    );
  }

  const paidCount = split?.participants.filter((p) => p.paid).length ?? 0;
  const canPay = !!split && split.status !== "completed" && split.status !== "cancelled" && split.remaining_balance > 0;
  const canCancel = !!split && split.status !== "cancelled" && split.status !== "completed" && !!cancelPreview?.can_cancel;

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(true)} tintColor={COLORS.primary} />}
      >
        {error || !split ? (
          <Text style={styles.error}>{error || "Split not found."}</Text>
        ) : (
          <>
            <View style={styles.titleRow}>
              <View style={{ flex: 1 }}>
                <Text style={styles.title}>{split.title}</Text>
                {!!split.description && <Text style={styles.sub}>{split.description}</Text>}
                <Text style={styles.sub}>Created by {split.creator_username}</Text>
              </View>
              <TouchableOpacity
                style={styles.shareBtn}
                onPress={onShare}
                disabled={sharing}
                accessibilityLabel="Share split payment"
              >
                {sharing ? (
                  <ActivityIndicator size="small" color={COLORS.primary} />
                ) : (
                  <Ionicons name="share-outline" size={22} color={COLORS.primary} />
                )}
              </TouchableOpacity>
            </View>

            <View style={styles.card}>
              <Row label="Total bill" value={fmt(split.total_amount, split.asset)} />
              <Row label="Split method" value={split.split_method} />
              <Row label="Participants" value={`${split.participants.length} (${paidCount} paid)`} />
              <Row label="Total paid" value={fmt(split.amount_paid, split.asset)} />
              <Row label="Outstanding" value={fmt(split.remaining_balance, split.asset)} />
              <Row label="Status" value={split.status} />
              <Row label="Deadline" value={split.deadline ? new Date(split.deadline).toLocaleDateString() : "None"} />
            </View>

            {split.status === "cancelled" && (
              <View style={styles.noticeCard}>
                <Text style={styles.noticeTitle}>This split is cancelled</Text>
                <Text style={styles.noticeText}>
                  New contributions are disabled. Any existing contributions remain recorded and any required refunds or settlements must be handled.
                </Text>
              </View>
            )}

            <Text style={styles.section}>Contributions</Text>
            {split.participants.map((p) => {
              const paid = participantPaidAmount(p);
              const outstanding = outstandingContribution(p);
              const status = contributionPaymentStatus(p);
              return (
                <View key={p.address} style={styles.participantCard}>
                  <View style={styles.row}>
                    <Text style={styles.value}>{p.username || p.address}</Text>
                    <Text
                      style={[
                        styles.value,
                        {
                          color:
                            status === "paid"
                              ? "#2E7D32"
                              : status === "partial"
                                ? "#1565C0"
                                : "#E65100",
                        },
                      ]}
                    >
                      {status.charAt(0).toUpperCase() + status.slice(1)}
                    </Text>
                  </View>
                  <Row label="Assigned" value={fmt(p.amount, split.asset)} />
                  <Row label="Paid" value={fmt(paid, split.asset)} />
                  <Row label="Outstanding" value={fmt(outstanding, split.asset)} />
                </View>
              );
            })}

            {canPay && (
              <TouchableOpacity
                style={styles.payBtn}
                onPress={() =>
                  router.push({
                    pathname: "/splits/pay",
                    params: { id: split.id },
                  })
                }
              >
                <Text style={styles.payText}>Pay my share</Text>
              </TouchableOpacity>
            )}

            {canCancel && (
              <View style={styles.cancelSection}>
                <Text style={styles.section}>Cancel split</Text>
                <Text style={styles.cancelHint}>
                  Cancelling stops new contributions. Existing payments are not discarded
                  {cancelPreview?.has_contributions
                    ? ` and ${fmt(cancelPreview.contributed_amount, split.asset)} already contributed will require refund/settlement review.`
                    : "."}
                </Text>
                {cancelPreview?.refund_required && (
                  <Text style={styles.cancelWarn}>Refunds will be required for contributed funds.</Text>
                )}
                {cancelPreview?.settlement_required && (
                  <Text style={styles.cancelWarn}>Settlement review will be required.</Text>
                )}
                <TouchableOpacity
                  style={[styles.cancelBtn, cancelling && styles.btnDisabled]}
                  onPress={onCancel}
                  disabled={cancelling}
                >
                  {cancelling ? (
                    <ActivityIndicator color={COLORS.white} />
                  ) : (
                    <Text style={styles.cancelBtnText}>Cancel split payment</Text>
                  )}
                </TouchableOpacity>
              </View>
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  scroll: { padding: 20, gap: 8 },
  title: { fontSize: 22, fontWeight: "700", color: COLORS.primary },
  sub: { fontSize: 14, color: "#666" },
  titleRow: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  shareBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.gray,
    alignItems: "center",
    justifyContent: "center",
  },
  card: { backgroundColor: COLORS.gray, borderRadius: 12, padding: 16, marginTop: 12, gap: 8 },
  row: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 4 },
  participantCard: {
    backgroundColor: COLORS.gray,
    borderRadius: 10,
    padding: 12,
    marginTop: 8,
  },
  label: { fontSize: 14, color: "#666" },
  value: { fontSize: 14, fontWeight: "600", color: COLORS.darkGray },
  section: { fontSize: 16, fontWeight: "700", color: COLORS.primary, marginTop: 16 },
  error: { textAlign: "center", color: "#C62828", marginTop: 40 },
  payBtn: { backgroundColor: COLORS.primary, borderRadius: 12, padding: 16, alignItems: "center", marginTop: 20 },
  payText: { color: COLORS.white, fontWeight: "700", fontSize: 16 },
  noticeCard: {
    backgroundColor: "#FDECEA",
    borderRadius: 12,
    padding: 14,
    marginTop: 12,
    gap: 4,
  },
  noticeTitle: { fontSize: 14, fontWeight: "700", color: "#C62828" },
  noticeText: { fontSize: 13, color: "#7A1F1F", lineHeight: 18 },
  cancelSection: { marginTop: 8, gap: 8 },
  cancelHint: { fontSize: 13, color: "#666", lineHeight: 18 },
  cancelWarn: { fontSize: 13, color: "#B26A00", lineHeight: 18 },
  cancelBtn: {
    backgroundColor: "#C62828",
    borderRadius: 12,
    padding: 14,
    alignItems: "center",
    marginTop: 4,
  },
  cancelBtnText: { color: COLORS.white, fontWeight: "700", fontSize: 15 },
  btnDisabled: { opacity: 0.6 },
});
