import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Modal,
  Dimensions,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import {
  CircleServiceError,
  getReactionsForTarget,
  addReaction,
  removeReaction,
} from "../services/circleService";
import type { CircleReaction, ReactionType } from "../types/circleActivity";

interface CircleReactionButtonsProps {
  targetId: string;
  targetType: "ACTIVITY" | "COMMENT";
  onReactionChange?: (count: number) => void;
  style?: any;
}

const REACTION_TYPES: Array<{
  type: ReactionType;
  emoji: string;
  label: string;
  iconName: keyof typeof Ionicons.glyphMap;
}> = [
  { type: "LIKE", emoji: "👍", label: "Like", iconName: "thumbs-up-outline" },
  {
    type: "LOVE",
    emoji: "❤️",
    label: "Love",
    iconName: "heart-outline",
  },
  {
    type: "CELEBRATE",
    emoji: "🎉",
    label: "Celebrate",
    iconName: "star-outline",
  },
  {
    type: "SUPPORT",
    emoji: "🤝",
    label: "Support",
    iconName: "handshake-outline",
  },
  {
    type: "THANK_YOU",
    emoji: "🙏",
    label: "Thank You",
    iconName: "hand-left-outline",
  },
];

function ReactionBadge({
  type,
  count,
  isUserReaction,
  onPress,
  disabled,
}: {
  type: ReactionType;
  count: number;
  isUserReaction: boolean;
  onPress: () => void;
  disabled: boolean;
}) {
  const reaction = REACTION_TYPES.find((r) => r.type === type)!;

  return (
    <TouchableOpacity
      accessibilityRole="button"
      accessibilityLabel={`${reaction.label}: ${count} ${count === 1 ? "reaction" : "reactions"}`}
      accessibilityHint={isUserReaction ? "You reacted with this" : ""}
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.reactionBadge,
        isUserReaction && styles.userReactionBadge,
      ]}
      activeOpacity={disabled ? 1 : 0.6}
    >
      <Text style={styles.reactionEmoji}>{reaction.emoji}</Text>
      <Text style={[styles.reactionCount, isUserReaction && styles.userReactionCount]}>
        {count}
      </Text>
    </TouchableOpacity>
  );
}

