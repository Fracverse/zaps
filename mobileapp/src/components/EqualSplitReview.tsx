/**
 * EqualSplitReview
 *
 * Read-only breakdown of an equal split, shown before the split is created.
 * Shares are passed in by the parent so that what is reviewed is exactly what
 * gets submitted.
 */

import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { COLORS } from "../constants/colors";
import { formatCents } from "../utils/billSplit";

interface Props {
  participants: string[];
  /** Share per participant, in cents. */
  shares: Record<string, number>;
  totalCents: number;
  asset: string;
}

export default function EqualSplitReview({
  participants,
  shares,
  totalCents,
  asset,
}: Props) {
  const amounts = participants.map((p) => shares[p] ?? 0);
  const isUneven = new Set(amounts).size > 1;

  return (
    <View style={styles.card}>
      {participants.map((p, i) => (
        <View key={p} style={styles.row}>
          <Text style={styles.name} numberOfLines={1}>
            {p}
          </Text>
          <Text style={styles.amount}>
            {formatCents(amounts[i])} {asset}
          </Text>
        </View>
      ))}
      <View style={[styles.row, styles.totalRow]}>
        <Text style={[styles.name, styles.bold]}>
          Total ({participants.length})
        </Text>
        <Text style={[styles.amount, styles.bold]}>
          {formatCents(totalCents)} {asset}
        </Text>
      </View>
      {isUneven && (
        <Text style={styles.note}>
          This total doesn't divide evenly, so some people pay 0.01 more.
        </Text>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#E5E5E5",
    paddingHorizontal: 14,
    paddingVertical: 6,
  },
  row: {
    flexDirection: "row",
    justifyContent: "space-between",
    paddingVertical: 8,
  },
  totalRow: { borderTopWidth: 1, borderTopColor: "#E5E5E5" },
  name: {
    flex: 1,
    marginRight: 10,
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: COLORS.primary,
  },
  amount: {
    fontSize: 14,
    fontFamily: "Outfit_500Medium",
    color: COLORS.primary,
  },
  bold: { fontFamily: "Outfit_600SemiBold" },
  note: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#666",
    paddingBottom: 8,
  },
});
