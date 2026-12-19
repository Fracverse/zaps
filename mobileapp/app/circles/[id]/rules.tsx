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
import { COLORS } from "../../../src/constants/colors";
import { fetchCircleRules } from "../../../src/services/circleService";
import type { CircleContributionRules } from "../../../src/types/circle";

export default function CircleRulesScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const [rules, setRules] = useState<CircleContributionRules | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadRules = useCallback(async () => {
    if (!circleId) {
      setError("Circle identifier is missing.");
      setLoading(false);
      return;
    }
    setLoading(true);
    setError("");
    try {
      const data = await fetchCircleRules(circleId);
      setRules(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load circle rules."
      );
    } finally {
      setLoading(false);
    }
  }, [circleId]);

  useEffect(() => {
    void loadRules();
  }, [loadRules]);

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
        <Text style={styles.headerTitle}>Contribution Rules</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Refresh rules"
          onPress={() => void loadRules()}
          style={styles.backButton}
        >
          <Ionicons name="refresh" size={20} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : error || !rules ? (
        <View style={styles.center} accessibilityRole="alert">
          <Text style={styles.errorText}>{error || "Rules unavailable."}</Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Active Contribution Rules</Text>
            <RuleRow
              label="Minimum contribution"
              value={
                rules.min_contribution
                  ? `${rules.min_contribution} ${rules.currency}`
                  : "None"
              }
            />
            <RuleRow
              label="Maximum contribution"
              value={
                rules.max_contribution
                  ? `${rules.max_contribution} ${rules.currency}`
                  : "None"
              }
            />
            <RuleRow
              label="Fixed contribution"
              value={
                rules.fixed_contribution
                  ? `${rules.fixed_contribution} ${rules.currency}`
                  : "Flexible"
              }
            />
            <RuleRow label="Frequency" value={rules.frequency} />
            <RuleRow label="Deadline" value={rules.deadline ?? "No deadline"} />
            <RuleRow label="Late policy" value={rules.late_policy} />
            <RuleRow
              label="Withdrawal permissions"
              value={rules.withdrawal_permissions}
            />
            <RuleRow label="Last updated" value={rules.updated_at} />
          </View>

          {rules.restricted_actions.length > 0 ? (
            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Restricted Actions</Text>
              {rules.restricted_actions.map((action) => (
                <View key={action} style={styles.restrictedRow}>
                  <Ionicons name="lock-closed" size={16} color="#B42318" />
                  <Text style={styles.restrictedText}>{action}</Text>
                </View>
              ))}
            </View>
          ) : null}

          {!rules.can_edit ? (
            <View style={styles.notice}>
              <Text style={styles.noticeText}>
                These rules are read-only for members. Only circle
                administrators can update contribution settings.
              </Text>
            </View>
          ) : null}
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function RuleRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.ruleRow}>
      <Text style={styles.ruleLabel}>{label}</Text>
      <Text style={styles.ruleValue}>{value}</Text>
    </View>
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
  headerTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  errorText: { color: "#B42318", fontSize: 15, textAlign: "center" },
  content: { padding: 16, gap: 16 },
  card: {
    backgroundColor: "#FFFFFF",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  sectionTitle: {
    fontSize: 16,
    fontWeight: "700",
    color: "#111827",
    marginBottom: 12,
  },
  ruleRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
    gap: 12,
  },
  ruleLabel: { fontSize: 14, color: "#6B7280", flex: 1 },
  ruleValue: {
    fontSize: 14,
    fontWeight: "600",
    color: "#111827",
    flex: 1,
    textAlign: "right",
  },
  restrictedRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingVertical: 6,
  },
  restrictedText: { fontSize: 14, color: "#B42318", fontWeight: "500" },
  notice: {
    backgroundColor: "#EFF6FF",
    borderRadius: 12,
    padding: 12,
  },
  noticeText: { fontSize: 13, color: "#1E40AF" },
});
