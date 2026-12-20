import React, { useEffect, useMemo, useState } from "react";
import {
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useRouter } from "expo-router";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { COLORS } from "../../src/constants/colors";

const STORAGE_KEY = "split_onboarding_seen_v1";

type Step = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
};

const STEPS: Step[] = [
  {
    icon: "receipt-outline",
    title: "Create a shared expense",
    body: "Add a title, amount, asset, and deadline so everyone knows what the split is for.",
  },
  {
    icon: "people-outline",
    title: "Select participants",
    body: "Add the people who should share the cost. You can include friends or wallet addresses.",
  },
  {
    icon: "git-compare-outline",
    title: "Choose how to split",
    body: "Use Equal split for even shares, Custom split for specific amounts, or Itemized split when people owe for different items.",
  },
  {
    icon: "card-outline",
    title: "Pay individual shares",
    body: "Each participant can pay their own share from the split details. Partial payments are supported when allowed.",
  },
  {
    icon: "stats-chart-outline",
    title: "Track contributions",
    body: "See who has paid, what is still outstanding, and overall progress in real time.",
  },
  {
    icon: "alert-circle-outline",
    title: "Handle outstanding payments",
    body: "Review overdue or unpaid amounts and follow up with participants before the split is closed.",
  },
];

export default function SplitOnboardingScreen() {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [seen, setSeen] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(STORAGE_KEY).then((v) => setSeen(v === "true")).catch(() => {});
  }, []);

  const step = STEPS[index];
  const isLast = index === STEPS.length - 1;
  const progress = useMemo(() => `${index + 1} of ${STEPS.length}`, [index]);

  async function markSeen() {
    try {
      await AsyncStorage.setItem(STORAGE_KEY, "true");
      setSeen(true);
    } catch {
      // Non-blocking: onboarding should still be usable.
    }
  }

  async function handleDone() {
    await markSeen();
    router.back();
  }

  async function handleSkip() {
    await markSeen();
    router.back();
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Close onboarding">
          <Ionicons name="close" size={24} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.progress}>{progress}</Text>
        <TouchableOpacity onPress={handleSkip} accessibilityLabel="Skip onboarding">
          <Text style={styles.skip}>Skip</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>Split Payments</Text>
        <Text style={styles.heading}>A quick guide</Text>
        <Text style={styles.subheading}>
          Learn how to create shared expenses, split costs fairly, and track who has paid.
        </Text>

        <View style={styles.card}>
          <View style={styles.iconWrap}>
            <Ionicons name={step.icon} size={28} color={COLORS.primary} />
          </View>
          <Text style={styles.stepTitle}>{step.title}</Text>
          <Text style={styles.stepBody}>{step.body}</Text>
        </View>

        <View style={styles.dots}>
          {STEPS.map((_, i) => (
            <View key={i} style={[styles.dot, i === index && styles.dotActive]} />
          ))}
        </View>

        <View style={styles.tipBox}>
          <Ionicons name="information-circle-outline" size={18} color={COLORS.primary} />
          <Text style={styles.tipText}>
            Tip: You can revisit this guide anytime from the Split Payments screen.
          </Text>
        </View>
        {seen ? <Text style={styles.seenText}>You’ve seen this guide before.</Text> : null}
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          style={[styles.secondaryBtn, index === 0 && styles.disabledBtn]}
          onPress={() => setIndex((i) => Math.max(0, i - 1))}
          disabled={index === 0}
          accessibilityLabel="Previous step"
        >
          <Text style={styles.secondaryBtnText}>Back</Text>
        </TouchableOpacity>

        {isLast ? (
          <TouchableOpacity style={styles.primaryBtn} onPress={handleDone} accessibilityLabel="Finish onboarding">
            <Text style={styles.primaryBtnText}>Get started</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => setIndex((i) => Math.min(STEPS.length - 1, i + 1))}
            accessibilityLabel="Next step"
          >
            <Text style={styles.primaryBtnText}>Next</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

export const SPLIT_ONBOARDING_KEY = STORAGE_KEY;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  progress: { color: "#666", fontSize: 13, fontWeight: "600" },
  skip: { color: COLORS.primary, fontSize: 14, fontWeight: "600" },
  content: { padding: 20, paddingBottom: 12 },
  eyebrow: { color: COLORS.primary, fontWeight: "700", fontSize: 13, marginBottom: 6 },
  heading: { fontSize: 28, fontWeight: "700", color: COLORS.primary, marginBottom: 8 },
  subheading: { fontSize: 15, lineHeight: 22, color: "#555", marginBottom: 20 },
  card: {
    backgroundColor: "#F7F8FA",
    borderRadius: 16,
    padding: 24,
    minHeight: 220,
  },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    backgroundColor: "#E8EFF7",
    alignItems: "center",
    justifyContent: "center",
    marginBottom: 16,
  },
  stepTitle: { fontSize: 20, fontWeight: "700", color: COLORS.primary, marginBottom: 10 },
  stepBody: { fontSize: 15, lineHeight: 22, color: "#444" },
  dots: { flexDirection: "row", justifyContent: "center", gap: 8, marginTop: 20 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#D7DCE2" },
  dotActive: { backgroundColor: COLORS.primary, width: 20 },
  tipBox: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-start",
    marginTop: 24,
    padding: 14,
    borderRadius: 12,
    backgroundColor: "#F3F7FB",
  },
  tipText: { flex: 1, color: "#445", lineHeight: 20, fontSize: 13 },
  seenText: { marginTop: 12, color: "#777", fontSize: 12, textAlign: "center" },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 20,
    borderTopWidth: 1,
    borderTopColor: "#F0F0F0",
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: COLORS.primary,
    alignItems: "center",
  },
  secondaryBtnText: { color: COLORS.primary, fontWeight: "700" },
  primaryBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 12,
    backgroundColor: COLORS.primary,
    alignItems: "center",
  },
  primaryBtnText: { color: COLORS.white, fontWeight: "700" },
  disabledBtn: { opacity: 0.4 },
});
