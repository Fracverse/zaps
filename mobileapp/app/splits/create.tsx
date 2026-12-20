/**
 * Create Split Payment Screen  (#1280)
 *
 * Collects title, description, total amount, asset, category, deadline,
 * participants, and splitting method.  Validates all required fields
 * before submitting.  On success navigates to the new split's detail screen.
 */

import React, { useEffect, useMemo, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import { useNetworkStatus } from "../../src/hooks/useNetworkStatus";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  createSplitPayment,
  fetchSplitCategories,
  type SplitMethod,
  type SplitPrivacyMode,
} from "../../src/services/splitService";
import CustomSplitAllocator from "../../src/components/CustomSplitAllocator";
import EqualSplitReview from "../../src/components/EqualSplitReview";
import { parseAmountToCents, splitEqually } from "../../src/utils/billSplit";
import { SPLIT_CATEGORIES } from "../../src/utils/splitCategory";
import { parseDeadline } from "../../src/utils/splitDeadline";

// ── Constants ─────────────────────────────────────────────────────────────────

const SUPPORTED_ASSETS = ["NGNT", "USDC", "USDT", "XLM"];
const SPLIT_METHODS: { label: string; value: SplitMethod }[] = [
  { label: "Equal", value: "equal" },
  { label: "Custom", value: "custom" },
  { label: "Itemized", value: "itemized" },
];

// ── Helpers ───────────────────────────────────────────────────────────────────

function FieldLabel({ text, required }: { text: string; required?: boolean }) {
  return (
    <Text style={styles.label}>
      {text}
      {required && <Text style={{ color: "#C62828" }}> *</Text>}
    </Text>
  );
}

