/**
 * Split Payments Dashboard  (#1279)
 *
 * Displays active, created, received, completed and pending splits.
 * Each card shows title, total bill, creator, participant count,
 * amount paid and remaining balance.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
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
import {
  fetchSplitDashboard,
  type SplitPayment,
} from "../../src/services/splitService";

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmt(amount: number, asset: string) {
  return `${amount.toLocaleString()} ${asset}`;
}

// ── Split card ────────────────────────────────────────────────────────────────

function SplitCard({
  split,
  onPress,
}: {
  split: SplitPayment;
  onPress: () => void;
}) {
  const isComplete = split.status === "completed";
  return (
    <TouchableOpacity style={styles.card} onPress={onPress} activeOpacity={0.8}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {split.title}
        </Text>
        <View
          style={[
            styles.badge,
            { backgroundColor: isComplete ? "#E0F5E9" : "#FFF3E0" },
          ]}
        >
          <Text
            style={[
              styles.badgeText,
              { color: isComplete ? "#2E7D32" : "#E65100" },
            ]}
          >
            {split.status}
          </Text>
        </View>
      </View>

      <Text style={styles.cardSub}>by {split.creator_username}</Text>

      <View style={styles.cardRow}>
        <View style={styles.cardStat}>
          <Text style={styles.statLabel}>Total bill</Text>
          <Text style={styles.statValue}>
            {fmt(split.total_amount, split.asset)}
          </Text>
        </View>
        <View style={styles.cardStat}>
          <Text style={styles.statLabel}>Participants</Text>
          <Text style={styles.statValue}>{split.participants.length}</Text>
        </View>
      </View>

      <View style={styles.cardRow}>
        <View style={styles.cardStat}>
          <Text style={styles.statLabel}>Paid</Text>
          <Text style={[styles.statValue, { color: "#2E7D32" }]}>
            {fmt(split.amount_paid, split.asset)}
          </Text>
        </View>
        <View style={styles.cardStat}>
          <Text style={styles.statLabel}>Remaining</Text>
          <Text style={[styles.statValue, { color: "#C62828" }]}>
            {fmt(split.remaining_balance, split.asset)}
          </Text>
        </View>
      </View>
    </TouchableOpacity>
  );
}

// ── Section ───────────────────────────────────────────────────────────────────

function Section({
  title,
  items,
  onPress,
}: {
  title: string;
  items: SplitPayment[];
  onPress: (id: string) => void;
}) {
  if (items.length === 0) return null;
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {items.map((s) => (
        <SplitCard key={s.id} split={s} onPress={() => onPress(s.id)} />
      ))}
    </View>
  );
}

// ── Screen ────────────────────────────────────────────────────────────────────

type DashboardData = Awaited<ReturnType<typeof fetchSplitDashboard>>;

export default function SplitsDashboard() {
  const router = useRouter();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    setError("");
    try {
      const result = await fetchSplitDashboard();
      setData(result);
    } catch {
      setError("Could not load split payments. Pull down to retry.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const goToDetail = (id: string) => router.push(`/splits/${id}`);

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </SafeAreaView>
    );
  }

  const hasAnything =
    data &&
    (data.active.length > 0 ||
      data.created_by_me.length > 0 ||
      data.received.length > 0 ||
      data.completed.length > 0 ||
      data.pending_contributions.length > 0);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.heading}>Split Payments</Text>
        <TouchableOpacity
          style={styles.createBtn}
          onPress={() => router.push("/splits/create")}
        >
          <Ionicons name="add" size={22} color={COLORS.white} />
        </TouchableOpacity>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        refreshControl={
          <RefreshControl
            refreshing={refreshing}
            onRefresh={() => load(true)}
            tintColor={COLORS.primary}
          />
        }
      >
        {error ? (
          <View style={styles.center}>
            <Ionicons name="cloud-offline-outline" size={48} color="#999" />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : !hasAnything ? (
          <View style={styles.center}>
            <Ionicons name="receipt-outline" size={56} color="#ccc" />
            <Text style={styles.emptyText}>No split payments yet.</Text>
            <TouchableOpacity
              onPress={() => router.push("/splits/create")}
              style={styles.emptyBtn}
            >
              <Text style={styles.emptyBtnText}>Create your first split</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <>
            <Section
              title="Active"
              items={data!.active}
              onPress={goToDetail}
            />
            <Section
              title="Pending your contribution"
              items={data!.pending_contributions}
              onPress={goToDetail}
            />
            <Section
              title="Created by me"
              items={data!.created_by_me}
              onPress={goToDetail}
            />
            <Section
              title="Received"
              items={data!.received}
              onPress={goToDetail}
            />
            <Section
              title="Completed"
              items={data!.completed}
              onPress={goToDetail}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9F9F9" },
  center: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
  },
  scroll: { padding: 16, paddingBottom: 40 },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
  },
  heading: {
    fontSize: 20,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  createBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 20,
    padding: 6,
  },
  section: { marginBottom: 24 },
  sectionTitle: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: "#555",
    marginBottom: 8,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 12,
    padding: 16,
    marginBottom: 10,
    shadowColor: "#000",
    shadowOffset: { width: 0, height: 1 },
    shadowOpacity: 0.06,
    shadowRadius: 4,
    elevation: 2,
  },
  cardHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 4,
  },
  cardTitle: {
    flex: 1,
    fontSize: 16,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
    marginRight: 8,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: 10,
  },
  badgeText: { fontSize: 11, fontFamily: "Outfit_500Medium" },
  cardSub: {
    fontSize: 12,
    color: "#888",
    fontFamily: "Outfit_400Regular",
    marginBottom: 10,
  },
  cardRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 6,
  },
  cardStat: { flex: 1 },
  statLabel: {
    fontSize: 11,
    color: "#aaa",
    fontFamily: "Outfit_400Regular",
  },
  statValue: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
    marginTop: 2,
  },
  errorText: {
    marginTop: 12,
    fontSize: 14,
    color: "#888",
    textAlign: "center",
    fontFamily: "Outfit_400Regular",
  },
  emptyText: {
    marginTop: 12,
    fontSize: 15,
    color: "#aaa",
    fontFamily: "Outfit_400Regular",
  },
  emptyBtn: {
    marginTop: 16,
    backgroundColor: COLORS.primary,
    paddingHorizontal: 24,
    paddingVertical: 10,
    borderRadius: 24,
  },
  emptyBtnText: {
    color: COLORS.white,
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
});