export function CircleReactionButtons({
  targetId,
  targetType,
  onReactionChange,
  style,
}: CircleReactionButtonsProps) {
  const requestId = useRef(0);
  const [reactions, setReactions] = useState<Map<ReactionType, CircleReaction[]>>(
    new Map()
  );
  const [loading, setLoading] = useState(true);
  const [reactionCounts, setReactionCounts] = useState<Map<ReactionType, number>>(
    new Map()
  );
  const [userReactions, setUserReactions] = useState<Set<ReactionType>>(new Set());
  const [showPicker, setShowPicker] = useState(false);
  const [selectedReactionToRemove, setSelectedReactionToRemove] = useState<
    ReactionType | null
  >(null);
  const [actionInProgress, setActionInProgress] = useState(false);

  const loadReactions = useCallback(async () => {
    const currentRequestId = ++requestId.current;
    setLoading(true);

    try {
      const fetchedReactions = await getReactionsForTarget(targetId, targetType);
      if (currentRequestId !== requestId.current) return;

      // Group reactions by type
      const grouped = new Map<ReactionType, CircleReaction[]>();
      REACTION_TYPES.forEach(({ type }) => {
        grouped.set(type, []);
      });

      fetchedReactions.forEach((reaction) => {
        const list = grouped.get(reaction.reaction_type);
        if (list) {
          list.push(reaction);
        }
      });

      setReactions(grouped);

      // Calculate counts and user reactions
      const counts = new Map<ReactionType, number>();
      const userReacts = new Set<ReactionType>();

      grouped.forEach((reactionList, type) => {
        counts.set(type, reactionList.length);
        // Note: This assumes the backend provides information about current user
        // You may need to adjust this based on your authentication context
        if (
          reactionList.some((r) => {
            // Placeholder: check if reaction belongs to current user
            return false; // Update this with actual user check
          })
        ) {
          userReacts.add(type);
        }
      });

      setReactionCounts(counts);
      setUserReactions(userReacts);
    } catch (error) {
      if (currentRequestId === requestId.current) {
        console.error("Failed to load reactions:", error);
      }
    } finally {
      if (currentRequestId === requestId.current) {
        setLoading(false);
      }
    }
  }, [targetId, targetType]);

  useEffect(() => {
    void loadReactions();
    return () => {
      requestId.current += 1;
    };
  }, [loadReactions]);

  const handleReactionPress = async (reactionType: ReactionType) => {
    setActionInProgress(true);

    try {
      const isUserReaction = userReactions.has(reactionType);

      if (isUserReaction) {
        // Find and remove the reaction
        const userReactionList = reactions.get(reactionType) || [];
        const userReaction = userReactionList.find((r) => {
          // Placeholder: match current user's reaction
          return false; // Update this with actual user check
        });

        if (userReaction) {
          await removeReaction(userReaction.id);
        }
      } else {
        // Add new reaction
        await addReaction(targetId, targetType, reactionType);
      }

      // Reload reactions after action
      await loadReactions();
      onReactionChange?.(
        Array.from(reactionCounts.values()).reduce((a, b) => a + b, 0)
      );
    } catch (error) {
      console.error("Failed to process reaction:", error);
    } finally {
      setActionInProgress(false);
      setShowPicker(false);
    }
  };

  const displayReactions = Array.from(reactionCounts.entries())
    .filter(([, count]) => count > 0)
    .sort(([typeA], [typeB]) => {
      const indexA = REACTION_TYPES.findIndex((r) => r.type === typeA);
      const indexB = REACTION_TYPES.findIndex((r) => r.type === typeB);
      return indexA - indexB;
    });

  const totalReactions = Array.from(reactionCounts.values()).reduce(
    (sum, count) => sum + count,
    0
  );

  return (
    <View style={[styles.container, style]}>
      <View style={styles.reactionsRow}>
        {displayReactions.map(([type, count]) => (
          <ReactionBadge
            key={type}
            type={type}
            count={count}
            isUserReaction={userReactions.has(type)}
            onPress={() => void handleReactionPress(type)}
            disabled={actionInProgress || loading}
          />
        ))}

        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel="Add reaction"
          accessibilityHint="Open reaction picker"
          onPress={() => setShowPicker(true)}
          disabled={actionInProgress || loading}
          style={[styles.addButton, (actionInProgress || loading) && styles.addButtonDisabled]}
          activeOpacity={actionInProgress || loading ? 1 : 0.6}
        >
          <Ionicons
            name="add-circle-outline"
            size={18}
            color={actionInProgress || loading ? "#CCC" : COLORS.primary}
          />
        </TouchableOpacity>
      </View>

      {/* Reaction Picker Modal */}
      <Modal
        visible={showPicker}
        transparent
        animationType="fade"
        onRequestClose={() => setShowPicker(false)}
      >
        <TouchableOpacity
          style={styles.modalOverlay}
          activeOpacity={1}
          onPress={() => setShowPicker(false)}
        >
          <View style={styles.pickerContainer}>
            <Text style={styles.pickerTitle}>Add reaction</Text>
            <View style={styles.pickerGrid}>
              {REACTION_TYPES.map(({ type, emoji, label }) => (
                <TouchableOpacity
                  key={type}
                  accessibilityRole="button"
                  accessibilityLabel={`React with ${label}`}
                  onPress={() => void handleReactionPress(type)}
                  disabled={actionInProgress}
                  style={[
                    styles.pickerButton,
                    userReactions.has(type) && styles.pickerButtonSelected,
                  ]}
                >
                  <Text style={styles.pickerEmoji}>{emoji}</Text>
                  <Text style={styles.pickerLabel}>{label}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    paddingVertical: 8,
    paddingHorizontal: 16,
  },
  reactionsRow: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    alignItems: "center",
  },
  reactionBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 16,
    backgroundColor: "#F5F5F5",
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  userReactionBadge: {
    backgroundColor: "#E6F5E9",
    borderColor: COLORS.primary,
  },
  reactionEmoji: {
    fontSize: 16,
  },
  reactionCount: {
    color: "#666",
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  userReactionCount: {
    color: COLORS.primary,
    fontFamily: "Outfit_600SemiBold",
  },
  addButton: {
    width: 32,
    height: 32,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 16,
    backgroundColor: "#F5F5F5",
    borderWidth: 1,
    borderColor: "#E0E0E0",
  },
  addButtonDisabled: {
    backgroundColor: "#F5F5F5",
    borderColor: "#E0E0E0",
  },
  modalOverlay: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    backgroundColor: "rgba(0, 0, 0, 0.5)",
  },
  pickerContainer: {
    marginHorizontal: 20,
    paddingVertical: 16,
    paddingHorizontal: 16,
    borderRadius: 12,
    backgroundColor: COLORS.white,
    gap: 12,
  },
  pickerTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 16,
    textAlign: "center",
    marginBottom: 8,
  },
  pickerGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "center",
    gap: 12,
  },
  pickerButton: {
    width: (Dimensions.get("window").width - 80) / 3,
    aspectRatio: 1,
    justifyContent: "center",
    alignItems: "center",
    borderRadius: 12,
    backgroundColor: "#F9F9F9",
    borderWidth: 1,
    borderColor: "#E0E0E0",
    gap: 4,
  },
  pickerButtonSelected: {
    backgroundColor: "#E6F5E9",
    borderColor: COLORS.primary,
  },
  pickerEmoji: {
    fontSize: 28,
  },
  pickerLabel: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
    textAlign: "center",
  },
});
