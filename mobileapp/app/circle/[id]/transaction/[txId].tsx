import React, { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  Linking,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { COLORS } from "../../../../src/constants/colors";
import { CircleTransactionDetailsView } from "../../../../src/components/CircleTransactionDetailsView";
import {
  fetchCircleTransaction,
  retryCircleTransaction,
} from "../../../../src/services/circleService";
import { CircleTransaction } from "../../../../src/types/circle";

export default function CircleTransactionDetailScreen() {
  const { id: circleId, txId } = useLocalSearchParams<{
    id: string;
    txId: string;
  }>();
  const router = useRouter();

  const [transaction, setTransaction] = useState<CircleTransaction | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [retryError, setRetryError] = useState<string | null>(null);

  const loadTransaction = useCallback(async () => {
    if (!circleId || !txId) {
      setError("Missing circle or transaction reference.");
      setLoading(false);
      return;
    }

    setLoading(true);
    setError(null);
    try {
      const data = await fetchCircleTransaction(circleId, txId);
      setTransaction(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load transaction."
      );
    } finally {
      setLoading(false);
    }
  }, [circleId, txId]);

  useEffect(() => {
    void loadTransaction();
  }, [loadTransaction]);

  const handleCopyHash = useCallback(async (hash: string) => {
    await Clipboard.setStringAsync(hash);
    if (global.toast) {
      global.toast.success("Transaction hash copied");
    }
  }, []);

  const handleOpenExplorer = useCallback((url: string) => {
    Linking.openURL(url).catch(() => {
      if (global.toast) {
        global.toast.error("Unable to open Stellar explorer");
      }
    });
  }, []);

  const handleRetry = useCallback(async () => {
    if (!circleId || !txId) return;
    setRetrying(true);
    setRetryError(null);
    try {
      const updated = await retryCircleTransaction(circleId, txId);
      setTransaction(updated);
      if (global.toast) {
        global.toast.success("Transaction retry initiated");
      }
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Could not retry transaction.";
      setRetryError(message);
    } finally {
      setRetrying(false);
    }
  }, [circleId, txId]);

  const handlePressCircle = useCallback(
    (targetCircleId: string) => {
      router.push(`/circle/${targetCircleId}` as any);
    },
    [router]
  );

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />

      <View style={styles.header}>
        <TouchableOpacity
          onPress={() => router.back()}
          style={styles.backBtn}
          accessibilityRole="button"
          accessibilityLabel="Go back"
        >
          <Ionicons name="arrow-back" size={24} color={COLORS.black} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Transaction Details</Text>
        <View style={styles.headerSpacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.statusText}>Loading transaction…</Text>
        </View>
      ) : error || !transaction ? (
        <View style={styles.center}>
          <Ionicons name="alert-circle-outline" size={44} color="#9CA3AF" />
          <Text style={styles.errorTitle}>
            {error || "Transaction not found"}
          </Text>
          <TouchableOpacity
            style={styles.reloadBtn}
            onPress={() => void loadTransaction()}
            accessibilityRole="button"
          >
            <Text style={styles.reloadBtnText}>Try Again</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <CircleTransactionDetailsView
          transaction={transaction}
          retrying={retrying}
          retryError={retryError}
          onRetry={handleRetry}
          onCopyHash={handleCopyHash}
          onOpenExplorer={handleOpenExplorer}
          onPressCircle={handlePressCircle}
        />
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: COLORS.white,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 14,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: "Outfit_700Bold",
    color: COLORS.black,
  },
  headerSpacer: {
    width: 40,
  },
  center: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 32,
    gap: 12,
  },
  statusText: {
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  errorTitle: {
    fontSize: 16,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
    textAlign: "center",
  },
  reloadBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 100,
    paddingHorizontal: 22,
    paddingVertical: 12,
  },
  reloadBtnText: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
  },
});
