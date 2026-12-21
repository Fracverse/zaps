import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import * as Clipboard from "expo-clipboard";
import { COLORS } from "../constants/colors";
import type { SplitPaymentRecord } from "../services/splitService";
import { formatStroops, toStroops } from "../utils/splitSettlement";

export function Row({ label, value }: { label: string; value: string }) {
  return (
    <View style={recordStyles.row}>
      <Text style={recordStyles.sub}>{label}</Text>
      <Text style={recordStyles.value}>{value}</Text>
    </View>
  );
}

export function TransactionRecord({ record }: { record: SplitPaymentRecord }) {
  return (
    <TouchableOpacity
      onPress={() => void Clipboard.setStringAsync(record.tx_hash ?? "")}
      accessibilityLabel="Copy transaction hash"
    >
      <Text style={recordStyles.sub}>
        {formatStroops(toStroops(record.amount), record.asset)}
        {record.confirmed_at
          ? ` · ${new Date(record.confirmed_at).toLocaleString()}`
          : ""}
      </Text>
      <Text style={recordStyles.hash} selectable>
        {record.tx_hash} (tap to copy)
      </Text>
    </TouchableOpacity>
  );
}

export const recordStyles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  scroll: { padding: 20, gap: 10 },
  title: { fontSize: 22, fontWeight: "700", color: COLORS.primary },
  name: { fontSize: 15, fontWeight: "700", color: COLORS.primary },
  card: { backgroundColor: COLORS.gray, borderRadius: 12, padding: 14, gap: 6 },
  row: { flexDirection: "row", justifyContent: "space-between", gap: 12 },
  sub: { fontSize: 14, color: "#666" },
  value: {
    fontSize: 14,
    fontWeight: "600",
    color: COLORS.darkGray,
    flexShrink: 1,
    textAlign: "right",
  },
  hash: { fontSize: 12, color: COLORS.primary },
  success: { fontSize: 15, fontWeight: "700", color: "#2E7D32" },
  warn: { fontSize: 14, color: "#B26A00" },
  error: { fontSize: 14, color: "#C62828" },
  button: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    padding: 16,
    alignItems: "center",
  },
  buttonText: { color: COLORS.white, fontWeight: "700", fontSize: 16 },
});
