/**
 * CircleStateViews.tsx
 *
 * Shared loading, empty and error views for every circle screen, so all
 * circle states look and behave the same. Screens pass copy and callbacks;
 * they never build their own copies of these states.
 *
 * Error copy must come from `toCircleErrorInfo` (src/utils/circleErrors.ts).
 */

import React from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import type { CircleErrorInfo } from "../utils/circleErrors";

type IconName = keyof typeof Ionicons.glyphMap;

export function CircleLoadingState({
  label = "Loading...",
}: {
  label?: string;
}) {
  return (
    <View
      style={styles.centered}
      accessibilityRole="progressbar"
      accessibilityLabel={label}
    >
      <ActivityIndicator size="large" color={COLORS.primary} />
      <Text style={styles.bodyText}>{label}</Text>
    </View>
  );
}

export function CircleEmptyState({
  icon = "file-tray-outline",
  title,
  message,
  actionLabel,
  onAction,
}: {
  icon?: IconName;
  title: string;
  message: string;
  /** Optional next step, e.g. "Invite members". Omit when there is no useful action. */
  actionLabel?: string;
  onAction?: () => void;
}) {
  return (
    <View
      style={styles.centered}
      accessibilityRole="text"
      accessibilityLabel={`${title}. ${message}`}
    >
      <Ionicons
        name={icon}
        size={44}
        color="#B8C4C4"
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={styles.titleText}>{title}</Text>
      <Text style={styles.bodyText}>{message}</Text>
      {actionLabel && onAction ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={actionLabel}
          onPress={onAction}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>{actionLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

export function CircleErrorState({
  error,
  onRetry,
  retryLabel = "Try again",
}: {
  error: CircleErrorInfo;
  onRetry?: () => void;
  retryLabel?: string;
}) {
  const showRetry = Boolean(onRetry) && error.retryable;
  return (
    <View
      style={styles.centered}
      accessibilityRole="alert"
      accessibilityLabel={`${error.title}. ${error.message}`}
    >
      <Ionicons
        name={
          error.kind === "network"
            ? "cloud-offline-outline"
            : "alert-circle-outline"
        }
        size={44}
        color={COLORS.primary}
        accessibilityElementsHidden
        importantForAccessibility="no"
      />
      <Text style={styles.titleText}>{error.title}</Text>
      <Text style={styles.bodyText}>{error.message}</Text>
      {showRetry ? (
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={retryLabel}
          onPress={onRetry}
          style={styles.primaryButton}
        >
          <Text style={styles.primaryButtonText}>{retryLabel}</Text>
        </TouchableOpacity>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  titleText: {
    fontSize: 16,
    fontWeight: "600",
    color: COLORS.primary,
    textAlign: "center",
  },
  bodyText: {
    fontSize: 14,
    color: "#666",
    textAlign: "center",
  },
  primaryButton: {
    marginTop: 8,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  primaryButtonText: {
    color: COLORS.white,
    fontWeight: "600",
  },
});
