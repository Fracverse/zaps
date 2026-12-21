/**
 * CustomSplitAllocator  (#1282)
 *
 * Renders a per-participant amount editor for custom split payments.
 * Shows a live allocated total, highlights under- and over-allocation,
 * and exposes a reset action to clear all amounts.
 */

import React, { useCallback, useMemo } from "react";
import {
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { COLORS } from "../constants/colors";

// ── Types ─────────────────────────────────────────────────────────────────────

interface Props {
  /** Ordered list of participant addresses (or display labels). */
  participants: string[];
  /** Total bill amount the allocations must sum to. */
  totalAmount: number;
  /** Current allocation map: address -> amount.  Controlled by the parent. */
  allocations: Record<string, number>;
  /** Called whenever any allocation changes. */
  onChange: (updated: Record<string, number>) => void;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function round2(n: number) {
  return Math.round(n * 100) / 100;
}

// ── Component ─────────────────────────────────────────────────────────────────

export default function CustomSplitAllocator({
  participants,
  totalAmount,
  allocations,
  onChange,
}: Props) {
  const allocated = useMemo(
    () => round2(participants.reduce((sum, p) => sum + (allocations[p] ?? 0), 0)),
    [participants, allocations]
  );

  const diff = round2(totalAmount - allocated);
  const isBalanced = diff === 0;
  const isOver = diff < 0;

  const handleChange = useCallback(
    (address: string, raw: string) => {
      const val = parseFloat(raw);
      onChange({
        ...allocations,
        [address]: isNaN(val) ? 0 : val,
      });
    },
    [allocations, onChange]
  );

  const handleReset = useCallback(() => {
    const cleared: Record<string, number> = {};
    participants.forEach((p) => (cleared[p] = 0));
    onChange(cleared);
  }, [participants, onChange]);

  return (
    <View style={styles.container}>
      {/* Summary bar */}
      <View
        style={[
          styles.summaryBar,
          isBalanced
            ? styles.summaryOk
            : isOver
            ? styles.summaryOver
            : styles.summaryUnder,
        ]}
      >
        <Text style={styles.summaryText}>
          Allocated:{" "}
          <Text style={styles.summaryBold}>
            {allocated.toLocaleString()}
          </Text>{" "}
          / {totalAmount.toLocaleString()}
        </Text>
        {!isBalanced && (
          <Text style={styles.summaryHint}>
            {isOver
              ? `Over by ${Math.abs(diff).toLocaleString()}`
              : `Under by ${diff.toLocaleString()}`}
          </Text>
        )}
      </View>

      {/* Per-participant rows */}
      {participants.map((addr) => (
        <View key={addr} style={styles.row}>
          <Text style={styles.addrLabel} numberOfLines={1}>
            {addr}
          </Text>
          <TextInput
            style={styles.amountInput}
            value={
              allocations[addr] !== undefined && allocations[addr] !== 0
                ? String(allocations[addr])
                : ""
            }
            onChangeText={(v) => handleChange(addr, v)}
            placeholder="0.00"
            placeholderTextColor="#bbb"
            keyboardType="decimal-pad"
            returnKeyType="done"
          />
        </View>
      ))}

      {/* Reset */}
      <TouchableOpacity style={styles.resetBtn} onPress={handleReset}>
        <Text style={styles.resetText}>Reset allocations</Text>
      </TouchableOpacity>
    </View>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { marginTop: 8 },
  summaryBar: {
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    marginBottom: 10,
  },
  summaryOk: { backgroundColor: "#E8F5E9" },
  summaryOver: { backgroundColor: "#FFEBEE" },
  summaryUnder: { backgroundColor: "#FFF8E1" },
  summaryText: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#333",
  },
  summaryBold: { fontFamily: "Outfit_600SemiBold" },
  summaryHint: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#C62828",
    marginTop: 2,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: "#fff",
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E5E5E5",
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginBottom: 8,
  },
  addrLabel: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: COLORS.primary,
    marginRight: 10,
  },
  amountInput: {
    width: 100,
    textAlign: "right",
    fontSize: 14,
    fontFamily: "Outfit_500Medium",
    color: COLORS.primary,
    borderBottomWidth: 1,
    borderBottomColor: "#ddd",
    paddingVertical: 2,
  },
  resetBtn: {
    alignSelf: "flex-start",
    marginTop: 4,
    paddingVertical: 6,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#ddd",
  },
  resetText: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#888",
  },
});
