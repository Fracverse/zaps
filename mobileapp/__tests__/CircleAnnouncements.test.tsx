jest.mock("@react-native-async-storage/async-storage", () =>
  require("@react-native-async-storage/async-storage/jest/async-storage-mock")
);

jest.mock("expo-secure-store", () => ({
  getItemAsync: jest.fn(() => Promise.resolve("test-token")),
  setItemAsync: jest.fn(() => Promise.resolve()),
  deleteItemAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock("expo-notifications", () => ({
  scheduleNotificationAsync: jest.fn(() => Promise.resolve("notif_1")),
  setNotificationCategoryAsync: jest.fn(() => Promise.resolve()),
  getPermissionsAsync: jest.fn(() => Promise.resolve({ status: "granted" })),
  requestPermissionsAsync: jest.fn(() =>
    Promise.resolve({ status: "granted" })
  ),
  PermissionStatus: {
    GRANTED: "granted",
    DENIED: "denied",
    UNDETERMINED: "undetermined",
  },
}));

jest.mock("@expo/vector-icons", () => ({
  Ionicons: "Ionicons",
}));

import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Notifications from "expo-notifications";
import { CircleAnnouncementCard } from "../src/components/CircleAnnouncementCard";
import { AnnouncementComposerModal } from "../src/components/AnnouncementComposerModal";
import {
  canCreateAnnouncement,
  canDeleteAnnouncement,
  canEditAnnouncement,
  CirclePermissionError,
} from "../src/utils/circlePermissions";
import {
  createCircleAnnouncement,
  deleteCircleAnnouncement,
} from "../src/services/circleService";
import { shouldNotifyCircleAnnouncement } from "../src/services/notificationService";
import {
  CircleAnnouncement,
  CirclePolicy,
} from "../src/types/circle";

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

const baseAnnouncement: CircleAnnouncement = {
  id: "ann_1",
  circleId: "circle_1",
  title: "Contribution Deadline Extended",
  body: "You now have until Friday at 6 PM to complete your monthly contribution.",
  author: {
    id: "mod_1",
    displayName: "Chidi Okeke",
    username: "chidi",
    role: "moderator",
  },
  publishedAt: "2026-12-20T09:30:00Z",
  isPinned: true,
  notifyMembers: true,
  notificationStatus: "sent",
};

const strictPolicy: CirclePolicy = {
  moderatorsCanPublishAnnouncements: false,
  moderatorsCanEditOwnAnnouncements: false,
  moderatorsCanEditAnyAnnouncement: false,
  moderatorsCanDeleteOwnAnnouncements: false,
  moderatorsCanDeleteAnyAnnouncement: false,
};

describe("Circle announcement RBAC permissions", () => {
  it("allows admins always, moderators per policy, and denies regular members", () => {
    expect(canCreateAnnouncement("admin")).toBe(true);
    expect(canCreateAnnouncement("moderator")).toBe(true);
    expect(canCreateAnnouncement("moderator", strictPolicy)).toBe(false);
    expect(canCreateAnnouncement("member")).toBe(false);

    expect(canEditAnnouncement("admin", "admin_1", baseAnnouncement)).toBe(
      true
    );
    expect(canEditAnnouncement("moderator", "mod_1", baseAnnouncement)).toBe(
      true
    );
    expect(canEditAnnouncement("moderator", "mod_2", baseAnnouncement)).toBe(
      false
    );
    expect(canEditAnnouncement("member", "mod_1", baseAnnouncement)).toBe(
      false
    );

    expect(canDeleteAnnouncement("admin", "admin_1", baseAnnouncement)).toBe(
      true
    );
    expect(canDeleteAnnouncement("moderator", "mod_1", baseAnnouncement)).toBe(
      true
    );
    expect(
      canDeleteAnnouncement(
        "moderator",
        "mod_1",
        baseAnnouncement,
        strictPolicy
      )
    ).toBe(false);
    expect(canDeleteAnnouncement("member", "user_1", baseAnnouncement)).toBe(
      false
    );
  });

  it("rejects unauthorized announcement mutations in circleService", async () => {
    await expect(
      createCircleAnnouncement(
        {
          circleId: "circle_1",
          actor: { userId: "u_99", role: "member", displayName: "Regular" },
        },
        { title: "Hello", body: "World" }
      )
    ).rejects.toBeInstanceOf(CirclePermissionError);

    await expect(
      deleteCircleAnnouncement({
        circleId: "circle_1",
        actor: { userId: "u_99", role: "member", displayName: "Regular" },
        existing: baseAnnouncement,
      })
    ).rejects.toBeInstanceOf(CirclePermissionError);

    expect(mockFetch).not.toHaveBeenCalled();
  });
});

describe("Circle announcement notifications", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockReset();
  });

  it("respects user preference, circle preference, and publish toggle", () => {
    expect(
      shouldNotifyCircleAnnouncement({
        userEnabled: true,
        circleEnabled: true,
        notifyRequested: true,
      })
    ).toEqual({ allowed: true });

    expect(
      shouldNotifyCircleAnnouncement({
        userEnabled: false,
        circleEnabled: true,
        notifyRequested: true,
      })
    ).toEqual({ allowed: false, reason: "disabled_by_user" });

    expect(
      shouldNotifyCircleAnnouncement({
        userEnabled: true,
        circleEnabled: false,
        notifyRequested: true,
      })
    ).toEqual({ allowed: false, reason: "disabled_by_circle" });

    expect(
      shouldNotifyCircleAnnouncement({
        userEnabled: true,
        circleEnabled: true,
        notifyRequested: false,
      })
    ).toEqual({ allowed: false, reason: "not_requested" });
  });

  it("dispatches notification on publish when permitted", async () => {
    mockFetch
      .mockResolvedValueOnce({
        ok: true,
        status: 201,
        json: async () => baseAnnouncement,
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ queued: true }),
      } as Response);

    const created = await createCircleAnnouncement(
      {
        circleId: "circle_1",
        circleName: "Builders Circle",
        actor: { userId: "admin_1", role: "admin", displayName: "Admin" },
        notificationPreferences: { circleAnnouncementsEnabled: true },
        userNotificationsEnabled: true,
      },
      {
        title: baseAnnouncement.title,
        body: baseAnnouncement.body,
        notifyMembers: true,
      }
    );

    expect(created.notificationStatus).toBe("sent");
    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("/announcements/ann_1/notify"),
      expect.objectContaining({ method: "POST" })
    );
    expect(Notifications.scheduleNotificationAsync).toHaveBeenCalledTimes(1);
  });
});

