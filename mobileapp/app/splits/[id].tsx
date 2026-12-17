/**
 * Split Payment Details  (#1288)
 *
 * Loads a single split by its id and shows the bill, method, deadline,
 * paid / outstanding figures and each participant's contribution status.
 * A 401/403 from the backend hides all figures behind an access message.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocalSearchParams, useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import { fetchSplitById, type SplitPayment } from "../../src/services/splitService";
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

  const load = useCallback(async (isRefresh = false) => {
    if (!id) return;
    if (isRefresh) setRefreshing(true);
    setError("");
    try {
      setSplit(await fetchSplitById(id));
    } catch (e) {
      setSplit(null);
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

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </SafeAreaView>
    );
  }

  const paidCount = split?.participants.filter((p) => p.paid).length ?? 0;
  const canPay = !!split && split.status !== "completed" && split.status !== "cancelled" && split.remaining_balance > 0;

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
            <Text style={styles.title}>{split.title}</Text>
            {!!split.description && <Text style={styles.sub}>{split.description}</Text>}
            <Text style={styles.sub}>Created by {split.creator_username}</Text>

            <View style={styles.card}>
              <Row label="Total bill" value={fmt(split.total_amount, split.asset)} />
              <Row label="Split method" value={split.split_method} />
              <Row label="Participants" value={`${split.participants.length} (${paidCount} paid)`} />
              <Row label="Total paid" value={fmt(split.amount_paid, split.asset)} />
              <Row label="Outstanding" value={fmt(split.remaining_balance, split.asset)} />
              <Row label="Deadline" value={split.deadline ? new Date(split.deadline).toLocaleDateString() : "None"} />
            </View>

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
});
