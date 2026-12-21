import { useCallback, useEffect, useState } from "react";
import {
  createCircleAnnouncement,
  deleteCircleAnnouncement,
  fetchCircleAnnouncements,
  updateCircleAnnouncement,
} from "../services/circleService";
import {
  CircleActorContext,
  CircleAnnouncement,
  CircleNotificationPreferences,
  CirclePolicy,
  CreateAnnouncementInput,
  DEFAULT_CIRCLE_POLICY,
  UpdateAnnouncementInput,
} from "../types/circle";

export interface UseCircleAnnouncementsOptions {
  circleId: string;
  circleName?: string;
  actor: CircleActorContext;
  policy?: CirclePolicy;
  notificationPreferences?: CircleNotificationPreferences;
  userNotificationsEnabled?: boolean;
}

export function useCircleAnnouncements({
  circleId,
  circleName,
  actor,
  policy = DEFAULT_CIRCLE_POLICY,
  notificationPreferences,
  userNotificationsEnabled,
}: UseCircleAnnouncementsOptions) {
  const [announcements, setAnnouncements] = useState<CircleAnnouncement[]>([]);
  const [loading, setLoading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadAnnouncements = useCallback(async () => {
    if (!circleId) return;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchCircleAnnouncements(circleId);
      setAnnouncements(sortAnnouncements(data));
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Unable to load announcements."
      );
    } finally {
      setLoading(false);
    }
  }, [circleId]);

  useEffect(() => {
    void loadAnnouncements();
  }, [loadAnnouncements]);

  const publishAnnouncement = useCallback(
    async (input: CreateAnnouncementInput) => {
      setSubmitting(true);
      setError(null);
      try {
        const created = await createCircleAnnouncement(
          {
            circleId,
            circleName,
            actor,
            policy,
            notificationPreferences,
            userNotificationsEnabled,
          },
          input
        );
        setAnnouncements((prev) => sortAnnouncements([created, ...prev]));
        return created;
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Failed to publish announcement.";
        setError(message);
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [
      actor,
      circleId,
      circleName,
      notificationPreferences,
      policy,
      userNotificationsEnabled,
    ]
  );

  const editAnnouncement = useCallback(
    async (existing: CircleAnnouncement, input: UpdateAnnouncementInput) => {
      setSubmitting(true);
      setError(null);
      try {
        const updated = await updateCircleAnnouncement(
          {
            circleId,
            actor,
            existing,
            policy,
          },
          input
        );
        setAnnouncements((prev) =>
          sortAnnouncements(
            prev.map((item) => (item.id === updated.id ? updated : item))
          )
        );
        return updated;
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to update announcement.";
        setError(message);
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [actor, circleId, policy]
  );

  const removeAnnouncement = useCallback(
    async (existing: CircleAnnouncement) => {
      setSubmitting(true);
      setError(null);
      try {
        await deleteCircleAnnouncement({
          circleId,
          actor,
          existing,
          policy,
        });
        setAnnouncements((prev) =>
          prev.filter((item) => item.id !== existing.id)
        );
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to remove announcement.";
        setError(message);
        throw err;
      } finally {
        setSubmitting(false);
      }
    },
    [actor, circleId, policy]
  );

  return {
    announcements,
    loading,
    submitting,
    error,
    reload: loadAnnouncements,
    publishAnnouncement,
    editAnnouncement,
    removeAnnouncement,
  };
}

function sortAnnouncements(items: CircleAnnouncement[]): CircleAnnouncement[] {
  return [...items].sort((a, b) => {
    const pinDiff = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
    if (pinDiff !== 0) return pinDiff;
    return (
      new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime()
    );
  });
}
