import React, { useEffect, useState } from "react";
import {
  ActivityIndicator,
  KeyboardAvoidingView,
  Modal,
  Platform,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import {
  CircleAnnouncement,
  CreateAnnouncementInput,
} from "../types/circle";

interface AnnouncementComposerModalProps {
  visible: boolean;
  /** When provided, the modal operates in edit mode for this announcement. */
  editingAnnouncement?: CircleAnnouncement | null;
  submitting?: boolean;
  error?: string | null;
  circleNotificationsEnabled?: boolean;
  onSubmit: (input: CreateAnnouncementInput) => Promise<void> | void;
  onClose: () => void;
}

export function AnnouncementComposerModal({
  visible,
  editingAnnouncement = null,
  submitting = false,
  error = null,
  circleNotificationsEnabled = true,
  onSubmit,
  onClose,
}: AnnouncementComposerModalProps) {
  const isEditing = Boolean(editingAnnouncement);
  const [title, setTitle] = useState("");
  const [body, setBody] = useState("");
  const [isPinned, setIsPinned] = useState(false);
  const [notifyMembers, setNotifyMembers] = useState(true);
  const [validationError, setValidationError] = useState<string | null>(null);

  useEffect(() => {
    if (!visible) return;
    setValidationError(null);
    if (editingAnnouncement) {
      setTitle(editingAnnouncement.title);
      setBody(editingAnnouncement.body);
      setIsPinned(Boolean(editingAnnouncement.isPinned));
      setNotifyMembers(false);
    } else {
      setTitle("");
      setBody("");
      setIsPinned(false);
      setNotifyMembers(circleNotificationsEnabled);
    }
  }, [visible, editingAnnouncement, circleNotificationsEnabled]);

  const handleSubmit = async () => {
    const trimmedTitle = title.trim();
    const trimmedBody = body.trim();
    if (!trimmedTitle) {
      setValidationError("Please enter an announcement title.");
      return;
    }
    if (!trimmedBody) {
      setValidationError("Please enter an announcement message.");
      return;
    }

    setValidationError(null);
    await onSubmit({
      title: trimmedTitle,
      body: trimmedBody,
      isPinned,
      notifyMembers: isEditing ? false : notifyMembers,
    });
  };

  const displayedError = validationError || error;

  return (
    <Modal
      visible={visible}
      transparent
      animationType="slide"
      onRequestClose={onClose}
    >
      <KeyboardAvoidingView
        style={styles.backdrop}
        behavior={Platform.OS === "ios" ? "padding" : undefined}
      >
        <TouchableOpacity
          style={styles.backdropOverlay}
          onPress={onClose}
          accessibilityLabel="Close announcement composer"
        />
        <View style={styles.sheet}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <View style={styles.headerTitleGroup}>
              <Ionicons name="megaphone" size={20} color="#D97706" />
              <Text style={styles.headerTitle}>
                {isEditing ? "Edit Announcement" : "New Announcement"}
              </Text>
            </View>
            <TouchableOpacity
              onPress={onClose}
              style={styles.closeBtn}
              accessibilityRole="button"
              accessibilityLabel="Cancel"
            >
              <Ionicons name="close" size={22} color={COLORS.darkGray} />
            </TouchableOpacity>
          </View>

          <ScrollView
            showsVerticalScrollIndicator={false}
            contentContainerStyle={styles.form}
          >
            <Text style={styles.label}>Title</Text>
            <TextInput
              style={styles.input}
              placeholder="e.g. Monthly contribution deadline extended"
              placeholderTextColor="#9CA3AF"
              value={title}
              onChangeText={setTitle}
              maxLength={120}
              accessibilityLabel="Announcement title"
              testID="announcement-title-input"
            />

            <Text style={styles.label}>Message</Text>
            <TextInput
              style={[styles.input, styles.textArea]}
              placeholder="Share important updates with circle members…"
              placeholderTextColor="#9CA3AF"
              value={body}
              onChangeText={setBody}
              multiline
              numberOfLines={4}
              textAlignVertical="top"
              maxLength={1000}
              accessibilityLabel="Announcement message"
              testID="announcement-body-input"
            />

            <View style={styles.switchRow}>
              <View style={styles.switchCopy}>
                <Text style={styles.switchLabel}>Pin announcement</Text>
                <Text style={styles.switchHint}>
                  Keep this announcement highlighted at the top.
                </Text>
              </View>
              <Switch
                value={isPinned}
                onValueChange={setIsPinned}
                trackColor={{ false: "#E5E7EB", true: COLORS.primary }}
                thumbColor={COLORS.white}
                accessibilityLabel="Pin announcement"
              />
            </View>

            {!isEditing ? (
              <View style={styles.switchRow}>
                <View style={styles.switchCopy}>
                  <Text style={styles.switchLabel}>Notify circle members</Text>
                  <Text style={styles.switchHint}>
                    {circleNotificationsEnabled
                      ? "Respects each member's notification preferences."
                      : "Circle announcement notifications are currently muted."}
                  </Text>
                </View>
                <Switch
                  value={notifyMembers}
                  onValueChange={setNotifyMembers}
                  trackColor={{ false: "#E5E7EB", true: COLORS.primary }}
                  thumbColor={COLORS.white}
                  accessibilityLabel="Notify circle members"
                  testID="announcement-notify-switch"
                />
              </View>
            ) : null}

            {displayedError ? (
              <View style={styles.errorBox}>
                <Ionicons name="alert-circle" size={16} color="#DC2626" />
                <Text style={styles.errorText}>{displayedError}</Text>
              </View>
            ) : null}
          </ScrollView>

          <View style={styles.footer}>
            <TouchableOpacity
              style={styles.cancelBtn}
              onPress={onClose}
              disabled={submitting}
              accessibilityRole="button"
            >
              <Text style={styles.cancelBtnText}>Cancel</Text>
            </TouchableOpacity>
            <TouchableOpacity
              style={[styles.submitBtn, submitting && styles.submitDisabled]}
              onPress={() => void handleSubmit()}
              disabled={submitting}
              accessibilityRole="button"
              testID="announcement-submit-button"
            >
              {submitting ? (
                <ActivityIndicator size="small" color={COLORS.secondary} />
              ) : (
                <Text style={styles.submitBtnText}>
                  {isEditing ? "Save Changes" : "Publish"}
                </Text>
              )}
            </TouchableOpacity>
          </View>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: "flex-end",
  },
  backdropOverlay: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: "rgba(0, 0, 0, 0.45)",
  },
  sheet: {
    backgroundColor: COLORS.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: "88%",
    paddingBottom: Platform.OS === "ios" ? 36 : 20,
  },
  handle: {
    width: 40,
    height: 4,
    borderRadius: 2,
    backgroundColor: "#E5E7EB",
    alignSelf: "center",
    marginTop: 12,
    marginBottom: 8,
  },
  headerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: "#F3F4F6",
  },
  headerTitleGroup: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  headerTitle: {
    fontSize: 18,
    fontFamily: "Outfit_700Bold",
    color: COLORS.black,
  },
  closeBtn: {
    padding: 4,
  },
  form: {
    paddingHorizontal: 20,
    paddingTop: 14,
    paddingBottom: 12,
    gap: 10,
  },
  label: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
    marginTop: 4,
  },
  input: {
    borderWidth: 1.5,
    borderColor: "#E5E7EB",
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 11,
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: COLORS.black,
    backgroundColor: "#FAFAFA",
  },
  textArea: {
    minHeight: 110,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingVertical: 10,
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
  },
  switchCopy: {
    flex: 1,
    gap: 2,
  },
  switchLabel: {
    fontSize: 14,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.black,
  },
  switchHint: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#6B7280",
  },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    backgroundColor: "#FEF2F2",
    borderRadius: 10,
    padding: 10,
    borderWidth: 1,
    borderColor: "#FECACA",
  },
  errorText: {
    flex: 1,
    fontSize: 13,
    fontFamily: "Outfit_500Medium",
    color: "#DC2626",
  },
  footer: {
    flexDirection: "row",
    gap: 12,
    paddingHorizontal: 20,
    paddingTop: 12,
    borderTopWidth: 1,
    borderTopColor: "#F3F4F6",
  },
  cancelBtn: {
    flex: 1,
    borderRadius: 100,
    borderWidth: 1.5,
    borderColor: "#E5E7EB",
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelBtnText: {
    fontSize: 15,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
  },
  submitBtn: {
    flex: 1.5,
    borderRadius: 100,
    backgroundColor: COLORS.primary,
    paddingVertical: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  submitDisabled: {
    opacity: 0.7,
  },
  submitBtnText: {
    fontSize: 15,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
  },
});
