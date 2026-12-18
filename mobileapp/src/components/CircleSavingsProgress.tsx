import React from "react";
import { StyleSheet, Text, View } from "react-native";
import { COLORS } from "../constants/colors";

export interface SavingsProgressMetrics {
  raisedAmount: number;
  targetAmount: number;
  rawPercentage: number;
  barWidthPercentage: number;
  exceededTarget: boolean;
  surplusAmount: number;
}

export function calculateSavingsProgress(
  verifiedProgressAmount: string,
  goalAmount: string
): SavingsProgressMetrics {
  const raised = Math.max(0, Number(verifiedProgressAmount) || 0);
  const target = Math.max(0, Number(goalAmount) || 0);

  if (target === 0) {
    return {
      raisedAmount: raised,
      targetAmount: 0,
      rawPercentage: 0,
      barWidthPercentage: 0,
      exceededTarget: false,
      surplusAmount: 0,
    };
  }

  const rawPercentage = (raised / target) * 100;
  return {
    raisedAmount: raised,
    targetAmount: target,
    rawPercentage,
    barWidthPercentage: Math.min(100, Math.max(0, rawPercentage)),
    exceededTarget: raised > target,
    surplusAmount: Math.max(0, raised - target),
  };
}

function formatGrouped(amount: number, currency: string): string {
  const formatted = Math.round(amount)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  return `${formatted} ${currency}`;
}

export function CircleSavingsProgress({
  progressAmount,
  goalAmount,
  currency,
}: {
  progressAmount: string;
  goalAmount: string;
  currency: string;
}) {
  const metrics = calculateSavingsProgress(progressAmount, goalAmount);

  return (
    <View>
      <View style={styles.amountRow}>
        <Text style={styles.progressAmount}>
          {formatGrouped(metrics.raisedAmount, currency)}
        </Text>
        <Text style={styles.goalAmount}>
          of {formatGrouped(metrics.targetAmount, currency)}
        </Text>
      </View>

      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Circle savings progress"
        accessibilityValue={{
          min: 0,
          max: 100,
          now: Math.round(metrics.rawPercentage),
        }}
        style={styles.progressTrack}
      >
        <View
          style={[
            styles.progressFill,
            metrics.exceededTarget && styles.progressFillExceeded,
            { width: `${metrics.barWidthPercentage}%` },
          ]}
        />
      </View>

      <View style={styles.captionRow}>
        <Text style={styles.progressCaption}>
          {metrics.rawPercentage.toFixed(0)}% of goal
        </Text>
        {metrics.exceededTarget ? (
          <Text style={styles.surplusBadge}>
            Goal exceeded (+{formatGrouped(metrics.surplusAmount, currency)})
          </Text>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  amountRow: {
    flexDirection: "row",
    alignItems: "baseline",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 10,
  },
  progressAmount: {
    fontSize: 22,
    fontWeight: "700",
    color: COLORS.primary,
  },
  goalAmount: {
    fontSize: 14,
    color: "#6B7280",
  },
  progressTrack: {
    height: 10,
    borderRadius: 999,
    backgroundColor: "#E5E7EB",
    overflow: "hidden",
  },
  progressFill: {
    height: "100%",
    borderRadius: 999,
    backgroundColor: COLORS.primary,
  },
  progressFillExceeded: {
    backgroundColor: "#14804A",
  },
  captionRow: {
    marginTop: 8,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  progressCaption: {
    fontSize: 13,
    fontWeight: "600",
    color: "#374151",
  },
  surplusBadge: {
    fontSize: 12,
    fontWeight: "700",
    color: "#14804A",
  },
});
