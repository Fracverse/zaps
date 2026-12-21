import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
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
  fetchCirclePreview,
  updateCircleSettings,
} from "../../../src/services/circleService";
import type { CircleVisibility } from "../../../src/types/circle";
import { circleErrorMessage } from "../../../src/utils/circleErrors";

export default function CircleSettingsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;

  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [authorized, setAuthorized] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState("");

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [profileImageUrl, setProfileImageUrl] = useState("");
  const [category, setCategory] = useState("General");
  const [visibility, setVisibility] = useState<CircleVisibility>("PUBLIC");
  const [memberLimit, setMemberLimit] = useState("");
  const [membershipRestrictions, setMembershipRestrictions] = useState("");
  const [contributionAmount, setContributionAmount] = useState("100");
  const [contributionFrequency, setContributionFrequency] = useState<
    "DAILY" | "WEEKLY" | "MONTHLY"
  >("WEEKLY");
  const [contributionRules, setContributionRules] = useState("");

  useEffect(() => {
    let active = true;
    async function load() {
      if (!circleId) {
        setLoading(false);
        setError("Circle identifier is missing.");
        return;
      }
      try {
        const details = await fetchCirclePreview(circleId);
        if (!active) return;
        setAuthorized(details.role === "ADMIN");
        setName(details.name);
        setDescription(details.description);
        setProfileImageUrl(details.profile_image_url ?? "");
        setCategory(details.category ?? "General");
        setVisibility(details.visibility);
        setMemberLimit(
          details.member_limit !== null ? String(details.member_limit) : ""
        );
        setMembershipRestrictions(details.membership_restrictions);
        setContributionAmount(details.contribution_amount);
        setContributionFrequency(details.contribution_frequency);
        setContributionRules(details.contribution_rules);
      } catch (err) {
        if (active) {
          setError(
            circleErrorMessage(err, "circle settings")
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [circleId]);

  const handleSave = async () => {
    if (!circleId || !authorized) {
      setError("Only circle administrators can modify settings.");
      return;
    }
    setSaving(true);
    setError("");
    setSuccess("");
    try {
      const parsedLimit = memberLimit.trim()
        ? Number.parseInt(memberLimit.trim(), 10)
        : null;
      if (parsedLimit !== null && (!Number.isInteger(parsedLimit) || parsedLimit <= 0)) {
        throw new Error("Member limit must be a positive integer.");
      }

      await updateCircleSettings(circleId, {
        name: name.trim(),
        description: description.trim(),
        profile_image_url: profileImageUrl.trim() || null,
        category: category.trim() || "General",
        visibility,
        member_limit: parsedLimit,
        membership_restrictions: membershipRestrictions.trim(),
        contribution_amount: contributionAmount.trim(),
        contribution_frequency: contributionFrequency,
        contribution_rules: contributionRules.trim(),
      });
      setSuccess("Circle settings updated and recorded in the activity feed.");
    } catch (err) {
      setError(
        circleErrorMessage(err, "circle settings")
      );
    } finally {
      setSaving(false);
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
          style={styles.backButton}
        >
          <Ionicons name="arrow-back" size={22} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.headerTitle}>Circle Settings</Text>
        <View style={styles.spacer} />
      </View>

      {loading ? (
        <View style={styles.center}>
          <ActivityIndicator size="large" color={COLORS.primary} />
        </View>
      ) : !authorized ? (
        <View style={styles.center} accessibilityRole="alert">
          <Text style={styles.errorText}>
            Unauthorized: Only circle administrators can modify settings.
          </Text>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          {error ? (
            <View accessibilityRole="alert" style={styles.alertBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}
          {success ? (
            <View style={styles.successBox}>
              <Text style={styles.successText}>{success}</Text>
            </View>
          ) : null}

          <Field label="Circle Name" value={name} onChangeText={setName} />
          <Field
            label="Description"
            value={description}
            onChangeText={setDescription}
            multiline
          />
          <Field
            label="Profile Image URL"
            value={profileImageUrl}
            onChangeText={setProfileImageUrl}
          />
          <Field
            label="Category"
            value={category}
            onChangeText={setCategory}
          />
          <View style={styles.field}>
            <Text style={styles.label}>Visibility</Text>
            <View style={styles.row}>
              {(["PUBLIC", "PRIVATE"] as const).map((option) => (
                <TouchableOpacity
                  key={option}
                  accessibilityRole="button"
                  onPress={() => setVisibility(option)}
                  style={[
                    styles.chip,
                    visibility === option && styles.chipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      visibility === option && styles.chipTextActive,
                    ]}
                  >
                    {option}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          <Field
            label="Member Limit"
            value={memberLimit}
            onChangeText={setMemberLimit}
            keyboardType="numeric"
          />
          <Field
            label="Membership Restrictions"
            value={membershipRestrictions}
            onChangeText={setMembershipRestrictions}
          />
          <Field
            label="Contribution Amount"
            value={contributionAmount}
            onChangeText={setContributionAmount}
            keyboardType="numeric"
          />
          <View style={styles.field}>
            <Text style={styles.label}>Contribution Frequency</Text>
            <View style={styles.row}>
              {(["DAILY", "WEEKLY", "MONTHLY"] as const).map((freq) => (
                <TouchableOpacity
                  key={freq}
                  accessibilityRole="button"
                  onPress={() => setContributionFrequency(freq)}
                  style={[
                    styles.chip,
                    contributionFrequency === freq && styles.chipActive,
                  ]}
                >
                  <Text
                    style={[
                      styles.chipText,
                      contributionFrequency === freq && styles.chipTextActive,
                    ]}
                  >
                    {freq}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          <Field
            label="Contribution Rules"
            value={contributionRules}
            onChangeText={setContributionRules}
            multiline
          />

          <Button
            title="Save Settings"
            onPress={() => void handleSave()}
            loading={saving}
          />
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

function Field({
  label,
  value,
  onChangeText,
  multiline,
  keyboardType,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  multiline?: boolean;
  keyboardType?: "default" | "numeric";
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}</Text>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChangeText}
        multiline={multiline}
        keyboardType={keyboardType}
        style={[styles.input, multiline && styles.multiline]}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: "#F9FAFB" },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 16,
    paddingVertical: 12,
    backgroundColor: "#FFFFFF",
    borderBottomWidth: 1,
    borderBottomColor: "#E5E7EB",
  },
  backButton: { padding: 6 },
  spacer: { width: 34 },
  headerTitle: { fontSize: 18, fontWeight: "700", color: "#111827" },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  content: { padding: 16, gap: 12 },
  field: { gap: 6 },
  label: { fontSize: 13, fontWeight: "600", color: "#374151" },
  input: {
    backgroundColor: "#FFFFFF",
    borderWidth: 1,
    borderColor: "#D1D5DB",
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    color: "#111827",
  },
  multiline: { minHeight: 72, textAlignVertical: "top" },
  row: { flexDirection: "row", gap: 8 },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#D1D5DB",
    backgroundColor: "#FFFFFF",
  },
  chipActive: {
    backgroundColor: COLORS.primary,
    borderColor: COLORS.primary,
  },
  chipText: { fontSize: 13, fontWeight: "600", color: "#374151" },
  chipTextActive: { color: "#FFFFFF" },
  alertBox: { backgroundColor: "#FEF2F2", padding: 12, borderRadius: 10 },
  errorText: { color: "#B42318", fontSize: 14, fontWeight: "500" },
  successBox: { backgroundColor: "#ECFDF5", padding: 12, borderRadius: 10 },
  successText: { color: "#14804A", fontSize: 14, fontWeight: "500" },
});
