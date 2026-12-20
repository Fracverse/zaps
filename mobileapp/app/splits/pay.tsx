import React, { useCallback, useEffect, useRef, useState } from "react";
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
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import {
  fetchSplitById,
  submitSplitContribution,
  type SplitPayment,
} from "../../src/services/splitService";
import {
  outstandingContribution,
  validateContributionAmount,
} from "../../src/utils/splitContribution";

export default function SplitPaymentScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const router = useRouter();
  const [split, setSplit] = useState<SplitPayment | null>(null);
  const [loading, setLoading] = useState(true);
  const [amount, setAmount] = useState("");
  const [asset, setAsset] = useState("XLM");
  const [submitting, setSubmitting] = useState(false);
  const submittedRef = useRef(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    if (!id) return;
    try {
      const result = await fetchSplitById(id);
      setSplit(result);
      setAsset(result.asset || "XLM");
    } catch {
      setError("Could not load this split.");
    } finally {
      setLoading(false);
    }
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  if (loading) {
    return (
      <SafeAreaView style={styles.center}>
        <ActivityIndicator size="large" color={COLORS.primary} />
      </SafeAreaView>
    );
  }

  if (!split) {
    return (
      <SafeAreaView style={styles.center}>
        <Text style={styles.error}>{error || "Split not found."}</Text>
      </SafeAreaView>
    );
  }

  if (split.status === "cancelled" || split.status === "completed") {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}>
          <TouchableOpacity onPress={() => router.back()}>
            <Ionicons name="arrow-back" size={24} color={COLORS.primary} />
          </TouchableOpacity>
          <Text style={styles.title}>Pay your share</Text>
          <View style={{ width: 24 }} />
        </View>
        <View style={styles.center}>
          <Ionicons name="lock-closed-outline" size={40} color="#999" />
          <Text style={styles.error}>
            This split is {split.status} and cannot receive new contributions.
          </Text>
        </View>
      </SafeAreaView>
    );
  }

  const participant = split.participants.find(
    (item) =>
      item.is_current_user &&
      item.payment_status !== "paid"
  ) ?? split.participants.find(
    (item) => item.address && item.payment_status !== "paid"
  );
  const outstanding = participant
    ? outstandingContribution(participant)
    : split.remaining_balance;
  const assigned = participant?.amount ?? split.remaining_balance;
  const numericAmount = Number(amount);
  const fee = split.transaction_fee ?? 0;
  const total = Number.isFinite(numericAmount) ? numericAmount + fee : fee;

  async function confirmPayment() {
    if (submittedRef.current) return;
    const validationError = validateContributionAmount(
      numericAmount,
      outstanding,
      split?.allow_partial_payments ?? true
    );
    if (validationError) {
      Alert.alert("Invalid amount", validationError);
      return;
    }
    if (
      split?.wallet_balance !== undefined &&
      total > split.wallet_balance + 1e-8
    ) {
      Alert.alert(
        "Insufficient balance",
        `Your available ${asset} balance is ${split.wallet_balance}.`
      );
      return;
    }

    Alert.alert(
      "Confirm contribution",
      `Pay ${numericAmount} ${asset}${fee ? ` plus ${fee} ${asset} network fee` : ""}?\n\nExpense: ${split?.title ?? id}`,
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Confirm",
          style: "default",
          onPress: async () => {
            if (submittedRef.current) return;
            submittedRef.current = true;
            setSubmitting(true);
            try {
              await submitSplitContribution(split!.id, {
                amount: numericAmount,
                asset,
                idempotency_key: `split-${split!.id}-${asset}-${numericAmount}`,
                destination_address: split!.creator_address,
                network_fee: fee,
              });
              Alert.alert("Payment submitted", "Your contribution is being processed.", [
                {
                  text: "OK",
                  onPress: () => router.replace(`/splits/${split!.id}`),
                },
              ]);
            } catch {
              submittedRef.current = false;
              Alert.alert("Payment failed", "Could not submit your contribution.");
            } finally {
              setSubmitting(false);
            }
          },
        },
      ]
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.title}>Pay your share</Text>
        <View style={{ width: 24 }} />
      </View>
      <ScrollView contentContainerStyle={styles.scroll}>
        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.label}>Available wallet balance</Text>
            <Text style={styles.value}>
              {(split.wallet_balance ?? 0).toLocaleString()} {asset}
            </Text>
          </View>
          <Text style={styles.label}>Expense</Text>
          <Text style={styles.value}>{split.title}</Text>
          <Text style={styles.label}>Assigned share</Text>
          <Text style={styles.value}>{assigned} {asset}</Text>
          <Text style={styles.label}>Outstanding balance</Text>
          <Text style={styles.value}>{outstanding} {asset}</Text>
        </View>

        <Text style={styles.label}>Amount</Text>
        <TextInput
          style={styles.input}
          value={amount}
          onChangeText={setAmount}
          keyboardType="decimal-pad"
          placeholder="0.00"
        />

        <Text style={styles.label}>Asset</Text>
        <View style={styles.assets}>
          {(split.supported_assets ?? [asset]).map((item) => (
            <TouchableOpacity
              key={item}
              style={[styles.assetChip, asset === item && styles.assetSelected]}
              onPress={() => setAsset(item)}
            >
              <Text style={asset === item ? styles.assetTextSelected : styles.assetText}>
                {item}
              </Text>
            </TouchableOpacity>
          ))}
        </View>

        <View style={styles.card}>
          <View style={styles.row}>
            <Text style={styles.label}>Contribution</Text>
            <Text style={styles.value}>{Number.isFinite(numericAmount) ? numericAmount : 0} {asset}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Network fee</Text>
            <Text style={styles.value}>{fee} {asset}</Text>
          </View>
          <View style={styles.row}>
            <Text style={styles.label}>Total to authorize</Text>
            <Text style={styles.total}>{total} {asset}</Text>
          </View>
        </View>

        <TouchableOpacity
          style={[styles.confirmButton, submitting && styles.confirmDisabled]}
          onPress={confirmPayment}
          disabled={submitting}
        >
          {submitting ? (
            <ActivityIndicator color={COLORS.white} />
          ) : (
            <Text style={styles.confirmText}>Review and confirm</Text>
          )}
        </TouchableOpacity>
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  center: { flex: 1, alignItems: "center", justifyContent: "center" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 16,
  },
  title: { fontSize: 20, fontWeight: "700", color: COLORS.primary },
  scroll: { padding: 20, gap: 12 },
  card: { backgroundColor: COLORS.gray, borderRadius: 12, padding: 16, gap: 8 },
  row: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  label: { color: "#666", fontSize: 13 },
  value: { color: COLORS.darkGray, fontSize: 15, fontWeight: "600" },
  total: { color: COLORS.primary, fontSize: 16, fontWeight: "800" },
  input: {
    borderWidth: 1,
    borderColor: "#DDD",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 18,
  },
  assets: { flexDirection: "row", gap: 8 },
  assetChip: {
    borderWidth: 1,
    borderColor: "#DDD",
    borderRadius: 20,
    paddingHorizontal: 14,
    paddingVertical: 8,
  },
  assetSelected: { backgroundColor: COLORS.primary, borderColor: COLORS.primary },
  assetText: { color: COLORS.darkGray, fontWeight: "600" },
  assetTextSelected: { color: COLORS.white, fontWeight: "600" },
  confirmButton: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    alignItems: "center",
    paddingVertical: 16,
    marginTop: 12,
  },
  confirmDisabled: { opacity: 0.6 },
  confirmText: { color: COLORS.white, fontSize: 16, fontWeight: "700" },
  error: { color: "#C62828", textAlign: "center" },
});
