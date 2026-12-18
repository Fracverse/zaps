import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  ScrollView,
  Modal,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import {
  CircleServiceError,
  getContributionRequirements,
  submitContribution,
} from "../services/circleService";
import type {
  ContributionData,
  ContributionResponse,
} from "../types/circleActivity";

interface CircleContributionFormProps {
  circleId: string;
  circleName: string;
  currency: string;
  onContributionSuccess?: (response: ContributionResponse) => void;
  onClose?: () => void;
}

type TransactionStatus = "PENDING" | "COMPLETED" | "FAILED";

export function CircleContributionForm({
  circleId,
  circleName,
  currency,
  onContributionSuccess,
  onClose,
}: CircleContributionFormProps) {
  const requestId = useRef(0);
  const [contributionData, setContributionData] = useState<ContributionData | null>(
    null
  );
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [amount, setAmount] = useState("");
  const [selectedAsset, setSelectedAsset] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [showAssetPicker, setShowAssetPicker] = useState(false);
  const [transactionStatus, setTransactionStatus] = useState<
    TransactionStatus | null
  >(null);
  const [transactionHash, setTransactionHash] = useState("");

  const loadContributionRequirements = useCallback(async () => {
    const currentRequestId = ++requestId.current;
    setLoading(true);
    setError("");

    try {
      const data = await getContributionRequirements(circleId);
      if (currentRequestId === requestId.current) {
        setContributionData(data);
        setSelectedAsset(data.asset);
      }
    } catch (loadError) {
      if (currentRequestId !== requestId.current) return;
      setError(
        loadError instanceof CircleServiceError
          ? loadError.message
          : loadError instanceof Error
            ? loadError.message
            : "Unable to load contribution requirements"
      );
    } finally {
      if (currentRequestId === requestId.current) {
        setLoading(false);
      }
    }
  }, [circleId]);

  useEffect(() => {
    void loadContributionRequirements();
    return () => {
      requestId.current += 1;
    };
  }, [loadContributionRequirements]);

  const handleAmountChange = (text: string) => {
    // Only allow numbers and decimals
    const sanitized = text.replace(/[^0-9.]/g, "");
    setAmount(sanitized);
    setSubmitError("");
  };

  const calculateSummary = () => {
    if (!contributionData || !amount) {
      return { subtotal: "0", fee: "0", total: "0", isValid: false };
    }

    const amountNum = parseFloat(amount) || 0;
    const minAmount = parseFloat(contributionData.circle_requirements.min_amount);
    const maxAmount = parseFloat(contributionData.circle_requirements.max_amount);
    const walletBalance = parseFloat(contributionData.wallet_balance);
    const feePercent = 0.01; // 1% transaction fee

    const isValid =
      amountNum > 0 &&
      amountNum >= minAmount &&
      amountNum <= maxAmount &&
      amountNum <= walletBalance;

    const fee = amountNum * feePercent;
    const total = amountNum + fee;

    return {
      subtotal: amountNum.toString(),
      fee: fee.toFixed(2),
      total: total.toFixed(2),
      isValid,
      validation: {
        isAboveMin: amountNum >= minAmount || amountNum === 0,
        isBelowMax: amountNum <= maxAmount,
        isBelowBalance: amountNum <= walletBalance,
      },
    };
  };

  const summary = calculateSummary();

  const handleSubmit = async () => {
    if (!summary.isValid || !contributionData) {
      setSubmitError("Please enter a valid contribution amount");
      return;
    }

    setSubmitting(true);
    setSubmitError("");
    setTransactionStatus(null);

    try {
      const response = await submitContribution(circleId, amount, selectedAsset);
      setTransactionStatus(response.status as TransactionStatus);
      setTransactionHash(response.transaction_hash);

      if (response.status === "COMPLETED") {
        // Reset form after successful contribution
        setTimeout(() => {
          onContributionSuccess?.(response);
          setAmount("");
        }, 1500);
      }
    } catch (submitFailure) {
      setTransactionStatus("FAILED");
      setSubmitError(
        submitFailure instanceof CircleServiceError
          ? submitFailure.message
          : submitFailure instanceof Error
            ? submitFailure.message
            : "Failed to submit contribution"
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (loading) {
    return (
      <View style={styles.centered}>
        <ActivityIndicator size="large" color={COLORS.primary} />
        <Text style={styles.loadingText}>Loading contribution details...</Text>
      </View>
    );
  }

  if (error || !contributionData) {
    return (
      <View
        style={styles.centered}
        accessibilityRole="alert"
        accessibilityLabel={`Error: ${error}`}
      >
        <Ionicons
          name="alert-circle-outline"
          size={44}
          color={COLORS.primary}
          accessibilityHidden={true}
        />
        <Text style={styles.errorText}>{error || "Unable to load contribution form"}</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Retry"
          onPress={() => void loadContributionRequirements()}
          style={styles.retryButton}
        >
          <Text style={styles.retryButtonText}>Try again</Text>
        </TouchableOpacity>
      </View>
    );
  }

  if (transactionStatus) {
    return (
      <View
        style={styles.statusContainer}
        accessibilityRole="alert"
        accessibilityLabel={`Transaction ${transactionStatus}`}
      >
        <View style={styles.statusContent}>
          {transactionStatus === "PENDING" && (
            <>
              <ActivityIndicator size="large" color={COLORS.primary} />
              <Text style={styles.statusTitle}>Processing...</Text>
              <Text style={styles.statusText}>
                Your contribution is being processed
              </Text>
            </>
          )}
          {transactionStatus === "COMPLETED" && (
            <>
              <Ionicons
                name="checkmark-circle"
                size={56}
                color="#14804A"
                accessibilityHidden={true}
              />
              <Text style={[styles.statusTitle, { color: "#14804A" }]}>
                Contribution Successful!
              </Text>
              <Text style={styles.statusText}>
                You contributed {amount} {currency}
              </Text>
              <Text style={styles.transactionHash}>{transactionHash}</Text>
            </>
          )}
          {transactionStatus === "FAILED" && (
            <>
              <Ionicons
                name="close-circle"
                size={56}
                color="#B42318"
                accessibilityHidden={true}
              />
              <Text style={[styles.statusTitle, { color: "#B42318" }]}>
                Contribution Failed
              </Text>
              <Text style={styles.statusText}>{submitError}</Text>
            </>
          )}
        </View>
      </View>
    );
  }

  return (
    <ScrollView style={styles.container} showsVerticalScrollIndicator={false}>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Contribute to {circleName}</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Close"
          onPress={onClose}
          style={styles.closeButton}
        >
          <Ionicons name="close-outline" size={24} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {/* Contribution Amount */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Contribution Amount</Text>
        <View style={styles.amountInputContainer}>
          <TextInput
            style={styles.amountInput}
            placeholder="0"
            placeholderTextColor="#CCC"
            keyboardType="decimal-pad"
            value={amount}
            onChangeText={handleAmountChange}
            editable={!submitting}
            accessibilityLabel="Contribution amount"
            accessibilityHint="Enter amount in numbers"
          />
          <Text style={styles.currencyLabel}>{currency}</Text>
        </View>
      </View>

      {/* Asset Selection */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Asset</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={`Selected asset: ${selectedAsset}`}
          onPress={() => setShowAssetPicker(true)}
          disabled={submitting}
          style={styles.assetButton}
        >
          <Text style={styles.assetButtonText}>{selectedAsset}</Text>
          <Ionicons
            name="chevron-down-outline"
            size={18}
            color={COLORS.primary}
            accessibilityHidden={true}
          />
        </TouchableOpacity>
      </View>

      {/* Wallet Balance */}
      <View style={styles.infoCard}>
        <View style={styles.infoRow}>
          <Text style={styles.infoLabel}>Wallet Balance</Text>
          <Text style={styles.infoValue}>
            {formatAmount(contributionData.wallet_balance)} {currency}
          </Text>
        </View>
      </View>

      {/* Circle Requirements */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Circle Requirements</Text>
        <View style={styles.requirementsList}>
          <Text style={styles.requirementItem}>
            • Minimum: {formatAmount(contributionData.circle_requirements.min_amount)} {currency}
          </Text>
          <Text style={styles.requirementItem}>
            • Maximum: {formatAmount(contributionData.circle_requirements.max_amount)} {currency}
          </Text>
          <Text style={styles.requirementItem}>
            • Frequency: {contributionData.circle_requirements.contribution_frequency.toLowerCase()}
          </Text>
        </View>
      </View>

      {/* Validation Errors */}
      {amount && !summary.isValid && (
        <View
          style={styles.warningCard}
          accessibilityRole="alert"
          accessibilityLabel="Validation error"
        >
          {!summary.validation?.isAboveMin && (
            <Text style={styles.warningText}>
              Minimum contribution: {formatAmount(contributionData.circle_requirements.min_amount)} {currency}
            </Text>
          )}
          {!summary.validation?.isBelowMax && (
            <Text style={styles.warningText}>
              Maximum contribution: {formatAmount(contributionData.circle_requirements.max_amount)} {currency}
            </Text>
          )}
          {!summary.validation?.isBelowBalance && (
            <Text style={styles.warningText}>
              Insufficient wallet balance
            </Text>
          )}
        </View>
      )}

      {/* Contribution Summary */}
      <View style={styles.section}>
        <Text style={styles.sectionLabel}>Summary</Text>
        <View style={styles.summaryCard}>
          <SummaryRow
            label="Contribution"
            value={`${summary.subtotal || "0"} ${currency}`}
          />
          <SummaryRow
            label="Transaction Fee (1%)"
            value={`${summary.fee} ${currency}`}
          />
          <View style={styles.divider} />
          <SummaryRow
            label="Total"
            value={`${summary.total} ${currency}`}
            isBold
          />
        </View>
      </View>

      {/* Submit Error */}
      {submitError && transactionStatus !== "COMPLETED" && (
        <View style={styles.errorMessage} accessibilityRole="alert">
          <Ionicons
            name="alert-circle-outline"
            size={16}
            color="#B42318"
            accessibilityHidden={true}
          />
          <Text style={styles.errorMessageText}>{submitError}</Text>
        </View>
      )}

      {/* Submit Button */}
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel="Confirm contribution"
        accessibilityHint="Submit your contribution to the circle"
        onPress={() => void handleSubmit()}
        disabled={!summary.isValid || submitting}
        style={[
          styles.submitButton,
          (!summary.isValid || submitting) && styles.submitButtonDisabled,
        ]}
      >
        {submitting ? (
          <ActivityIndicator size="small" color={COLORS.white} />
        ) : (
          <Text style={styles.submitButtonText}>Confirm Contribution</Text>
        )}
      </TouchableOpacity>

      {/* Asset Picker Modal */}
      <Modal
        visible={showAssetPicker}
        transparent
        animationType="slide"
        onRequestClose={() => setShowAssetPicker(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalContent}>
            <Text style={styles.modalTitle}>Select Asset</Text>
            {[selectedAsset, "USDC", "EUR", "GBP"].map((asset) => (
              <TouchableOpacity
                key={asset}
                accessibilityRole="radio"
                accessibilityLabel={`Select ${asset}`}
                accessibilityState={{ selected: selectedAsset === asset }}
                onPress={() => {
                  setSelectedAsset(asset);
                  setShowAssetPicker(false);
                }}
                style={styles.assetOption}
              >
                <View style={styles.radioButton}>
                  {selectedAsset === asset && (
                    <View style={styles.radioDot} />
                  )}
                </View>
                <Text style={styles.assetOptionText}>{asset}</Text>
              </TouchableOpacity>
            ))}
          </View>
        </View>
      </Modal>
    </ScrollView>
  );
}

function SummaryRow({
  label,
  value,
  isBold = false,
}: {
  label: string;
  value: string;
  isBold?: boolean;
}) {
  return (
    <View style={styles.summaryRow}>
      <Text style={[styles.summaryLabel, isBold && styles.summaryLabelBold]}>
        {label}
      </Text>
      <Text style={[styles.summaryValue, isBold && styles.summaryValueBold]}>
        {value}
      </Text>
    </View>
  );
}

function formatAmount(amount: string): string {
  const num = parseFloat(amount);
  return num.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.white,
  },
  centered: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  loadingText: {
    marginTop: 12,
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
  },
  errorText: {
    marginTop: 12,
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  retryButton: {
    marginTop: 16,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
  },
  retryButtonText: {
    color: COLORS.white,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 14,
  },
  statusContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    padding: 20,
  },
  statusContent: {
    alignItems: "center",
    gap: 12,
  },
  statusTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 18,
  },
  statusText: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  transactionHash: {
    marginTop: 8,
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
    textAlign: "center",
    fontFamily: "monospace",
  },
  header: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingBottom: 12,
    gap: 12,
  },
  headerTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 18,
    flex: 1,
  },
  closeButton: {
    width: 40,
    height: 40,
    justifyContent: "center",
    alignItems: "center",
  },
  section: {
    marginBottom: 20,
    gap: 8,
  },
  sectionLabel: {
    color: COLORS.primary,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 13,
  },
  amountInputContainer: {
    flexDirection: "row",
    alignItems: "center",
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#DDD",
    paddingHorizontal: 12,
    gap: 8,
  },
  amountInput: {
    flex: 1,
    paddingVertical: 12,
    color: "#333",
    fontFamily: "Outfit_600SemiBold",
    fontSize: 18,
  },
  currencyLabel: {
    color: "#999",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  assetButton: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#DDD",
  },
  assetButtonText: {
    color: "#333",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  infoCard: {
    marginBottom: 20,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: "#F9F9F9",
    borderWidth: 1,
    borderColor: "#E9EEEB",
  },
  infoRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  infoLabel: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
  },
  infoValue: {
    color: COLORS.primary,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 13,
  },
  requirementsList: {
    gap: 6,
  },
  requirementItem: {
    color: "#555",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
    lineHeight: 18,
  },
  warningCard: {
    marginBottom: 20,
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: "#FEF3F2",
    borderWidth: 1,
    borderColor: "#F5CCCC",
  },
  warningText: {
    color: "#B42318",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
    lineHeight: 16,
  },
  summaryCard: {
    paddingHorizontal: 12,
    paddingVertical: 12,
    borderRadius: 8,
    backgroundColor: "#F9F9F9",
    borderWidth: 1,
    borderColor: "#E9EEEB",
    gap: 8,
  },
  summaryRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  summaryLabel: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
  },
  summaryLabelBold: {
    fontFamily: "Outfit_600SemiBold",
    color: "#333",
  },
  summaryValue: {
    color: "#555",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  summaryValueBold: {
    fontFamily: "Outfit_700Bold",
    color: COLORS.primary,
    fontSize: 14,
  },
  divider: {
    height: 1,
    backgroundColor: "#E9EEEB",
    marginVertical: 4,
  },
  errorMessage: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 16,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "#FEF3F2",
  },
  errorMessageText: {
    flex: 1,
    color: "#B42318",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  submitButton: {
    paddingVertical: 14,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
    marginBottom: 20,
  },
  submitButtonDisabled: {
    backgroundColor: "#CCC",
  },
  submitButtonText: {
    color: COLORS.white,
    fontFamily: "Outfit_700Bold",
    fontSize: 15,
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "flex-end",
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  modalContent: {
    paddingHorizontal: 16,
    paddingVertical: 16,
    borderTopLeftRadius: 16,
    borderTopRightRadius: 16,
    backgroundColor: COLORS.white,
    gap: 12,
  },
  modalTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 16,
    marginBottom: 8,
  },
  assetOption: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingVertical: 12,
    paddingHorizontal: 12,
  },
  radioButton: {
    width: 20,
    height: 20,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  radioDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
    backgroundColor: COLORS.primary,
  },
  assetOptionText: {
    color: "#333",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
});
