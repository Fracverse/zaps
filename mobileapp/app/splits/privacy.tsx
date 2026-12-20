import React, { useEffect, useState } from "react";
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { Ionicons } from "@expo/vector-icons";
import { useLocalSearchParams, useRouter } from "expo-router";
import { COLORS } from "../../src/constants/colors";
import {
  fetchSplitById,
  updateSplitPrivacy,
  type SplitPrivacyMode,
} from "../../src/services/splitService";

const OPTIONS: { label: string; value: SplitPrivacyMode; hint: string }[] = [
  { label: "Participants only", value: "participants_only", hint: "Only invited participants can view split details." },
  { label: "Creator & participants", value: "creator_and_participant", hint: "Creator and participants can view split details." },
  { label: "Shareable summary", value: "shareable_summary", hint: "Allows a shareable summary without sensitive financial information." },
];

export default function SplitPrivacySettingsScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [selected, setSelected] = useState<SplitPrivacyMode>("participants_only");
  const [canEdit, setCanEdit] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) {
      setError("Missing split ID.");
      setLoading(false);
      return;
    }
    fetchSplitById(id)
      .then((split) => {
        const mode = (split.privacy_mode as SplitPrivacyMode) || "participants_only";
        setSelected(mode);
        // Only creator can update; backend also enforces this.
        setCanEdit(Boolean((split as any).is_creator));
      })
      .catch(() => setError("Could not load privacy settings."))
      .finally(() => setLoading(false));
  }, [id]);

  async function handleSave() {
    if (!id) return;
    setSaving(true);
    try {
      await updateSplitPrivacy(id, selected);
      Alert.alert("Saved", "Privacy settings updated.");
      router.back();
    } catch {
      Alert.alert("Error", "Could not update privacy settings. Make sure you are the split creator.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.topBar}>
        <TouchableOpacity onPress={() => router.back()} accessibilityLabel="Go back">
          <Ionicons name="arrow-back" size={24} color={COLORS.primary} />
        </TouchableOpacity>
        <Text style={styles.heading}>Privacy Settings</Text>
        <View style={{ width: 24 }} />
      </View>

      {loading ? (
        <View style={styles.center}><ActivityIndicator color={COLORS.primary} /></View>
      ) : error ? (
        <View style={styles.center}>
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity style={styles.retryBtn} onPress={() => router.replace({ pathname: "/splits/privacy", params: { id } })}>
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <ScrollView contentContainerStyle={styles.content}>
          <Text style={styles.subheading}>
            Control who can view this split. Shareable summaries never include participant addresses or per-person amounts.
          </Text>

          {OPTIONS.map((opt) => (
            <TouchableOpacity
              key={opt.value}
              style={[styles.option, selected === opt.value && styles.optionActive]}
              onPress={() => canEdit && setSelected(opt.value)}
              disabled={!canEdit}
              accessibilityRole="radio"
              accessibilityState={{ selected: selected === opt.value, disabled: !canEdit }}
            >
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionLabel, selected === opt.value && styles.optionLabelActive]}>{opt.label}</Text>
                <Text style={styles.optionHint}>{opt.hint}</Text>
              </View>
              {selected === opt.value ? <Ionicons name="checkmark-circle" size={22} color={COLORS.primary} /> : null}
            </TouchableOpacity>
          ))}

          {!canEdit ? (
            <Text style={styles.notice}>Only the split creator can change privacy settings.</Text>
          ) : null}

          <TouchableOpacity
            style={[styles.saveBtn, (!canEdit || saving) && styles.saveBtnDisabled]}
            onPress={handleSave}
            disabled={!canEdit || saving}
            accessibilityLabel="Save privacy settings"
          >
            {saving ? <ActivityIndicator color={COLORS.white} /> : <Text style={styles.saveBtnText}>Save</Text>}
          </TouchableOpacity>
        </ScrollView>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: COLORS.white },
  topBar: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", paddingHorizontal: 20, paddingVertical: 12 },
  heading: { fontSize: 18, fontWeight: "700", color: COLORS.primary },
  content: { padding: 20, gap: 12 },
  subheading: { fontSize: 14, color: "#555", lineHeight: 20, marginBottom: 8 },
  option: { borderWidth: 1, borderColor: "#E2E6EA", borderRadius: 12, padding: 14, flexDirection: "row", gap: 10, alignItems: "center" },
  optionActive: { borderColor: COLORS.primary, backgroundColor: "#F3F7FB" },
  optionLabel: { fontSize: 15, fontWeight: "600", color: COLORS.darkGray },
  optionLabelActive: { color: COLORS.primary },
  optionHint: { fontSize: 12, color: "#666", marginTop: 3, lineHeight: 18 },
  notice: { fontSize: 12, color: "#777", marginTop: 4 },
  saveBtn: { marginTop: 16, backgroundColor: COLORS.primary, paddingVertical: 14, borderRadius: 12, alignItems: "center" },
  saveBtnDisabled: { opacity: 0.5 },
  saveBtnText: { color: COLORS.white, fontWeight: "700", fontSize: 15 },
  center: { flex: 1, alignItems: "center", justifyContent: "center", padding: 24 },
  errorText: { color: "#B54708", textAlign: "center", marginBottom: 12 },
  retryBtn: { paddingHorizontal: 16, paddingVertical: 10, borderRadius: 8, borderWidth: 1, borderColor: COLORS.primary },
  retryText: { color: COLORS.primary, fontWeight: "600" },
});
