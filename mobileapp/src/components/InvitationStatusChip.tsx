import React from "react";
import { StyleSheet, Text, View } from "react-native";
import type { InvitationStatus } from "../types/circleInvitation";
import { invitationStatusMeta } from "../utils/circleInvitations";

export function InvitationStatusChip({ status }: { status: InvitationStatus }) {
  const meta = invitationStatusMeta(status);
  return (
    <View
      style={[styles.chip, { backgroundColor: meta.background }]}
      accessibilityLabel={`Invitation ${meta.label.toLowerCase()}`}
    >
      <Text style={[styles.text, { color: meta.color }]}>{meta.label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: {
    alignSelf: "flex-start",
    paddingHorizontal: 10,
    paddingVertical: 3,
    borderRadius: 999,
  },
  text: { fontSize: 12, fontWeight: "700" },
});
