import React, { useState } from "react";
import {
  View,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Modal,
  SafeAreaView,
} from "react-native";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../../../src/constants/colors";
import { CircleActivityFeed } from "../../../src/components/CircleActivityFeed";
import { CircleCommentSection } from "../../../src/components/CircleCommentSection";
import { CircleReactionButtons } from "../../../src/components/CircleReactionButtons";
import type { CircleActivity } from "../../../src/types/circleActivity";

export default function CircleActivityScreen() {
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string | string[] }>();
  const circleId = Array.isArray(id) ? id[0] : id;
  const [selectedActivity, setSelectedActivity] = useState<CircleActivity | null>(
    null
  );
  const [showActivityDetail, setShowActivityDetail] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const handleActivityPress = (activity: CircleActivity) => {
    setSelectedActivity(activity);
    setShowActivityDetail(true);
  };

  const handleRefresh = () => {
    setRefreshing(false);
  };

  if (!circleId) {
    return (
      <SafeAreaView style={styles.container} edges={["top"]}>
        <Stack.Screen options={{ headerShown: false }} />
        <View style={styles.errorContainer}>
          <Ionicons
            name="alert-circle-outline"
            size={44}
            color={COLORS.primary}
          />
          <Text style={styles.errorText}>Circle not found</Text>
        </View>
      </SafeAreaView>
    );
  }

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
        <Text style={styles.headerTitle}>Circle Activity</Text>
        <View style={styles.headerSpacer} />
      </View>

      <CircleActivityFeed
        circleId={circleId}
        onActivityPress={handleActivityPress}
        onRefresh={handleRefresh}
      />

      {/* Activity Detail Modal */}
      <Modal
        visible={showActivityDetail && selectedActivity !== null}
        transparent
        animationType="slide"
        onRequestClose={() => setShowActivityDetail(false)}
      >
        <SafeAreaView style={styles.modalContainer} edges={["top"]}>
          <View style={styles.modalHeader}>
            <TouchableOpacity
              accessibilityRole="button"
              accessibilityLabel="Close"
              onPress={() => setShowActivityDetail(false)}
              style={styles.modalCloseButton}
            >
              <Ionicons name="close-outline" size={24} color={COLORS.primary} />
            </TouchableOpacity>
            <Text style={styles.modalTitle}>Activity Details</Text>
            <View style={styles.modalHeaderSpacer} />
          </View>

          <ScrollView
            style={styles.modalContent}
            showsVerticalScrollIndicator={false}
          >
            {selectedActivity && (
              <>
                {/* Activity Info */}
                <View style={styles.activityDetailCard}>
                  <View style={styles.activityDetailHeader}>
                    <View style={styles.avatarPlaceholder}>
                      <Text style={styles.avatarText}>
                        {selectedActivity.actor_display_name
                          .charAt(0)
                          .toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.activityDetailInfo}>
                      <Text style={styles.actorName}>
                        {selectedActivity.actor_display_name}
                      </Text>
                      <Text style={styles.actorHandle}>
                        @{selectedActivity.actor_username}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.activityDescription}>
                    {selectedActivity.description}
                  </Text>
                  <Text style={styles.activityTime}>
                    {new Date(selectedActivity.created_at).toLocaleString()}
                  </Text>
                </View>

                {/* Reactions */}
                <CircleReactionButtons
                  targetId={selectedActivity.id}
                  targetType="ACTIVITY"
                  style={styles.reactionsSection}
                />

                {/* Comments Section */}
                <View style={styles.commentsSection}>
                  <CircleCommentSection activityId={selectedActivity.id} />
                </View>
              </>
            )}
          </ScrollView>
        </SafeAreaView>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: "#F7F9F8",
  },
  errorContainer: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    gap: 12,
  },
  errorText: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
  },
  header: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#F7F9F8",
    borderBottomWidth: 1,
    borderBottomColor: "#E9EEEB",
  },
  backButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
  },
  headerTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
  },
  headerSpacer: {
    width: 44,
  },
  modalContainer: {
    flex: 1,
    backgroundColor: "#F7F9F8",
  },
  modalHeader: {
    height: 56,
    paddingHorizontal: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    backgroundColor: "#F7F9F8",
    borderBottomWidth: 1,
    borderBottomColor: "#E9EEEB",
  },
  modalCloseButton: {
    width: 44,
    height: 44,
    justifyContent: "center",
  },
  modalTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 17,
  },
  modalHeaderSpacer: {
    width: 44,
  },
  modalContent: {
    flex: 1,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  activityDetailCard: {
    borderRadius: 12,
    backgroundColor: COLORS.white,
    padding: 16,
    marginBottom: 12,
    gap: 12,
    borderWidth: 1,
    borderColor: "#E9EEEB",
  },
  activityDetailHeader: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  avatarPlaceholder: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: COLORS.secondary,
    justifyContent: "center",
    alignItems: "center",
  },
  avatarText: {
    color: COLORS.white,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 14,
  },
  activityDetailInfo: {
    flex: 1,
  },
  actorName: {
    color: "#333",
    fontFamily: "Outfit_600SemiBold",
    fontSize: 14,
  },
  actorHandle: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
    marginTop: 2,
  },
  activityDescription: {
    color: "#555",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
    lineHeight: 20,
  },
  activityTime: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  reactionsSection: {
    backgroundColor: COLORS.white,
    borderRadius: 12,
    marginBottom: 12,
    borderWidth: 1,
    borderColor: "#E9EEEB",
  },
  commentsSection: {
    backgroundColor: COLORS.white,
    borderRadius: 12,
    marginBottom: 32,
    borderWidth: 1,
    borderColor: "#E9EEEB",
    overflow: "hidden",
  },
});

import { Text } from "react-native";
