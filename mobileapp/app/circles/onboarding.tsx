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
import { Stack, useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import {
  getCircleOnboardingStatus,
  setCircleOnboardingStatus,
  type CircleOnboardingStatus,
} from "../../src/services/circleOnboarding";

type Step = {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  body: string;
};

const STEPS: Step[] = [
  {
    icon: "people-outline",
    title: "What is a circle?",
    body: "A Zaps Circle is a group that saves or pools money together for a shared goal, such as a trip, a bill or an emergency fund.",
  },
  {
    icon: "add-circle-outline",
    title: "Create a circle",
    body: "Name your circle, set its goal, choose how often members contribute, and decide whether it is public or private.",
  },
  {
    icon: "mail-outline",
    title: "Invitations",
    body: "Invite people by link or from your contacts. Invitations can expire, and you can accept or decline them from your inbox.",
  },
  {
    icon: "wallet-outline",
    title: "Contributions",
    body: "Members send their share on schedule. Each contribution is recorded in the circle's activity so everyone can see progress.",
  },
  {
    icon: "flag-outline",
    title: "Savings goals",
    body: "Set a target for the circle and track how close the group is. Goals are marked complete when the target is reached.",
  },
  {
    icon: "send-outline",
    title: "Payouts",
    body: "When a payout is requested, the circle's approvers review it before any funds are sent. Payout history is kept for every member.",
  },
];

export default function CircleOnboardingScreen() {
  const router = useRouter();
  const [index, setIndex] = useState(0);
  const [previousStatus, setPreviousStatus] =
    useState<CircleOnboardingStatus | null>(null);

  useEffect(() => {
    let active = true;
    void getCircleOnboardingStatus().then((status) => {
      if (active) setPreviousStatus(status);
    });
    return () => {
      active = false;
    };
  }, []);

  const step = STEPS[index];
  const isLast = index === STEPS.length - 1;
  const progress = useMemo(() => `${index + 1} of ${STEPS.length}`, [index]);

  async function finish(status: CircleOnboardingStatus) {
    await setCircleOnboardingStatus(status);
    router.back();
  }

  return (
    <SafeAreaView style={styles.container} edges={["top", "bottom"]}>
      <Stack.Screen options={{ headerShown: false }} />
      <View style={styles.topBar}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Close circles guide"
          onPress={() => router.back()}
        >
          <Ionicons name="close" size={24} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.progress}>{progress}</Text>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Skip circles guide"
          onPress={() => void finish("skipped")}
        >
          <Text style={styles.skip}>Skip</Text>
        </TouchableOpacity>
      </View>

      <ScrollView contentContainerStyle={styles.content}>
        <Text style={styles.eyebrow}>Zaps Circles</Text>
        <Text style={styles.heading}>A quick guide</Text>
        <Text style={styles.subheading}>
          Learn how circles work before you create or join one. You can skip
          this at any time.
        </Text>

        <View style={styles.card} accessibilityRole="text">
          <View style={styles.iconWrap}>
            <Ionicons name={step.icon} size={28} color={COLORS.primary} />
          </View>
          <Text style={styles.stepTitle}>{step.title}</Text>
          <Text style={styles.stepBody}>{step.body}</Text>
        </View>

        <View style={styles.dots}>
          {STEPS.map((_, i) => (
            <View
              key={i}
              style={[styles.dot, i === index && styles.dotActive]}
            />
          ))}
        </View>

        <View style={styles.tipBox}>
          <Ionicons
            name="information-circle-outline"
            size={18}
            color={COLORS.primary}
          />
          <Text style={styles.tipText}>
            You can open this guide again any time from Settings or Help &
            Support.
          </Text>
        </View>
        {previousStatus ? (
          <Text style={styles.seenText}>
            You&apos;ve been through this guide before.
          </Text>
        ) : null}
      </ScrollView>

      <View style={styles.footer}>
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Previous step"
          style={[styles.secondaryBtn, index === 0 && styles.disabledBtn]}
          onPress={() => setIndex((i) => Math.max(0, i - 1))}
          disabled={index === 0}
        >
          <Text style={styles.secondaryBtnText}>Back</Text>
        </TouchableOpacity>

        {isLast ? (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Finish circles guide"
            style={styles.primaryBtn}
            onPress={() => void finish("completed")}
          >
            <Text style={styles.primaryBtnText}>Get started</Text>
          </TouchableOpacity>
        ) : (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Next step"
            style={styles.primaryBtn}
            onPress={() => setIndex((i) => Math.min(STEPS.length - 1, i + 1))}
          >
            <Text style={styles.primaryBtnText}>Next</Text>
          </TouchableOpacity>
        )}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  topBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 20,
    paddingVertical: 12,
  },
  progress: { color: "#666", fontSize: 13 },
  skip: { color: COLORS.primary, fontWeight: "600" },
  content: { padding: 20, paddingBottom: 40 },
  eyebrow: {
    color: "#666",
    fontSize: 13,
    textTransform: "uppercase",
    letterSpacing: 1,
  },
  heading: {
    fontSize: 26,
    fontWeight: "700",
    color: COLORS.primary,
    marginTop: 4,
  },
  subheading: { fontSize: 15, color: "#555", marginTop: 8, lineHeight: 22 },
  card: {
    marginTop: 24,
    padding: 20,
    borderRadius: 16,
    backgroundColor: "#F4F7F7",
    gap: 10,
  },
  iconWrap: {
    width: 52,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: COLORS.white,
  },
  stepTitle: { fontSize: 18, fontWeight: "700", color: COLORS.primary },
  stepBody: { fontSize: 15, color: "#333", lineHeight: 22 },
  dots: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
    marginTop: 20,
  },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: "#CCD6D6" },
  dotActive: { backgroundColor: COLORS.primary, width: 18 },
  tipBox: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
    marginTop: 24,
    padding: 12,
    borderRadius: 10,
    backgroundColor: "#EEF5F5",
  },
  tipText: { flex: 1, color: "#333", fontSize: 13, lineHeight: 18 },
  seenText: { marginTop: 16, color: "#666", fontSize: 13, textAlign: "center" },
  footer: {
    flexDirection: "row",
    gap: 12,
    padding: 20,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: "#DDD",
  },
  secondaryBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center",
    borderWidth: 1,
    borderColor: COLORS.primary,
  },
  secondaryBtnText: { color: COLORS.primary, fontWeight: "600" },
  disabledBtn: { opacity: 0.4 },
  primaryBtn: {
    flex: 1,
    paddingVertical: 14,
    borderRadius: 10,
    alignItems: "center",
    backgroundColor: COLORS.primary,
  },
  primaryBtnText: { color: COLORS.white, fontWeight: "600" },
});
