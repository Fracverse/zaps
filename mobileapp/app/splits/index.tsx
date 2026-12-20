/**
 * Split Payments Dashboard  (#1279, #1304)
 *
 * Displays active, created, received, completed and pending splits.
 * Supports backend-backed search, multi-filtering, pagination and clear.
 */

import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import {
  fetchSplitDashboard,
  searchSplits,
  type SplitPayment,
  type SplitStatus,
} from "../../src/services/splitService";

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmt(amount: number, asset: string) {
  return `${amount.toLocaleString()} ${asset}`;
}

const FILTERS: Array<{ label: string; value: SplitStatus | "overdue" }> = [
  { label: "Active", value: "active" },
  { label: "Completed", value: "completed" },
  { label: "Pending", value: "pending" },
  { label: "Cancelled", value: "cancelled" },
  { label: "Overdue", value: "overdue" },
];

const PAGE_LIMIT = 10;

// ── Split card ────────────────────────────────────────────────────────────────

function SplitCard({
  split,
  onPress,
}: {
  split: SplitPayment;
  onPress: () => void;
}) {
  const isComplete = split.status === "completed";
  const isCancelled = split.status === "cancelled";
  return (
    <TouchableOpacity style={styles.card} onPress={onPress} activeOpacity={0.8}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle} numberOfLines={1}>
          {split.title}
        </Text>
        <View
          style={[
            styles.badge,
            {
              backgroundColor: isComplete
                ? "#E0F5E9"
                : isCancelled
                  ? "#FDECEA"
                  : "#FFF3E0",
            },
          ]}
        >
          <Text
            style={[
              styles.badgeText,
              {
                color: isComplete
                  ? "#2E7D32"
                  : isCancelled
                    ? "#C62828"
                    : "#E65100",
              },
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

  // Search/filter state
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Array<SplitStatus | "overdue">>([]);
  const [page, setPage] = useState(1);
  const [results, setResults] = useState<SplitPayment[]>([]);
  const [total, setTotal] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");

  const isFiltering = query.trim().length > 0 || selected.length > 0;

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

  const runSearch = useCallback(
    async (q: string, statuses: Array<SplitStatus | "overdue">, p: number) => {
      setSearchLoading(true);
      setSearchError("");
      try {
        const res = await searchSplits({
          search: q,
          statuses,
          page: p,
          limit: PAGE_LIMIT,
        });
        setResults(res.items ?? []);
        setTotal(res.total ?? 0);
        setHasMore(Boolean(res.has_more));
      } catch {
        setSearchError("Could not load search results. Try again.");
        setResults([]);
        setTotal(0);
        setHasMore(false);
      } finally {
        setSearchLoading(false);
      }
    },
    []
  );

  // Trigger backend search when query/filters/page change.
  useEffect(() => {
    if (!isFiltering) return;
    runSearch(query, selected, page);
  }, [query, selected, page, isFiltering, runSearch]);

  const goToDetail = (id: string) => router.push(`/splits/${id}`);

  function toggleFilter(value: SplitStatus | "overdue") {
    setPage(1);
    setSelected((prev) =>
      prev.includes(value) ? prev.filter((v) => v !== value) : [...prev, value]
    );
  }

  function submitSearch() {
    setPage(1);
    setQuery(searchInput.trim());
  }

  function clearFilters() {
    setSearchInput("");
    setQuery("");
    setSelected([]);
    setPage(1);
    setResults([]);
    setTotal(0);
    setHasMore(false);
    setSearchError("");
  }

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

  const totalPages = Math.max(1, Math.ceil(total / PAGE_LIMIT));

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
            onRefresh={() => (isFiltering ? runSearch(query, selected, page) : load(true))}
            tintColor={COLORS.primary}
          />
        }
        keyboardShouldPersistTaps="handled"
      >
        <View style={styles.searchRow}>
          <Ionicons name="search" size={18} color="#888" style={styles.searchIcon} />
          <TextInput
            style={styles.searchInput}
            placeholder="Search title, creator, participant, reference"
            placeholderTextColor="#999"
            value={searchInput}
            onChangeText={setSearchInput}
            onSubmitEditing={submitSearch}
            returnKeyType="search"
            autoCapitalize="none"
          />
          {searchInput.length > 0 ? (
            <TouchableOpacity onPress={() => { setSearchInput(""); if (query) { setQuery(""); setPage(1); } }}>
              <Ionicons name="close-circle" size={18} color="#999" />
            </TouchableOpacity>
          ) : null}
        </View>

        <View style={styles.filterRow}>
          {FILTERS.map((f) => {
            const active = selected.includes(f.value);
            return (
              <TouchableOpacity
                key={f.value}
                style={[styles.filterChip, active && styles.filterChipActive]}
                onPress={() => toggleFilter(f.value)}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>
                  {f.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {isFiltering && (
          <View style={styles.filterMeta}>
            <Text style={styles.filterMetaText}>
              {total} result{total === 1 ? "" : "s"}
            </Text>
            <TouchableOpacity onPress={clearFilters}>
              <Text style={styles.clearText}>Clear filters</Text>
            </TouchableOpacity>
          </View>
        )}

        {error && !isFiltering ? (
          <View style={styles.center}>
            <Ionicons name="cloud-offline-outline" size={48} color="#999" />
            <Text style={styles.errorText}>{error}</Text>
          </View>
        ) : isFiltering ? (
          <>
            {searchLoading ? (
              <View style={styles.center}>
                <ActivityIndicator size="small" color={COLORS.primary} />
                <Text style={styles.emptyText}>Searching...</Text>
              </View>
            ) : searchError ? (
              <View style={styles.center}>
                <Ionicons name="cloud-offline-outline" size={48} color="#999" />
                <Text style={styles.errorText}>{searchError}</Text>
              </View>
            ) : results.length === 0 ? (
              <View style={styles.center}>
                <Ionicons name="search-outline" size={56} color="#ccc" />
                <Text style={styles.emptyText}>No split payments found.</Text>
                <Text style={styles.noResultSub}>
                  Try a different search or clear your filters.
                </Text>
                <TouchableOpacity onPress={clearFilters} style={styles.emptyBtn}>
                  <Text style={styles.emptyBtnText}>Clear filters</Text>
                </TouchableOpacity>
              </View>
            ) : (
              <>
                {results.map((s) => (
                  <SplitCard key={s.id} split={s} onPress={() => goToDetail(s.id)} />
                ))}
                <View style={styles.pagination}>
                  <TouchableOpacity
                    style={[styles.pageBtn, page <= 1 && styles.pageBtnDisabled]}
                    onPress={() => setPage((p) => Math.max(1, p - 1))}
                    disabled={page <= 1}
                  >
                    <Text style={styles.pageBtnText}>Previous</Text>
                  </TouchableOpacity>
                  <Text style={styles.pageInfo}>
                    Page {page} of {totalPages}
                  </Text>
                  <TouchableOpacity
                    style={[styles.pageBtn, !hasMore && styles.pageBtnDisabled]}
                    onPress={() => setPage((p) => p + 1)}
                    disabled={!hasMore}
                  >
                    <Text style={styles.pageBtnText}>Next</Text>
                  </TouchableOpacity>
                </View>
              </>
            )}
          </>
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
            <Section title="Active" items={data!.active} onPress={goToDetail} />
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
            <Section title="Received" items={data!.received} onPress={goToDetail} />
            <Section title="Completed" items={data!.completed} onPress={goToDetail} />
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
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: COLORS.white,
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    borderWidth: 1,
    borderColor: "#E6E6E6",
    marginBottom: 10,
  },
  searchIcon: { marginRight: 8 },
  searchInput: {
    flex: 1,
    fontSize: 14,
    color: COLORS.primary,
    fontFamily: "Outfit_400Regular",
    padding: 0,
  },
  filterRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginBottom: 10,
  },
  filterChip: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: "#DDD",
    backgroundColor: COLORS.white,
  },
  filterChipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  filterText: {
    fontSize: 12,
    color: "#555",
    fontFamily: "Outfit_500Medium",
  },
  filterTextActive: { color: COLORS.white },
  filterMeta: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 12,
  },
  filterMetaText: {
    fontSize: 12,
    color: "#777",
    fontFamily: "Outfit_400Regular",
  },
  clearText: {
    fontSize: 12,
    color: COLORS.primary,
    fontFamily: "Outfit_600SemiBold",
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
  noResultSub: {
    marginTop: 6,
    fontSize: 13,
    color: "#999",
    textAlign: "center",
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
  pagination: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    marginTop: 8,
    paddingVertical: 8,
  },
  pageBtn: {
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderRadius: 8,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "#DDD",
  },
  pageBtnDisabled: { opacity: 0.45 },
  pageBtnText: {
    fontSize: 13,
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
  },
  pageInfo: {
    fontSize: 12,
    color: "#666",
    fontFamily: "Outfit_400Regular",
  },
});
