import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { Button } from "../../../src/components/Button";
import { COLORS } from "../../../src/constants/colors";
import {
  CircleServiceError,
  fetchCirclePayoutStatus,
  fetchPayoutEligibility,
  submitCirclePayoutRequest,
} from "../../../src/services/circleService";
import type {
  CirclePayoutEligibility,
  CirclePayoutMethod,
  CirclePayoutRecord,
} from "../../../src/types/circle";
import {
  PAYOUT_METHOD_LABELS,
  formatCircleAmount,
  truncateReference,
  validatePayoutRequest,
} from "../../../src/utils/circleOperations";

const PRESET_PURPOSES = [
  "Goal Disbursement",
  "Vendor Payment",
  "Member Emergency",
  "Scheduled Rotation",
];

function sanitizeDecimalInput(raw: string): string {
  const cleaned = raw.replace(/[^0-9.]/g, "");
  const firstDot = cleaned.indexOf(".");
  if (firstDot === -1) return cleaned;
  const whole = cleaned.slice(0, firstDot);
  const frac = cleaned
    .slice(firstDot + 1)
    .replace(/\./g, "")
    .slice(0, 7);
  return `${whole}.${frac}`;
}

export default function CirclePayoutRequestScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const requestSeq = useRef(0);
  const [eligibility, setEligibility] =
    useState<CirclePayoutEligibility | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [unauthorized, setUnauthorized] = useState(false);

  // Form state
  const [amount, setAmount] = useState("");
  const [destinationWallet, setDestinationWallet] = useState("");
  const [purpose, setPurpose] = useState("");
  const [description, setDescription] = useState("");
  const [payoutMethod, setPayoutMethod] =
    useState<CirclePayoutMethod>("STELLAR_WALLET");
  const [touched, setTouched] = useState(false);

  // Confirmation & submission state
  const [showConfirmModal, setShowConfirmModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [submittedRecord, setSubmittedRecord] =
    useState<CirclePayoutRecord | null>(null);
  const [refreshingStatus, setRefreshingStatus] = useState(false);

  const loadEligibility = useCallback(async () => {
    const currentSeq = ++requestSeq.current;
    setLoadError("");
    setUnauthorized(false);

    if (!circleId) {
      setLoadError("Circle identifier is missing.");
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const data = await fetchPayoutEligibility(circleId);
      if (currentSeq !== requestSeq.current) return;
      setEligibility(data);
      if (data.allowed_methods.length > 0) {
        setPayoutMethod(data.allowed_methods[0]);
      }
    } catch (err) {
      if (currentSeq !== requestSeq.current) return;
      if (
        err instanceof CircleServiceError &&
        (err.statusCode === 401 || err.statusCode === 403)
      ) {
        setUnauthorized(true);
        setLoadError(
          err.statusCode === 401
            ? "Sign in to request a circle payout."
            : "You are not authorized to request payouts from this circle."
        );
      } else {
        setLoadError(
          err instanceof Error
            ? err.message
            : "Unable to load circle payout eligibility."
        );
      }
    } finally {
      if (currentSeq === requestSeq.current) {
        setLoading(false);
      }
    }
  }, [circleId]);

  useEffect(() => {
    void loadEligibility();
    return () => {
      requestSeq.current += 1;
    };
  }, [loadEligibility]);

  const validation = useMemo(() => {
    if (!eligibility) {
      return {
        isValid: false,
        errors: { permission: "Eligibility data not loaded." },
      };
    }
    return validatePayoutRequest(
      {
        amount,
        destination_wallet: destinationWallet,
        purpose,
        description,
        payout_method: payoutMethod,
        asset: eligibility.asset,
      },
      eligibility
    );
  }, [eligibility, amount, destinationWallet, purpose, description, payoutMethod]);

  const handleOpenConfirmation = () => {
    setTouched(true);
    setSubmitError("");
    if (!validation.isValid) return;
    setShowConfirmModal(true);
  };

  const handleConfirmSubmit = async () => {
    if (!circleId || !eligibility || !validation.isValid || submitting) return;
    setSubmitting(true);
    setSubmitError("");
    try {
      const record = await submitCirclePayoutRequest(circleId, {
        amount: amount.trim(),
        destination_wallet: destinationWallet.trim(),
        purpose: purpose.trim(),
        description: description.trim(),
        payout_method: payoutMethod,
        asset: eligibility.asset,
      });
      setShowConfirmModal(false);
      setSubmittedRecord(record);
    } catch (err) {
      setShowConfirmModal(false);
      setSubmitError(
        err instanceof Error
          ? err.message
          : "Unable to submit payout request right now."
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefreshStatus = async () => {
    if (!circleId || !submittedRecord || refreshingStatus) return;
    setRefreshingStatus(true);
    try {
      const latest = await fetchCirclePayoutStatus(
        circleId,
        submittedRecord.request_id,
        {
          destination_wallet: submittedRecord.recipient,
          amount: submittedRecord.amount,
          asset: submittedRecord.currency,
          purpose: submittedRecord.purpose ?? undefined,
          description: submittedRecord.description ?? undefined,
          payout_method: submittedRecord.payout_method,
        }
      );
      setSubmittedRecord((prev) =>
        prev
          ? {
              ...prev,
              ...latest,
              created_at: prev.created_at,
              transaction_reference:
                latest.transaction_reference ?? prev.transaction_reference,
            }
          : latest
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : "Unable to refresh payout status."
      );
    } finally {
      setRefreshingStatus(false);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.header}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Go back"
          onPress={() => router.back()}
          style={styles.iconButton}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Request Payout</Text>
        <View style={styles.iconButton} />
      </View>

      {loading ? (
        <View style={styles.centered}>
          <ActivityIndicator size="large" color={COLORS.primary} />
          <Text style={styles.mutedText}>Checking payout permissions...</Text>
        </View>
      ) : unauthorized || (eligibility && !eligibility.can_request_payout) ? (
        <View style={styles.centered} accessibilityRole="alert">
          <Ionicons
            name="shield-outline"
            size={48}
            color={COLORS.primary}
          />
          <Text style={styles.blockedTitle}>Withdrawal Not Permitted</Text>
          <Text style={styles.errorText}>
            {eligibility?.unavailable_reason ||
              loadError ||
              "Only authorized circle members can request payouts."}
          </Text>
          {eligibility?.withdrawal_permissions ? (
            <Text style={styles.mutedText}>
              Circle policy: {eligibility.withdrawal_permissions}
            </Text>
          ) : null}
        </View>
      ) : loadError || !eligibility ? (
        <View style={styles.centered} accessibilityRole="alert">
          <Ionicons
            name="alert-circle-outline"
            size={44}
            color={COLORS.primary}
          />
          <Text style={styles.errorText}>
            {loadError || "Unable to load payout rules."}
          </Text>
          <Button
            title="Try again"
            onPress={() => void loadEligibility()}
            style={styles.retryBtn}
          />
        </View>
      ) : submittedRecord ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.statusCard}>
            <Ionicons
              name={
                submittedRecord.payout_status === "COMPLETED"
                  ? "checkmark-circle"
                  : submittedRecord.payout_status === "REJECTED"
                    ? "close-circle"
                    : "time"
              }
              size={52}
              color={
                submittedRecord.payout_status === "COMPLETED"
                  ? "#14804A"
                  : submittedRecord.payout_status === "REJECTED"
                    ? "#B42318"
                    : "#B45309"
              }
            />
            <Text style={styles.statusHeading}>Payout Request Submitted</Text>
            <Text style={styles.statusSubheading}>
              Request #{String(submittedRecord.request_id)}
            </Text>

            <View style={styles.summaryRows}>
              <DetailRow
                label="Amount"
                value={formatCircleAmount(
                  submittedRecord.amount,
                  submittedRecord.currency
                )}
              />
              <DetailRow
                label="Destination"
                value={truncateReference(submittedRecord.recipient)}
              />
              <DetailRow
                label="Method"
                value={
                  submittedRecord.payout_method
                    ? PAYOUT_METHOD_LABELS[submittedRecord.payout_method]
                    : PAYOUT_METHOD_LABELS[payoutMethod]
                }
              />
              <DetailRow
                label="Approval Status"
                value={`${submittedRecord.approval_status} (${submittedRecord.current_approvals}/${submittedRecord.required_threshold})`}
              />
              <DetailRow
                label="Payout Status"
                value={submittedRecord.payout_status}
              />
              {submittedRecord.transaction_reference ? (
                <DetailRow
                  label="Transaction Ref"
                  value={truncateReference(
                    submittedRecord.transaction_reference,
                    8,
                    8
                  )}
                />
              ) : null}
            </View>

            {submitError ? (
              <Text style={styles.fieldError}>{submitError}</Text>
            ) : null}

            <View style={styles.statusActions}>
              <Button
                title="Refresh Status"
                onPress={() => void handleRefreshStatus()}
                loading={refreshingStatus}
              />
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="View payout history"
                onPress={() =>
                  router.replace(
                    `/circles/${encodeURIComponent(circleId!)}/payout-history`
                  )
                }
                style={styles.secondaryActionButton}
              >
                <Text style={styles.secondaryActionText}>
                  View Payout History
                </Text>
              </TouchableOpacity>
            </View>
          </View>
        </ScrollView>
      ) : (
        <ScrollView
          contentContainerStyle={styles.content}
          keyboardShouldPersistTaps="handled"
        >
          {/* Circle Balance & Rule Summary */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Available Funds & Rules</Text>
            <DetailRow
              label="Available Balance"
              value={formatCircleAmount(
                eligibility.available_balance,
                eligibility.currency
              )}
              highlight
            />
            <DetailRow
              label="Reserved Balance"
              value={formatCircleAmount(
                eligibility.reserved_balance,
                eligibility.currency
              )}
            />
            {eligibility.min_payout ? (
              <DetailRow
                label="Minimum Payout"
                value={formatCircleAmount(
                  eligibility.min_payout,
                  eligibility.currency
                )}
              />
            ) : null}
            {eligibility.max_payout ? (
              <DetailRow
                label="Maximum Payout"
                value={formatCircleAmount(
                  eligibility.max_payout,
                  eligibility.currency
                )}
              />
            ) : null}
            <DetailRow
              label="Approvals Required"
              value={`${eligibility.required_threshold} approver(s)`}
            />
            <DetailRow
              label="Withdrawal Policy"
              value={eligibility.withdrawal_permissions}
            />
          </View>

          {submitError ? (
            <View accessibilityRole="alert" style={styles.alertBanner}>
              <Ionicons name="alert-circle-outline" size={18} color="#B42318" />
              <Text style={styles.alertText}>{submitError}</Text>
            </View>
          ) : null}

          {/* Form Fields */}
          <View style={styles.card}>
            <Text style={styles.sectionTitle}>Payout Details</Text>

            {/* Requested Amount */}
            <View style={styles.field}>
              <Text style={styles.label}>
                Requested Amount ({eligibility.currency})
              </Text>
              <TextInput
                accessibilityLabel="Requested amount"
                placeholder="0.00"
                placeholderTextColor="#9CA3AF"
                keyboardType="decimal-pad"
                value={amount}
                onChangeText={(text) => setAmount(sanitizeDecimalInput(text))}
                editable={!submitting}
                style={styles.input}
              />
              {touched && validation.errors.amount ? (
                <Text style={styles.fieldError}>{validation.errors.amount}</Text>
              ) : null}
            </View>

            {/* Payout Method */}
            <View style={styles.field}>
              <Text style={styles.label}>Payout Method</Text>
              <View style={styles.chipWrap}>
                {eligibility.allowed_methods.map((method) => (
                  <TouchableOpacity
                    key={method}
                    accessibilityRole="radio"
                    accessibilityState={{ selected: payoutMethod === method }}
                    onPress={() => setPayoutMethod(method)}
                    style={[
                      styles.chip,
                      payoutMethod === method && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.chipText,
                        payoutMethod === method && styles.chipTextActive,
                      ]}
                    >
                      {PAYOUT_METHOD_LABELS[method]}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              {touched && validation.errors.payout_method ? (
                <Text style={styles.fieldError}>
                  {validation.errors.payout_method}
                </Text>
              ) : null}
            </View>

            {/* Destination Wallet */}
            <View style={styles.field}>
              <Text style={styles.label}>
                {payoutMethod === "STELLAR_WALLET"
                  ? "Destination Stellar Wallet (G..., M..., or C...)"
                  : "Destination Account Reference"}
              </Text>
              <TextInput
                accessibilityLabel="Destination wallet"
                placeholder={
                  payoutMethod === "STELLAR_WALLET"
                    ? "G..."
                    : "Account number or mobile wallet"
                }
                placeholderTextColor="#9CA3AF"
                autoCapitalize={
                  payoutMethod === "STELLAR_WALLET" ? "characters" : "none"
                }
                autoCorrect={false}
                value={destinationWallet}
                onChangeText={setDestinationWallet}
                editable={!submitting}
                style={styles.input}
              />
              {touched && validation.errors.destination_wallet ? (
                <Text style={styles.fieldError}>
                  {validation.errors.destination_wallet}
                </Text>
              ) : null}
            </View>

            {/* Purpose of Withdrawal */}
            <View style={styles.field}>
              <Text style={styles.label}>Purpose of Withdrawal</Text>
              <View style={styles.chipWrap}>
                {PRESET_PURPOSES.map((preset) => (
                  <TouchableOpacity
                    key={preset}
                    accessibilityRole="button"
                    onPress={() => setPurpose(preset)}
                    style={[
                      styles.presetChip,
                      purpose === preset && styles.chipActive,
                    ]}
                  >
                    <Text
                      style={[
                        styles.presetChipText,
                        purpose === preset && styles.chipTextActive,
                      ]}
                    >
                      {preset}
                    </Text>
                  </TouchableOpacity>
                ))}
              </View>
              <TextInput
                accessibilityLabel="Purpose of withdrawal"
                placeholder="State the purpose for this payout"
                placeholderTextColor="#9CA3AF"
                value={purpose}
                onChangeText={setPurpose}
                maxLength={120}
                editable={!submitting}
                style={styles.input}
              />
              {touched && validation.errors.purpose ? (
                <Text style={styles.fieldError}>
                  {validation.errors.purpose}
                </Text>
              ) : null}
            </View>

            {/* Supporting Description */}
            <View style={styles.field}>
              <Text style={styles.label}>Supporting Description</Text>
              <TextInput
                accessibilityLabel="Supporting description"
                placeholder="Provide invoice details, milestone notes, or context for approvers..."
                placeholderTextColor="#9CA3AF"
                value={description}
                onChangeText={setDescription}
                multiline
                maxLength={500}
                editable={!submitting}
                style={[styles.input, styles.multiline]}
              />
              {touched && validation.errors.description ? (
                <Text style={styles.fieldError}>
                  {validation.errors.description}
                </Text>
              ) : null}
            </View>
          </View>

          <Button
            title="Review & Confirm Payout"
            onPress={handleOpenConfirmation}
            loading={submitting}
            accessibilityHint="Review your payout request before submission"
          />
        </ScrollView>
      )}

      {/* Explicit Confirmation Modal */}
      <Modal
        visible={showConfirmModal}
        transparent
        animationType="fade"
        onRequestClose={() => !submitting && setShowConfirmModal(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>Confirm Payout Request</Text>
            <Text style={styles.modalSubtitle}>
              Verify every detail before submitting for circle approval.
            </Text>

            <View style={styles.summaryRows}>
              <DetailRow
                label="Amount"
                value={formatCircleAmount(
                  amount,
                  eligibility?.currency ?? "NGN"
                )}
                highlight
              />
              <DetailRow
                label="Method"
                value={PAYOUT_METHOD_LABELS[payoutMethod]}
              />
              <DetailRow
                label="Destination"
                value={truncateReference(destinationWallet, 8, 8)}
              />
              <DetailRow label="Purpose" value={purpose.trim()} />
              <DetailRow
                label="Description"
                value={description.trim()}
              />
              <DetailRow
                label="Threshold"
                value={`${eligibility?.required_threshold ?? 1} approval(s) required`}
              />
            </View>

            <View style={styles.modalActions}>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Cancel payout submission"
                disabled={submitting}
                onPress={() => setShowConfirmModal(false)}
                style={styles.cancelButton}
              >
                <Text style={styles.cancelButtonText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Submit payout request"
                disabled={submitting}
                onPress={() => void handleConfirmSubmit()}
                style={styles.confirmButton}
              >
                {submitting ? (
                  <ActivityIndicator size="small" color={COLORS.white} />
                ) : (
                  <Text style={styles.confirmButtonText}>Confirm & Submit</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

function DetailRow({
  label,
  value,
  highlight = false,
}: {
  label: string;
  value: string;
  highlight?: boolean;
}) {
  return (
    <View style={styles.detailRow}>
      <Text style={styles.detailLabel}>{label}</Text>
      <Text style={[styles.detailValue, highlight && styles.detailValueBold]}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F7F9F8" },
  header: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: "#E9EEEB",
  },
  iconButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
    alignItems: "center",
  },
  headerTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
  },
  centered: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    padding: 24,
    gap: 10,
  },
  content: { padding: 16, gap: 14, paddingBottom: 36 },
  card: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    gap: 12,
  },
  statusCard: {
    backgroundColor: COLORS.white,
    borderRadius: 16,
    padding: 20,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    alignItems: "center",
    gap: 12,
  },
  statusHeading: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 20,
  },
  statusSubheading: {
    color: "#6B7280",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  statusActions: { width: "100%", gap: 10, marginTop: 8 },
  secondaryActionButton: {
    minHeight: 46,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  secondaryActionText: {
    color: COLORS.primary,
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  sectionTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 16,
  },
  blockedTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 19,
  },
  field: { gap: 6 },
  label: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  input: {
    backgroundColor: "#F9FAFB",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    color: "#111827",
  },
  multiline: { minHeight: 88, textAlignVertical: "top" },
  fieldError: {
    color: "#B42318",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  chipWrap: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: COLORS.white,
  },
  presetChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#F9FAFB",
  },
  chipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  chipText: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  presetChipText: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  chipTextActive: { color: COLORS.white },
  summaryRows: { width: "100%", gap: 8 },
  detailRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    gap: 12,
    paddingVertical: 5,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
  },
  detailLabel: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
    flex: 1,
  },
  detailValue: {
    color: "#111827",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
    flex: 1,
    textAlign: "right",
  },
  detailValueBold: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 14,
  },
  alertBanner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    backgroundColor: "#FEF3F2",
    borderRadius: 10,
    padding: 12,
  },
  alertText: {
    flex: 1,
    color: "#B42318",
    fontFamily: "Outfit_500Medium",
    fontSize: 13,
  },
  mutedText: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  errorText: {
    color: "#B42318",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    textAlign: "center",
  },
  retryBtn: { marginTop: 8 },
  modalOverlay: {
    flex: 1,
    backgroundColor: "rgba(0, 0, 0, 0.55)",
    justifyContent: "center",
    padding: 20,
  },
  modalCard: {
    backgroundColor: COLORS.white,
    borderRadius: 18,
    padding: 20,
    gap: 14,
  },
  modalTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 18,
  },
  modalSubtitle: {
    color: "#6B7280",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
  },
  modalActions: {
    flexDirection: "row",
    gap: 10,
    marginTop: 6,
  },
  cancelButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    alignItems: "center",
    justifyContent: "center",
  },
  cancelButtonText: {
    color: "#374151",
    fontFamily: "Outfit_500Medium",
    fontSize: 14,
  },
  confirmButton: {
    flex: 1,
    minHeight: 46,
    borderRadius: 10,
    backgroundColor: COLORS.primary,
    alignItems: "center",
    justifyContent: "center",
  },
  confirmButtonText: {
    color: COLORS.white,
    fontFamily: "Outfit_700Bold",
    fontSize: 14,
  },
});
