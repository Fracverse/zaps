import React, { useState } from "react";
import {
  View,
  StyleSheet,
  SafeAreaView,
  TouchableOpacity,
  Modal,
  Text,
} from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../../../src/constants/colors";
import { CircleContributionForm } from "../../../src/components/CircleContributionForm";
import type { ContributionResponse } from "../../../src/types/circleActivity";

export default function CircleContributeScreen() {
  const router = useRouter();
  const { id, name, currency } = useLocalSearchParams<{
    id: string | string[];
    name: string | string[];
    currency: string | string[];
  }>();
  const circleId = Array.isArray(id) ? id[0] : id;
  const circleName = Array.isArray(name) ? name[0] : name || "Circle";
  const circleCurrency = Array.isArray(currency) ? currency[0] : currency || "NGN";
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [contributionResponse, setContributionResponse] =
    useState<ContributionResponse | null>(null);

  const handleContributionSuccess = (response: ContributionResponse) => {
    setContributionResponse(response);
    setShowSuccessModal(true);
    setTimeout(() => {
      setShowSuccessModal(false);
      router.back();
    }, 2000);
  };

  if (!circleId) {
    return (
      <SafeAreaView style={styles.container} edges={["top"]}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.errorContainer}>
          <Ionicons
            name="alert-circle-outline"
            size={44}
            color={COLORS.primary}
          />
          <Text style={styles.errorText}>Circle not found</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />

      <CircleContributionForm
        circleId={circleId}
        circleName={circleName}
        currency={circleCurrency}
        onContributionSuccess={handleContributionSuccess}
        onClose={() => router.back()}
      />

      {/* Success Modal */}
      <Modal
        visible={showSuccessModal}
        transparent
        animationType="fade"
      >
        <View style={styles.successOverlay}>
          <View style={styles.successContent}>
            <Ionicons
              name="checkmark-circle"
              size={56}
              color="#14804A"
              accessibilityHidden={true}
            />
            <Text style={styles.successTitle}>Success!</Text>
            <Text style={styles.successText}>
              Your contribution has been recorded
            </Text>
            {contributionResponse && (
              <Text style={styles.transactionHash}>
                {contributionResponse.transaction_hash}
              </Text>
            )}
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F7F9F8",
  },
  errorContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 12,
  },
  errorText: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
  },
  successOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.6)",
  },
  successContent: {
    alignItems: "center",
    gap: 12,
    padding: 24,
    borderRadius: 16,
    backgroundColor: COLORS.white,
  },
  successTitle: {
    color: "#14804A",
    fontFamily: "Outfit_700Bold",
    fontSize: 18,
  },
  successText: {
    color: "#555",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  transactionHash: {
    marginTop: 8,
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 10,
    textAlign: "center",
  },
});
