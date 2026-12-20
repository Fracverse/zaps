import React, { useCallback, useEffect, useMemo, useState } from "react";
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
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import { fetchSplitDashboard, type SplitPayment } from "../../src/services/splitService";
import { useNetworkStatus } from "../../src/hooks/useNetworkStatus";
import { useSplitRealtime } from "../../src/hooks/useSplitRealtime";
import { filterByCategory, normalizeCategory, SPLIT_CATEGORIES } from "../../src/utils/splitCategory";

type DashboardData = {
  active: SplitPayment[];
  created_by_me: SplitPayment[];
  received: SplitPayment[];
  completed: SplitPayment[];
  pending_contributions: SplitPayment[];
  cancelled?: SplitPayment[];
  overdue?: SplitPayment[];
  summary?: { total_outstanding?: number; total_collected?: number; total_volume?: number };
};

const EMPTY: DashboardData = {
  active: [],
  created_by_me: [],
  received: [],
  completed: [],
  pending_contributions: [],
  cancelled: [],
  overdue: [],
};

function formatAmount(amount: number, asset: string) {
  return `${amount.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${asset}`;
}

function SplitCard({ split, onPress }: { split: SplitPayment; onPress: () => void }) {
  return (
    <TouchableOpacity style={styles.card} onPress={onPress} accessibilityLabel={`Open split ${split.title}`}>
      <View style={styles.cardRow}>
        <Text style={styles.cardTitle} numberOfLines={1}>{split.title}</Text>
        <Text style={[styles.badge, split.status === "completed" ? styles.badgeDone : split.status === "cancelled" ? styles.badgeMuted : styles.badgeActive]}>
          {split.status}
        </Text>
      </View>
      <Text style={styles.cardAmount}>{formatAmount(split.total_amount, split.asset)}</Text>
      <Text style={styles.cardMeta}>{normalizeCategory(split.category)}</Text>
      <Text style={styles.cardMeta}>
        Paid {formatAmount(split.amount_paid ?? 0, split.asset)} · Remaining {formatAmount(split.remaining_balance ?? 0, split.asset)}
      </Text>
    </TouchableOpacity>
  );
}

function Section({ title, items, onPress }: { title: string; items: SplitPayment[]; onPress: (id: string) => void }) {
  if (!items.length) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title} ({items.length})</Text>
      {items.map((item) => (
        <SplitCard key={item.id} split={item} onPress={() => onPress(item.id)} />
      ))}
    </View>
  );
}