function ChipRow<T extends string>({
  options,
  selected,
  onSelect,
}: {
  options: T[];
  selected: T;
  onSelect: (v: T) => void;
}) {
  return (
    <View style={styles.chipRow}>
      {options.map((opt) => (
        <TouchableOpacity
          key={opt}
          style={[styles.chip, selected === opt && styles.chipActive]}
          onPress={() => onSelect(opt)}
        >
          <Text
            style={[
              styles.chipText,
              selected === opt && styles.chipTextActive,
            ]}
          >
            {opt}
          </Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// ── Screen ────────────────────────────────────────────────────────────────────

export default function CreateSplitScreen() {
  const router = useRouter();
  const { isConnected } = useNetworkStatus();
  const isOffline = isConnected === false;

  useEffect(() => {
    AsyncStorage.getItem("split_onboarding_seen_v1")
      .then((seen) => {
        if (seen !== "true") {
          router.push("/splits/onboarding");
        }
      })
      .catch(() => {});
  }, [router]);

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [totalAmount, setTotalAmount] = useState("");
  const [asset, setAsset] = useState<string>(SUPPORTED_ASSETS[0]);
  const [categories, setCategories] = useState<readonly string[]>(SPLIT_CATEGORIES);
  const [category, setCategory] = useState<string>(SPLIT_CATEGORIES[0]);

  useEffect(() => {
    fetchSplitCategories()
      .then(({ categories: supported }) => {
        if (!supported?.length) return;
        setCategories(supported);
        setCategory((current) => (supported.includes(current) ? current : supported[0]));
      })
      // Keep the built-in list; the server still validates on create.
      .catch(() => {});
  }, []);
  const [deadline, setDeadline] = useState("");
  const [splitMethod, setSplitMethod] = useState<SplitMethod>("equal");

  const PRIVACY_OPTIONS: { label: string; value: SplitPrivacyMode; hint: string }[] = [
    { label: "Participants only", value: "participants_only", hint: "Only invited participants can view details." },
    { label: "Creator & participants", value: "creator_and_participant", hint: "Creator and participants can view details." },
    { label: "Shareable summary", value: "shareable_summary", hint: "Allows a summary link without sensitive financial details." },
  ];
  const [privacyMode, setPrivacyMode] = useState<SplitPrivacyMode>("participants_only");
  const [participantInput, setParticipantInput] = useState("");
  const [participants, setParticipants] = useState<
    Array<{ address: string; amount?: number }>
  >([]);
  const [allocations, setAllocations] = useState<
    Record<string, number>
  >({});
  const [submitting, setSubmitting] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});

  // Derived, so shares follow every change to the total or participants.
  const totalCents = parseAmountToCents(totalAmount) ?? 0;
  const equalShares = useMemo(
    () => splitEqually(totalCents, participants.map((p) => p.address)),
    [totalCents, participants]
  );

  // ── Participant management ──────────────────────────────────────────────────

  function addParticipant() {
    const addr = participantInput.trim();
    if (!addr) return;
    if (participants.find((p) => p.address === addr)) {
      setErrors((e) => ({ ...e, participant: "Already added." }));
      return;
    }
    setParticipants((prev) => [...prev, { address: addr }]);
    setParticipantInput("");
    setErrors((e) => ({ ...e, participant: "" }));
  }

  function removeParticipant(addr: string) {
    setParticipants((prev) => prev.filter((p) => p.address !== addr));
    setAllocations((prev) => {
      const next = { ...prev };
      delete next[addr];
      return next;
    });
  }

  // ── Validation ──────────────────────────────────────────────────────────────

  function validate(): boolean {
    const errs: Record<string, string> = {};
    if (!title.trim()) errs.title = "Title is required.";
    if (totalCents <= 0)
      errs.totalAmount =
        "Enter an amount greater than zero, with up to 2 decimals.";
    else if (splitMethod === "equal" && totalCents < participants.length)
      errs.totalAmount = "Amount is too small to split between everyone.";
    if (participants.length === 0)
      errs.participants = "Add at least one participant.";
    const due = parseDeadline(deadline);
    if (!due.ok) errs.deadline = due.error;
    if (!categories.includes(category)) errs.category = "Choose a supported category.";
    if (splitMethod === "custom") {
      const total = Object.values(allocations).reduce((s, v) => s + v, 0);
      if (Math.round(total * 100) !== totalCents)
        errs.allocations = "Allocations must sum to the total amount.";
    }
    setErrors(errs);
    return Object.keys(errs).length === 0;
  }

  // ── Submit ──────────────────────────────────────────────────────────────────

  async function handleSubmit() {
    const due = parseDeadline(deadline);
    if (!validate() || !due.ok) return;
    setSubmitting(true);
    try {
      const payload = {
        title: title.trim(),
        description: description.trim(),
        total_amount: totalCents / 100,
        asset,
        category,
        deadline: due.deadline,
        split_method: splitMethod,
        privacy_mode: privacyMode,
        participants:
          splitMethod === "custom"
            ? participants.map((p) => ({
                address: p.address,
                amount: allocations[p.address] ?? 0,
              }))
            : splitMethod === "equal"
            ? participants.map((p) => ({
                address: p.address,
                amount: equalShares[p.address] / 100,
              }))
            : participants,
      };
      await createSplitPayment(payload);
      Alert.alert("Split created", "Your split payment was created successfully.", [
        { text: "View splits", onPress: () => router.replace("/splits") },
        { text: "OK", onPress: () => router.back() },
      ]);
    } catch {
      Alert.alert("Error", "Could not create the split payment. Try again.");
    } finally {
      setSubmitting(false);
    }
  }

  // ── Render ──────────────────────────────────────────────────────────────────

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()}>
          <Ionicons name="arrow-back" size={24} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.heading}>New Split Payment</Text>
        <TouchableOpacity onPress={() => router.push("/splits/onboarding")} accessibilityLabel="Open split payment guide">
          <Ionicons name="help-circle-outline" size={24} color={COLORS.primary} />
        </TouchableOpacity>
      </View>

      {isOffline ? (
        <View style={styles.offlineBanner}>
          <Text style={styles.offlineBannerText}>You are offline. You can review the form, but creating a split requires a connection.</Text>
        </View>
      ) : null}
      <KeyboardAvoidingView
        style={{ flex: 1 }}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <ScrollView
          contentContainerStyle={styles.scroll}
          keyboardShouldPersistTaps="handled"
        >
          {/* Title */}
          <FieldLabel text="Title" required />
          <TextInput
            style={[styles.input, errors.title && styles.inputError]}
            value={title}
            onChangeText={setTitle}
            placeholder="e.g. Team dinner"
            placeholderTextColor="#bbb"
          />
          {errors.title ? (
            <Text style={styles.errorText}>{errors.title}</Text>
          ) : null}

          {/* Description */}
          <FieldLabel text="Description" />
          <TextInput
            style={[styles.input, { height: 72 }]}
            value={description}
            onChangeText={setDescription}
            placeholder="Reason for the expense"
            placeholderTextColor="#bbb"
            multiline
          />

          {/* Total amount */}
          <FieldLabel text="Total Amount" required />
          <TextInput
            style={[styles.input, errors.totalAmount && styles.inputError]}
            value={totalAmount}
            onChangeText={setTotalAmount}
            placeholder="0.00"
            placeholderTextColor="#bbb"
            keyboardType="decimal-pad"
          />
          {errors.totalAmount ? (
            <Text style={styles.errorText}>{errors.totalAmount}</Text>
          ) : null}

          {/* Asset */}
          <FieldLabel text="Asset" required />
          <ChipRow
            options={SUPPORTED_ASSETS}
            selected={asset}
            onSelect={setAsset}
          />

          {/* Category */}
          <FieldLabel text="Category" />
          <ChipRow
            options={[...categories]}
            selected={category}
            onSelect={setCategory}
          />
          {errors.category ? <Text style={styles.errorText}>{errors.category}</Text> : null}

          {/* Deadline */}
          <FieldLabel text="Deadline (YYYY-MM-DD)" />
          <TextInput
            style={styles.input}
            value={deadline}
            onChangeText={setDeadline}
            placeholder="2027-12-31"
            placeholderTextColor="#bbb"
          />
          {errors.deadline ? <Text style={styles.errorText}>{errors.deadline}</Text> : null}

          {/* Splitting method */}
          <FieldLabel text="Splitting Method" required />
          <View style={styles.chipRow}>
            {SPLIT_METHODS.map(({ label, value }) => (
              <TouchableOpacity
                key={value}
                style={[
                  styles.chip,
                  splitMethod === value && styles.chipActive,
                ]}
                onPress={() => setSplitMethod(value)}
              >
                <Text
                  style={[
                    styles.chipText,
                    splitMethod === value && styles.chipTextActive,
                  ]}
                >
                  {label}
                </Text>
              </TouchableOpacity>
            ))}
          </View>

          {/* Participants */}
          <FieldLabel text="Participants" required />
          <View style={styles.participantRow}>
            <TextInput
              style={[styles.input, { flex: 1, marginBottom: 0 }]}
              value={participantInput}
              onChangeText={setParticipantInput}
              placeholder="Stellar address or username"
              placeholderTextColor="#bbb"
              autoCapitalize="none"
            />
            <TouchableOpacity style={styles.addBtn} onPress={addParticipant}>
              <Ionicons name="add" size={20} color={COLORS.white} />
            </TouchableOpacity>
          </View>
          {errors.participant ? (
            <Text style={styles.errorText}>{errors.participant}</Text>
          ) : null}
          {errors.participants ? (
            <Text style={styles.errorText}>{errors.participants}</Text>
          ) : null}

          {participants.map((p) => (
            <View key={p.address} style={styles.participantChip}>
              <Text style={styles.participantAddr} numberOfLines={1}>
                {p.address}
              </Text>
              <TouchableOpacity onPress={() => removeParticipant(p.address)}>
                <Ionicons name="close-circle" size={18} color="#999" />
              </TouchableOpacity>
            </View>
          ))}

          {/* Custom allocation editor */}
          {splitMethod === "custom" && participants.length > 0 && (
            <>
              <FieldLabel text="Custom Allocations" required />
              {errors.allocations ? (
                <Text style={styles.errorText}>{errors.allocations}</Text>
              ) : null}
              <CustomSplitAllocator
                participants={participants.map((p) => p.address)}
                totalAmount={totalCents / 100}
                allocations={allocations}
                onChange={setAllocations}
              />
            </>
          )}

          {/* Equal split review */}
          {splitMethod === "equal" &&
            participants.length > 0 &&
            totalCents > 0 && (
              <>
                <FieldLabel text="Review Shares" />
                <EqualSplitReview
                  participants={participants.map((p) => p.address)}
                  shares={equalShares}
                  totalCents={totalCents}
                  asset={asset}
                />
              </>
            )}

            {/* Privacy */}
          <FieldLabel text="Privacy" />
          <View style={{ gap: 8, marginBottom: 12 }}>
            {PRIVACY_OPTIONS.map((opt) => (
              <TouchableOpacity
                key={opt.value}
                style={[styles.privacyOption, privacyMode === opt.value && styles.privacyOptionActive]}
                onPress={() => setPrivacyMode(opt.value)}
                accessibilityRole="radio"
                accessibilityState={{ selected: privacyMode === opt.value }}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.privacyLabel, privacyMode === opt.value && styles.privacyLabelActive]}>{opt.label}</Text>
                  <Text style={styles.privacyHint}>{opt.hint}</Text>
                </View>
                {privacyMode === opt.value ? <Ionicons name="checkmark-circle" size={20} color={COLORS.primary} /> : null}
              </TouchableOpacity>
            ))}
          </View>
        {/* Submit */}
          <TouchableOpacity
            style={[styles.submitBtn, submitting && { opacity: 0.6 }]}
            onPress={handleSubmit}
            disabled={submitting}
          >
            {submitting ? (
              <ActivityIndicator color={COLORS.white} />
            ) : (
              <Text style={styles.submitText}>Create Split</Text>
            )}
          </TouchableOpacity>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

