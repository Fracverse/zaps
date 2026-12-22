import React from "react";
import { Share } from "react-native";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import * as Clipboard from "expo-clipboard";
import CircleInviteScreen from "../app/circles/[id]/invite";
import {
  createCircleInviteLink,
  fetchCircleInvitations,
  inviteCircleUser,
  searchInvitableUsers,
} from "../src/services/circleInvitations";

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "circle-1" }),
  useRouter: () => ({ back: jest.fn(), push: jest.fn() }),
  Stack: { Screen: () => null },
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));

jest.mock("expo-clipboard", () => ({
  setStringAsync: jest.fn(() => Promise.resolve(true)),
}));

jest.mock("../src/components/Avatar", () => ({ Avatar: () => null }));

jest.mock("../src/services/circleInvitations", () => ({
  searchInvitableUsers: jest.fn(),
  inviteCircleUser: jest.fn(),
  createCircleInviteLink: jest.fn(),
  fetchCircleInvitations: jest.fn(),
}));

const mockSearch = jest.mocked(searchInvitableUsers);
const mockInvite = jest.mocked(inviteCircleUser);
const mockLink = jest.mocked(createCircleInviteLink);
const mockList = jest.mocked(fetchCircleInvitations);

const alice = {
  username: "alice",
  address: "GALICE",
  display_name: "Alice A",
  avatar_url: null,
};

const invitation = {
  id: "inv-1",
  circle_id: "circle-1",
  invite_type: "direct" as const,
  inviter_address: "GADMIN",
  invitee_address: "GALICE",
  status: "pending" as const,
  max_uses: null,
  use_count: 0,
  expires_at: null,
  responded_at: null,
  created_at: "2026-12-01T00:00:00Z",
};

describe("CircleInviteScreen (#1162)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockList.mockResolvedValue({
      invitations: [],
      total: 0,
      page: 1,
      per_page: 50,
    });
  });

  it("searches for a user, sends the invitation and shows its status", async () => {
    mockSearch.mockResolvedValue({
      users: [alice],
      total: 1,
      page: 1,
      per_page: 20,
    });
    mockInvite.mockResolvedValue({
      invitation,
      reused_existing: false,
    });

    const { getByLabelText, findByText, getByText } = render(
      <CircleInviteScreen />
    );
    fireEvent.changeText(getByLabelText("Search by username"), "@alice");
    fireEvent.press(getByLabelText("Search users"));

    await findByText("Alice A");
    expect(mockSearch).toHaveBeenCalledWith("circle-1", "alice");

    fireEvent.press(getByLabelText("Invite alice"));
    await waitFor(() =>
      expect(mockInvite).toHaveBeenCalledWith("circle-1", "GALICE")
    );
    await waitFor(() => expect(getByText("Pending")).toBeTruthy());
  });

  it("tells the inviter when no Zaps user matches", async () => {
    mockSearch.mockResolvedValue({
      users: [],
      total: 0,
      page: 1,
      per_page: 20,
    });

    const { getByLabelText, findByText } = render(<CircleInviteScreen />);
    fireEvent.changeText(getByLabelText("Search by username"), "ghost");
    fireEvent.press(getByLabelText("Search users"));

    expect(await findByText(/No Zaps user found for "ghost"/)).toBeTruthy();
  });

  it("rejects a malformed email without calling the backend", async () => {
    const { getByLabelText, findByText } = render(<CircleInviteScreen />);
    fireEvent.press(getByLabelText("Invite by email"));
    fireEvent.changeText(getByLabelText("Search by email"), "nope");
    fireEvent.press(getByLabelText("Search users"));

    expect(await findByText("Enter a valid email address.")).toBeTruthy();
    expect(mockSearch).not.toHaveBeenCalled();
  });

  it("creates a link that can be copied and shared", async () => {
    mockLink.mockResolvedValue({
      invitation: { ...invitation, invite_type: "link", invitee_address: null },
      token: "tok",
      reused_existing: false,
      deep_link: "zaps://circle/circle-1?invitation=tok",
      web_fallback: "https://zaps.app/circle/circle-1?invitation=tok",
    });
    const shareSpy = jest
      .spyOn(Share, "share")
      .mockResolvedValue({ action: "sharedAction" });

    const { getByLabelText, findByText } = render(<CircleInviteScreen />);
    fireEvent.press(getByLabelText("Create link"));
    await findByText("https://zaps.app/circle/circle-1?invitation=tok");

    fireEvent.press(getByLabelText("Copy invitation link"));
    await waitFor(() =>
      expect(Clipboard.setStringAsync).toHaveBeenCalledWith(
        "https://zaps.app/circle/circle-1?invitation=tok"
      )
    );

    fireEvent.press(getByLabelText("Share invitation link"));
    await waitFor(() => expect(shareSpy).toHaveBeenCalled());
  });

  it("lists existing invitations with their status", async () => {
    mockList.mockResolvedValue({
      invitations: [{ ...invitation, status: "accepted" }],
      total: 1,
      page: 1,
      per_page: 50,
    });

    const { findByText } = render(<CircleInviteScreen />);
    expect(await findByText("Accepted")).toBeTruthy();
  });
});