export default function SplitDashboardScreen() {
  const router = useRouter();
  const { isConnected } = useNetworkStatus();
  const [data, setData] = useState<DashboardData>(EMPTY);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [category, setCategory] = useState<string | null>(null);

  const load = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    setError(null);
    try {
      const res = await fetchSplitDashboard();
      setData({
        ...EMPTY,
        ...(res as unknown as DashboardData),
      });
      setLastUpdated(new Date());
    } catch (e) {
      setError("Could not load split payments. Please try again.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Real-time sync: refresh on split events (hook dedupes duplicate events).
  const { status: realtimeStatus } = useSplitRealtime({
    enabled: true,
    onEvent: () => {
      // Refresh on relevant events without forcing a loading spinner.
      void load(true);
    },
  });

  useEffect(() => {
    // If we missed live updates while offline, refresh when back online.
    if (isConnected) {
      void load(true);
    }
  }, [isConnected, load]);

  const onRefresh = useCallback(() => {
    setRefreshing(true);
    void load(true);
  }, [load]);

  const isOffline = isConnected === false;
  const sections = useMemo(
    () => [
      { title: "Created by you", items: data.created_by_me || [] },
      { title: "Received", items: data.received || [] },
      { title: "Active", items: data.active || [] },
      { title: "Pending contributions", items: data.pending_contributions || [] },
      { title: "Overdue", items: data.overdue || [] },
      { title: "Completed", items: data.completed || [] },
      { title: "Cancelled", items: data.cancelled || [] },
    ],
    [data]
  );
  const isEmpty = !loading && !error && sections.every((s) => s.items.length === 0);

  const openSplit = (id: string) => {
    router.push({ pathname: "/splits/[id]", params: { id } });
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={24} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.heading}>Split Payments</Text>
        <TouchableOpacity onPress={() => router.push("/splits/onboarding")} accessibilityLabel="Open split guide">
          <Ionicons name="help-circle-outline" size={24} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {isOffline ? (
        <View style={styles.bannerWarn}>
          <Text style={styles.bannerWarnText}>You’re offline. Showing the latest loaded data. Pull to refresh when you reconnect.</Text>
        </View>
      ) : null}
      {error ? (
        <View style={styles.bannerError}>
          <Text style={styles.bannerErrorText}>{error}</Text>
        </View>
      ) : null}

      <View style={styles.statusRow}>
        <Text style={styles.statusText}>
          Live updates: {realtimeStatus === "connected" ? "connected" : realtimeStatus === "connecting" ? "connecting…" : realtimeStatus === "offline" ? "reconnecting…" : realtimeStatus}
        </Text>
        <TouchableOpacity onPress={() => void load(true)} accessibilityLabel="Refresh split payments">
          <Text style={styles.refreshLink}>Refresh</Text>
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator color={COLORS.primary} />
          <Text style={styles.muted}>Loading split payments…</Text>
        </View>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={COLORS.primary} />}
        >
          {isEmpty ? (
            <View style={styles.empty}>
              <Ionicons name="receipt-outline" size={40} color="#999" />
              <Text style={styles.emptyTitle}>No split payments yet</Text>
              <Text style={styles.emptyBody}>Create a split to share an expense and track contributions.</Text>
              <TouchableOpacity style={styles.primaryBtn} onPress={() => router.push("/splits/create")}>
                <Text style={styles.primaryBtnText}>Create a split</Text>
              </TouchableOpacity>
            </View>
          ) : (
            <>
              <View style={styles.actions}>
                <TouchableOpacity style={styles.primaryBtnSmall} onPress={() => router.push("/splits/create")}>
                  <Text style={styles.primaryBtnText}>New split</Text>
                </TouchableOpacity>
                <TouchableOpacity style={styles.secondaryBtnSmall} onPress={() => router.push("/splits/onboarding")}>
                  <Text style={styles.secondaryBtnText}>How it works</Text>
                </TouchableOpacity>
              </View>

              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.actions}>
                {[null, ...SPLIT_CATEGORIES].map((option) => (
                  <TouchableOpacity
                    key={option ?? "All"}
                    style={[category === option ? styles.primaryBtnSmall : styles.secondaryBtnSmall, styles.filterChip]}
                    onPress={() => setCategory(option)}
                    accessibilityState={{ selected: category === option }}
                  >
                    <Text style={category === option ? styles.primaryBtnText : styles.secondaryBtnText}>
                      {option ?? "All"}
                    </Text>
                  </TouchableOpacity>
                ))}
              </ScrollView>

              {sections.map((section) => (
                <Section key={section.title} title={section.title} items={filterByCategory(section.items, category)} onPress={openSplit} />
              ))}
              {category && sections.every((s) => filterByCategory(s.items, category).length === 0) ? (
                <Text style={styles.updatedText}>No splits in {category}.</Text>
              ) : null}

              {lastUpdated ? (
                <Text style={styles.updatedText}>Last updated {lastUpdated.toLocaleTimeString()}</Text>
              ) : null}
            </>
          )}

          {error && !isEmpty ? (
            <TouchableOpacity style={styles.retryBtn} onPress={() => void load()}>
              <Text style={styles.retryText}>Try again</Text>
            </TouchableOpacity>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 12 },
  heading: { fontSize: 18, fontWeight: "700", color: COLORS.primary },
  content: { padding: 20, paddingBottom: 40 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", gap: 10, padding: 24 },
  muted: { color: "#666" },
  bannerWarn: { backgroundColor: "#FFF8E1", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F2E7B3" },
  bannerWarnText: { color: "#7A5B00", fontSize: 12, lineHeight: 18 },
  bannerError: { backgroundColor: "#FDECEA", paddingHorizontal: 16, paddingVertical: 10 },
  bannerErrorText: { color: "#B42318", fontSize: 12 },
  statusRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", paddingHorizontal: 20, paddingVertical: 8 },
  statusText: { fontSize: 12, color: "#666" },
  refreshLink: { fontSize: 13, color: COLORS.primary, fontWeight: "600" },
  section: { marginBottom: 20 },
  sectionTitle: { fontSize: 14, fontWeight: "700", color: COLORS.primary, marginBottom: 10 },
  card: { borderWidth: 1, borderColor: "#ECEFF2", borderRadius: 12, padding: 14, marginBottom: 10, backgroundColor: "#FAFBFC" },
  cardRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 },
  cardTitle: { fontSize: 15, fontWeight: "600", color: COLORS.darkGray, flex: 1 },
  cardAmount: { marginTop: 8, fontSize: 16, fontWeight: "700", color: COLORS.primary },
  cardMeta: { marginTop: 4, fontSize: 12, color: "#666" },
  badge: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, overflow: "hidden", fontSize: 11, fontWeight: "700", textTransform: "capitalize" },
  badgeActive: { backgroundColor: "#E8F1FB", color: COLORS.primary },
  badgeDone: { backgroundColor: "#E8F7EE", color: "#1E7A45" },
  badgeMuted: { backgroundColor: "#F0F1F3", color: "#666" },
  empty: { alignItems: "center", paddingVertical: 40, gap: 10 },
  emptyTitle: { fontSize: 18, fontWeight: "700", color: COLORS.primary },
  emptyBody: { fontSize: 14, color: "#666", textAlign: "center", lineHeight: 20, marginBottom: 8 },
  actions: { flexDirection: "row", gap: 10, marginBottom: 18 },
  primaryBtn: { backgroundColor: COLORS.primary, paddingHorizontal: 20, paddingVertical: 14, borderRadius: 12, marginTop: 8 },
  primaryBtnSmall: { flex: 1, backgroundColor: COLORS.primary, paddingVertical: 12, borderRadius: 10, alignItems: "center" },
  primaryBtnText: { color: COLORS.white, fontWeight: "700" },
  secondaryBtnSmall: { flex: 1, borderWidth: 1, borderColor: COLORS.primary, paddingVertical: 12, borderRadius: 10, alignItems: "center" },
  secondaryBtnText: { color: COLORS.primary, fontWeight: "700" },
  retryBtn: { marginTop: 8, alignSelf: "center", paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: COLORS.primary },
  filterChip: { flex: 0, paddingHorizontal: 14 },
  retryText: { color: COLORS.primary, fontWeight: "600" },
  updatedText: { marginTop: 8, textAlign: "center", fontSize: 12, color: "#888" },
});