// ── Styles ────────────────────────────────────────────────────────────────────

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9F9F9" },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: COLORS.white,
    borderBottomWidth: 1,
    borderBottomColor: "#F0F0F0",
  },
  heading: {
    fontSize: 18,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  scroll: { padding: 16, paddingBottom: 48 },
  label: {
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: COLORS.primary,
    marginBottom: 6,
    marginTop: 16,
  },
  input: {
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "#E5E5E5",
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: COLORS.primary,
    marginBottom: 2,
  },
  inputError: { borderColor: "#C62828" },
  privacyOption: {
    borderWidth: 1,
    borderColor: "#E2E6EA",
    borderRadius: 12,
    padding: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  privacyOptionActive: { borderColor: COLORS.primary, backgroundColor: "#F3F7FB" },
  privacyLabel: { fontSize: 14, fontWeight: "600", color: COLORS.darkGray },
  privacyLabelActive: { color: COLORS.primary },
  privacyHint: { fontSize: 12, color: "#666", marginTop: 2 },
  offlineBanner: { backgroundColor: "#FFF8E1", paddingHorizontal: 16, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: "#F2E7B3" },
  offlineBannerText: { color: "#7A5B00", fontSize: 12, lineHeight: 18 },
  errorText: {
    fontSize: 12,
    color: "#C62828",
    fontFamily: "Outfit_400Regular",
    marginBottom: 4,
  },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 4 },
  chip: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 20,
    borderWidth: 1,
    borderColor: "#ddd",
    backgroundColor: COLORS.white,
  },
  chipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  chipText: {
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: "#555",
  },
  chipTextActive: { color: COLORS.white, fontFamily: "Outfit_500Medium" },
  participantRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginBottom: 4,
  },
  addBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 10,
    padding: 10,
  },
  participantChip: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#EEF7EE",
    borderRadius: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    marginTop: 6,
  },
  participantAddr: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Outfit_400Regular",
    color: COLORS.primary,
    marginRight: 8,
  },
  submitBtn: {
    backgroundColor: COLORS.primary,
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: "center",
    marginTop: 28,
  },
  submitText: {
    color: COLORS.white,
    fontSize: 16,
    fontFamily: "Outfit_600SemiBold",
  },
});
