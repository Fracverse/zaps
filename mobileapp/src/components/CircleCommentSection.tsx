import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  FlatList,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  View,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { COLORS } from "../constants/colors";
import {
  CircleServiceError,
  fetchActivityComments,
  addCircleComment,
  updateCircleComment,
  deleteCircleComment,
} from "../services/circleService";
import type { CircleComment } from "../types/circleActivity";

interface CircleCommentSectionProps {
  activityId: string;
  onCommentAdded?: () => void;
}

function CommentItem({
  comment,
  onEdit,
  onDelete,
}: {
  comment: CircleComment;
  onEdit?: () => void;
  onDelete?: () => void;
}) {
  const timeAgo = getTimeAgo(new Date(comment.created_at));
  const isEdited = comment.updated_at && comment.updated_at !== comment.created_at;

  return (
    <View style={styles.commentItem}>
      <View style={styles.commentHeader}>
        <View style={styles.commentAuthor}>
          <View style={styles.avatarPlaceholder}>
            <Text style={styles.avatarText}>
              {comment.author_display_name.charAt(0).toUpperCase()}
            </Text>
          </View>
          <View style={styles.authorInfo}>
            <Text style={styles.authorName}>{comment.author_display_name}</Text>
            <Text style={styles.authorHandle}>@{comment.author_username}</Text>
          </View>
        </View>
        {(comment.can_edit || comment.can_delete) && (
          <View style={styles.commentActions}>
            {comment.can_edit && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Edit comment"
                onPress={onEdit}
                style={styles.actionButton}
              >
                <Ionicons
                  name="pencil-outline"
                  size={16}
                  color={COLORS.primary}
                />
              </TouchableOpacity>
            )}
            {comment.can_delete && (
              <TouchableOpacity
                accessibilityRole="button"
                accessibilityLabel="Delete comment"
                onPress={onDelete}
                style={styles.actionButton}
              >
                <Ionicons name="trash-outline" size={16} color="#B42318" />
              </TouchableOpacity>
            )}
          </View>
        )}
      </View>

      <Text style={styles.commentContent}>{comment.content}</Text>

      <View style={styles.commentFooter}>
        <Text style={styles.timestamp}>{timeAgo}</Text>
        {isEdited && <Text style={styles.editedLabel}>edited</Text>}
        {comment.reaction_count > 0 && (
          <View style={styles.reactionBadge}>
            <Ionicons
              name="heart-outline"
              size={12}
              color={COLORS.primary}
              accessibilityHidden={true}
            />
            <Text style={styles.reactionCount}>{comment.reaction_count}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

export function CircleCommentSection({
  activityId,
  onCommentAdded,
}: CircleCommentSectionProps) {
  const requestId = useRef(0);
  const [comments, setComments] = useState<CircleComment[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [newComment, setNewComment] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingContent, setEditingContent] = useState("");
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadComments = useCallback(async () => {
    const currentRequestId = ++requestId.current;
    setLoading(true);
    setError("");

    try {
      const fetchedComments = await fetchActivityComments(activityId);
      if (currentRequestId === requestId.current) {
        setComments(fetchedComments);
      }
    } catch (loadError) {
      if (currentRequestId !== requestId.current) return;
      setError(
        loadError instanceof CircleServiceError
          ? loadError.message
          : loadError instanceof Error
            ? loadError.message
            : "Unable to load comments"
      );
    } finally {
      if (currentRequestId === requestId.current) {
        setLoading(false);
      }
    }
  }, [activityId]);

  useEffect(() => {
    void loadComments();
    return () => {
      requestId.current += 1;
    };
  }, [loadComments]);

  const handleAddComment = async () => {
    if (!newComment.trim()) {
      setSubmitError("Comment cannot be empty");
      return;
    }

    setSubmitting(true);
    setSubmitError("");

    try {
      const comment = await addCircleComment(activityId, newComment);
      setComments((prev) => [comment, ...prev]);
      setNewComment("");
      onCommentAdded?.();
    } catch (error) {
      setSubmitError(
        error instanceof CircleServiceError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Failed to add comment"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleEditComment = async (commentId: string) => {
    if (!editingContent.trim()) {
      setSubmitError("Comment cannot be empty");
      return;
    }

    setSubmitting(true);
    setSubmitError("");

    try {
      const updatedComment = await updateCircleComment(
        commentId,
        editingContent
      );
      setComments((prev) =>
        prev.map((c) => (c.id === commentId ? updatedComment : c))
      );
      setEditingId(null);
      setEditingContent("");
    } catch (error) {
      setSubmitError(
        error instanceof CircleServiceError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Failed to update comment"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteComment = async (commentId: string) => {
    setDeletingId(commentId);
    try {
      await deleteCircleComment(commentId);
      setComments((prev) => prev.filter((c) => c.id !== commentId));
    } catch (error) {
      setSubmitError(
        error instanceof CircleServiceError
          ? error.message
          : error instanceof Error
            ? error.message
            : "Failed to delete comment"
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <View style={styles.container}>
      <Text style={styles.sectionTitle}>Comments</Text>

      {/* Add Comment Input */}
      <View style={styles.addCommentContainer}>
        <TextInput
          style={styles.commentInput}
          placeholder="Add a comment..."
          placeholderTextColor="#999"
          value={editingId ? editingContent : newComment}
          onChangeText={editingId ? setEditingContent : setNewComment}
          multiline
          editable={!submitting}
          accessibilityLabel={editingId ? "Edit comment" : "Add comment"}
          accessibilityHint="Enter your comment text"
        />
        <TouchableOpacity
          accessibilityRole="button"
          accessibilityLabel={
            editingId ? "Save comment" : "Submit comment"
          }
          onPress={() =>
            editingId
              ? void handleEditComment(editingId)
              : void handleAddComment()
          }
          disabled={submitting || (!editingId && !newComment.trim())}
          style={[
            styles.submitButton,
            (submitting || (!editingId && !newComment.trim())) &&
              styles.submitButtonDisabled,
          ]}
        >
          {submitting ? (
            <ActivityIndicator size="small" color={COLORS.white} />
          ) : (
            <Ionicons name="send-outline" size={18} color={COLORS.white} />
          )}
        </TouchableOpacity>
        {editingId && (
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Cancel editing"
            onPress={() => {
              setEditingId(null);
              setEditingContent("");
            }}
            disabled={submitting}
            style={styles.cancelButton}
          >
            <Ionicons name="close-outline" size={18} color="#666" />
          </TouchableOpacity>
        )}
      </View>

      {submitError && (
        <View
          style={styles.errorMessage}
          accessibilityRole="alert"
          accessibilityLabel={`Error: ${submitError}`}
        >
          <Ionicons name="alert-circle-outline" size={16} color="#B42318" />
          <Text style={styles.errorText}>{submitError}</Text>
        </View>
      )}

      {/* Comments List */}
      {loading ? (
        <View
          style={styles.centered}
          accessibilityRole="status"
          accessibilityLabel="Loading comments"
        >
          <ActivityIndicator size="small" color={COLORS.primary} />
        </View>
      ) : error ? (
        <View
          style={styles.centered}
          accessibilityRole="alert"
          accessibilityLabel={`Error: ${error}`}
        >
          <Text style={styles.errorText}>{error}</Text>
          <TouchableOpacity
            accessibilityRole="button"
            accessibilityLabel="Retry loading comments"
            onPress={() => void loadComments()}
            style={styles.retryButton}
          >
            <Text style={styles.retryText}>Retry</Text>
          </TouchableOpacity>
        </View>
      ) : comments.length === 0 ? (
        <View
          style={styles.centered}
          accessibilityRole="status"
          accessibilityLabel="No comments"
        >
          <Text style={styles.emptyText}>No comments yet. Be the first!</Text>
        </View>
      ) : (
        <FlatList
          data={comments}
          keyExtractor={(item) => item.id}
          renderItem={({ item }) => (
            <CommentItem
              comment={item}
              onEdit={() => {
                setEditingId(item.id);
                setEditingContent(item.content);
              }}
              onDelete={() => void handleDeleteComment(item.id)}
            />
          )}
          scrollEnabled={false}
          nestedScrollEnabled={false}
        />
      )}
    </View>
  );
}

function getTimeAgo(date: Date): string {
  const seconds = Math.floor((new Date().getTime() - date.getTime()) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  const days = Math.floor(hours / 24);

  if (seconds < 60) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${days}d ago`;
}

const styles = StyleSheet.create({
  container: {
    paddingHorizontal: 16,
    paddingVertical: 12,
    gap: 12,
  },
  sectionTitle: {
    color: COLORS.primary,
    fontFamily: "Outfit_700Bold",
    fontSize: 16,
  },
  addCommentContainer: {
    flexDirection: "row",
    gap: 8,
    alignItems: "flex-end",
  },
  commentInput: {
    flex: 1,
    minHeight: 40,
    maxHeight: 100,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: "#DDD",
    paddingHorizontal: 12,
    paddingVertical: 8,
    color: "#333",
    fontFamily: "Outfit_400Regular",
    fontSize: 14,
  },
  submitButton: {
    width: 40,
    height: 40,
    borderRadius: 8,
    backgroundColor: COLORS.primary,
    justifyContent: "center",
    alignItems: "center",
  },
  submitButtonDisabled: {
    backgroundColor: "#DDD",
  },
  cancelButton: {
    width: 40,
    height: 40,
    justifyContent: "center",
    alignItems: "center",
  },
  errorMessage: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    padding: 10,
    borderRadius: 8,
    backgroundColor: "#FEF3F2",
  },
  errorText: {
    flex: 1,
    color: "#B42318",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  centered: {
    paddingVertical: 20,
    alignItems: "center",
  },
  retryButton: {
    marginTop: 8,
    paddingHorizontal: 16,
    paddingVertical: 6,
    borderRadius: 6,
    backgroundColor: COLORS.primary,
  },
  retryText: {
    color: COLORS.white,
    fontFamily: "Outfit_500Medium",
    fontSize: 12,
  },
  emptyText: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
  },
  commentItem: {
    paddingVertical: 12,
    gap: 8,
  },
  commentHeader: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
  },
  commentAuthor: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  avatarPlaceholder: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: COLORS.secondary,
    justifyContent: "center",
    alignItems: "center",
  },
  avatarText: {
    color: COLORS.white,
    fontFamily: "Outfit_600SemiBold",
    fontSize: 13,
  },
  authorInfo: {
    flex: 1,
  },
  authorName: {
    color: "#333",
    fontFamily: "Outfit_600SemiBold",
    fontSize: 13,
  },
  authorHandle: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 12,
  },
  commentActions: {
    flexDirection: "row",
    gap: 8,
  },
  actionButton: {
    width: 32,
    height: 32,
    justifyContent: "center",
    alignItems: "center",
  },
  commentContent: {
    color: "#555",
    fontFamily: "Outfit_400Regular",
    fontSize: 13,
    lineHeight: 18,
  },
  commentFooter: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  timestamp: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
  },
  editedLabel: {
    color: "#999",
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
    fontStyle: "italic",
  },
  reactionBadge: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
    backgroundColor: "#F0F0F0",
  },
  reactionCount: {
    color: "#666",
    fontFamily: "Outfit_400Regular",
    fontSize: 11,
  },
});
