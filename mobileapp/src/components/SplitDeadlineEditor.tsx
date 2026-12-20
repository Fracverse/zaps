/** Creator-only deadline editor (#1301). */
import React, { useState } from "react";
import { Alert, Text, TextInput, TouchableOpacity, View } from "react-native";
import { updateSplitDeadline } from "../services/splitService";
import { parseDeadline } from "../utils/splitDeadline";
import { recordStyles as styles } from "./SplitRecordViews";

export default function SplitDeadlineEditor({
  splitId,
  onSaved,
}: {
  splitId: string;
  onSaved: () => void;
}) {
  const [input, setInput] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function save() {
    const result = parseDeadline(input);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError("");
    setSaving(true);
    try {
      await updateSplitDeadline(splitId, result.deadline);
      setInput("");
      onSaved();
      Alert.alert(
        "Deadline updated",
        result.deadline
          ? "The new deadline was saved."
          : "The deadline was removed."
      );
    } catch (e) {
      setError(
        e instanceof Error && /HTTP 40[13]/.test(e.message)
          ? "Only the creator can change the deadline."
          : "Could not update the deadline. Please try again."
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <View style={styles.card}>
      <Text style={styles.name}>Change deadline</Text>
      <TextInput
        value={input}
        onChangeText={setInput}
        placeholder="YYYY-MM-DD (blank removes it)"
        accessibilityLabel="New deadline"
        autoCapitalize="none"
        style={styles.value}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
      <TouchableOpacity
        style={[styles.button, saving && { opacity: 0.6 }]}
        onPress={save}
        disabled={saving}
      >
        <Text style={styles.buttonText}>Save deadline</Text>
      </TouchableOpacity>
    </View>
  );
}
