import React from "react";
import { StyleSheet, Text, TouchableOpacity, View } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import {
  CircleAnnouncement,
  CirclePolicy,
  CircleRole,
  DEFAULT_CIRCLE_POLICY,
} from "../types/circle";
import {
  canDeleteAnnouncement,
  canEditAnnouncement,
  getRoleDisplayLabel,
} from "../utils/circlePermissions";
import { formatDate } from "../utils/formatting";

interface CircleAnnouncementCardProps {
  announcement: CircleAnnouncement;
  viewerRole: CircleRole;
  viewerUserId: string;
  policy?: CirclePolicy;
  onEdit?: (announcement: CircleAnnouncement) => void;
  onDelete?: (announcement: CircleAnnouncement) => void;
  testID?: string;
}

export function CircleAnnouncementCard({
  announcement,
  viewerRole,
  viewerUserId,
  policy = DEFAULT_CIRCLE_POLICY,
  onEdit,
  onDelete,
  testID,
}: CircleAnnouncementCardProps) {
  const allowEdit =
    Boolean(onEdit) &&
    canEditAnnouncement(viewerRole, viewerUserId, announcement, policy);
  const allowDelete =
    Boolean(onDelete) &&
    canDeleteAnnouncement(viewerRole, viewerUserId, announcement, policy);

  const publishedLabel = formatDate(announcement.publishedAt, {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
  const wasEdited = Boolean(
    announcement.updatedAt &&
      announcement.updatedAt !== announcement.publishedAt
  );

  return (
    <View
      style={[styles.card, announcement.isPinned && styles.cardPinned]}
      testID={testID ?? `announcement-card-${announcement.id}`}
      accessibilityLabel={`Announcement: ${announcement.title}`}
    >
      {/* Distinct header banner */}
      <View style={styles.bannerRow}>
        <View style={styles.badge}>
          <Ionicons name="megaphone" size={12} color="#92400E" />
          <Text style={styles.badgeText}>Announcement</Text>
        </View>

        <View style={styles.bannerRight}>
          {announcement.isPinned ? (
            <View style={styles.pinnedPill}>
              <Ionicons name="pin" size={11} color={COLORS.primary} />
              <Text style={styles.pinnedText}>Pinned</Text>
            </View>
          ) : null}

          {announcement.notificationStatus === "sent" ? (
            <View style={styles.notifiedPill}>
              <Ionicons
                name="notifications-outline"
                size={11}
                color="#15803D"
              />
              <Text style={styles.notifiedText}>Notified</Text>
            </View>
          ) : null}
        </View>
      </View>

      {/* Content */}
      <Text style={styles.title}>{announcement.title}</Text>
      <Text style={styles.body}>{announcement.body}</Text>

      {/* Author & Publication Metadata + RBAC Actions */}
      <View style={styles.footer}>
        <View style={styles.metaColumn}>
          <View style={styles.authorRow}>
            <Text style={styles.authorName}>
              {announcement.author.displayName}
            </Text>
            <View style={styles.roleBadge}>
              <Text style={styles.roleBadgeText}>
                {getRoleDisplayLabel(announcement.author.role)}
              </Text>
            </View>
          </View>
          <Text style={styles.dateText}>
            Published {publishedLabel}
            {wasEdited ? " · Edited" : ""}
          </Text>
        </View>

        {allowEdit || allowDelete ? (
          <View style={styles.actionsRow}>
            {allowEdit ? (
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={() => onEdit?.(announcement)}
                accessibilityRole="button"
                accessibilityLabel={`Edit announcement ${announcement.title}`}
                testID={`edit-announcement-${announcement.id}`}
              >
                <Ionicons
                  name="create-outline"
                  size={16}
                  color={COLORS.primary}
                />
                <Text style={styles.editText}>Edit</Text>
              </TouchableOpacity>
            ) : null}
            {allowDelete ? (
              <TouchableOpacity
                style={[styles.actionBtn, styles.deleteBtn]}
                onPress={() => onDelete?.(announcement)}
                accessibilityRole="button"
                accessibilityLabel={`Remove announcement ${announcement.title}`}
                testID={`delete-announcement-${announcement.id}`}
              >
                <Ionicons name="trash-outline" size={16} color="#DC2626" />
                <Text style={styles.deleteText}>Remove</Text>
              </TouchableOpacity>
            ) : null}
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: "#FFFBEB",
    borderRadius: 16,
    padding: 16,
    borderWidth: 1,
    borderColor: "#FCD34D",
    borderLeftWidth: 5,
    borderLeftColor: "#D97706",
    gap: 10,
  },
  cardPinned: {
    backgroundColor: "#FEF9C3",
    borderColor: "#F59E0B",
  },
  bannerRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  badge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    backgroundColor: "#FEF3C7",
    borderRadius: 100,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderWidth: 1,
    borderColor: "#F59E0B",
  },
  badgeText: {
    fontSize: 11,
    fontFamily: "Outfit_700Bold",
    color: "#92400E",
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  bannerRight: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  pinnedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "#E6F4F1",
    borderRadius: 100,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  pinnedText: {
    fontSize: 11,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  notifiedPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    backgroundColor: "#DCFCE7",
    borderRadius: 100,
    paddingHorizontal: 8,
    paddingVertical: 3,
  },
  notifiedText: {
    fontSize: 11,
    fontFamily: "Outfit_600SemiBold",
    color: "#15803D",
  },
  title: {
    fontSize: 16,
    fontFamily: "Outfit_700Bold",
    color: "#78350F",
  },
  body: {
    fontSize: 14,
    fontFamily: "Outfit_400Regular",
    color: "#451A03",
    lineHeight: 20,
  },
  footer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderTopWidth: 1,
    borderTopColor: "#FDE68A",
    paddingTop: 10,
    gap: 8,
    flexWrap: "wrap",
  },
  metaColumn: {
    gap: 3,
    flexShrink: 1,
  },
  authorRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  authorName: {
    fontSize: 13,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.darkGray,
  },
  roleBadge: {
    backgroundColor: COLORS.primary,
    borderRadius: 100,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  roleBadgeText: {
    fontSize: 10,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.secondary,
    textTransform: "uppercase",
  },
  dateText: {
    fontSize: 12,
    fontFamily: "Outfit_400Regular",
    color: "#92400E",
  },
  actionsRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  actionBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 100,
    backgroundColor: COLORS.white,
    borderWidth: 1,
    borderColor: "#E5E7EB",
  },
  deleteBtn: {
    borderColor: "#FECACA",
    backgroundColor: "#FEF2F2",
  },
  editText: {
    fontSize: 12,
    fontFamily: "Outfit_600SemiBold",
    color: COLORS.primary,
  },
  deleteText: {
    fontSize: 12,
    fontFamily: "Outfit_600SemiBold",
    color: "#DC2626",
  },
});