describe("CircleAnnouncementCard & AnnouncementComposerModal", () => {
  it("renders distinct badge, author, metadata, and hides edit/remove for members", () => {
    const onEdit = jest.fn();
    const onDelete = jest.fn();

    const memberView = render(
      <CircleAnnouncementCard
        announcement={baseAnnouncement}
        viewerRole="member"
        viewerUserId="user_1"
        onEdit={onEdit}
        onDelete={onDelete}
      />
    );

    expect(memberView.getByText("Announcement")).toBeTruthy();
    expect(memberView.getByText("Pinned")).toBeTruthy();
    expect(memberView.getByText("Chidi Okeke")).toBeTruthy();
    expect(memberView.queryByTestId("edit-announcement-ann_1")).toBeNull();
    expect(memberView.queryByTestId("delete-announcement-ann_1")).toBeNull();

    const adminView = render(
      <CircleAnnouncementCard
        announcement={baseAnnouncement}
        viewerRole="admin"
        viewerUserId="admin_1"
        onEdit={onEdit}
        onDelete={onDelete}
      />
    );

    fireEvent.press(adminView.getByTestId("edit-announcement-ann_1"));
    expect(onEdit).toHaveBeenCalledWith(baseAnnouncement);
    fireEvent.press(adminView.getByTestId("delete-announcement-ann_1"));
    expect(onDelete).toHaveBeenCalledWith(baseAnnouncement);
  });

  it("validates and submits announcement creation from composer modal", async () => {
    const onSubmit = jest.fn();
    const onClose = jest.fn();

    const { getByTestId, getByText } = render(
      <AnnouncementComposerModal
        visible
        onSubmit={onSubmit}
        onClose={onClose}
      />
    );

    fireEvent.press(getByTestId("announcement-submit-button"));
    expect(getByText("Please enter an announcement title.")).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();

    fireEvent.changeText(
      getByTestId("announcement-title-input"),
      "Payout Schedule Update"
    );
    fireEvent.changeText(
      getByTestId("announcement-body-input"),
      "Payouts will run every Monday at 10 AM UTC."
    );
    fireEvent.press(getByTestId("announcement-submit-button"));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        title: "Payout Schedule Update",
        body: "Payouts will run every Monday at 10 AM UTC.",
        isPinned: false,
        notifyMembers: true,
      });
    });
  });
});
