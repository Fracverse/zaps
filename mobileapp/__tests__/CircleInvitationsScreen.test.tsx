import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import CircleInvitationsScreen from "../app/circles/invitations";
import {
  acceptInvitation,
  declineInvitation,
  fetchInvitationCircle,
  fetchMyInvitations,
  redeemInvitationLink,
} from "../src/services/circleInvitations";
import { CircleRequestError } from "../src/services/circleRequest";
import {
  circleDashboardPath,
  isInvitationExpired,
} from "../src/utils/circleInvitations";

const mockReplace = jest.fn();
const mockParams: { token?: string; circleId?: string } = {};

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => mockParams,
  useRouter: () => ({
    back: jest.fn(),
    push: jest.fn(),
    replace: (...args: unknown[]) => mockReplace(...args),
  }),
  Stack: { Screen: () => null },
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));

jest.mock("../src/services/circleInvitations", () => ({
  fetchMyInvitations: jest.fn(),
  fetchInvitationCircle: jest.fn(),
  acceptInvitation: jest.fn(),
  declineInvitation: jest.fn(),
  redeemInvitationLink: jest.fn(),
}));

const mockMine = jest.mocked(fetchMyInvitations);
const mockCircle = jest.mocked(fetchInvitationCircle);
const mockAccept = jest.mocked(acceptInvitation);
const mockDecline = jest.mocked(declineInvitation);
const mockRedeem = jest.mocked(redeemInvitationLink);

const future = new Date(Date.now() + 86_400_000).toISOString();
const past = new Date(Date.now() - 86_400_000).toISOString();

function invitation(overrides = {}) {
  return {
    id: "inv-1",
    circle_id: "circle-1",
    invite_type: "direct" as const,
    inviter_address: "GADMINADDRESS12345",
    invitee_address: "GME",
    status: "pending" as const,
    max_uses: null,
    use_count: 0,
    expires_at: future,
    responded_at: null,
    created_at: "2026-12-01T00:00:00Z",
    ...overrides,
  };
}

const circleInfo = {
  id: "circle-1",
  name: "Village Savers",
  description: "Save together",
  visibility: "public",
  member_count: 4,
  caller_is_member: false,
};

describe("CircleInvitationsScreen (#1163)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    delete mockParams.token;
    delete mockParams.circleId;
    mockCircle.mockResolvedValue(circleInfo);
  });

  it("shows the invitation details and redirects to the dashboard after accepting", async () => {
    mockMine.mockResolvedValue([invitation()]);
    mockAccept.mockResolvedValue({
      invitation_id: "inv-1",
      circle_id: "circle-1",
      status: "accepted",
      already_processed: false,
      membership_created: true,
    });

    const { findByText, getByText, getByLabelText } = render(
      <CircleInvitationsScreen />
    );
    expect(await findByText("Village Savers")).toBeTruthy();
    expect(getByText("4 members")).toBeTruthy();

    fireEvent.press(getByLabelText("Accept invitation"));
    await waitFor(() => expect(mockAccept).toHaveBeenCalledWith("inv-1"));
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/circles/circle-1")
    );
  });

  it("removes a declined invitation from the list", async () => {
    mockMine.mockResolvedValue([invitation()]);
    mockDecline.mockResolvedValue({
      invitation_id: "inv-1",
      circle_id: "circle-1",
      status: "declined",
      already_processed: false,
      membership_created: false,
    });

    const { findByText, getByLabelText, queryByText } = render(
      <CircleInvitationsScreen />
    );
    await findByText("Village Savers");
    fireEvent.press(getByLabelText("Decline invitation"));

    expect(await findByText("Invitation declined.")).toBeTruthy();
    expect(queryByText("Village Savers")).toBeNull();
  });

  it("blocks an expired invitation instead of offering Accept", async () => {
    mockMine.mockResolvedValue([invitation({ expires_at: past })]);

    const { findByText, queryByLabelText } = render(
      <CircleInvitationsScreen />
    );
    expect(await findByText(/This invitation has expired/)).toBeTruthy();
    expect(queryByLabelText("Accept invitation")).toBeNull();
  });

  it("does not offer to join a circle the user already belongs to", async () => {
    mockMine.mockResolvedValue([invitation()]);
    mockCircle.mockResolvedValue({ ...circleInfo, caller_is_member: true });

    const { findByText, queryByLabelText, getByLabelText } = render(
      <CircleInvitationsScreen />
    );
    expect(await findByText("You are already a member.")).toBeTruthy();
    expect(queryByLabelText("Accept invitation")).toBeNull();

    fireEvent.press(getByLabelText("Open circle"));
    expect(mockReplace).toHaveBeenCalledWith("/circles/circle-1");
  });

  it("handles a server-side already_member rejection", async () => {
    mockMine.mockResolvedValue([invitation()]);
    mockAccept.mockRejectedValue(
      new CircleRequestError("already_member", 409, { error: "already_member" })
    );

    const { findByText, getByLabelText } = render(<CircleInvitationsScreen />);
    await findByText("Village Savers");
    fireEvent.press(getByLabelText("Accept invitation"));

    expect(
      await findByText("You are already a member of this circle.")
    ).toBeTruthy();
    expect(await findByText("You are already a member.")).toBeTruthy();
    expect(mockReplace).not.toHaveBeenCalled();
  });

  it("redeems an invitation link and navigates with the server's circle id", async () => {
    mockParams.token = "tok-123";
    mockMine.mockResolvedValue([]);
    mockRedeem.mockResolvedValue({
      invitation_id: "inv-9",
      circle_id: "circle-1",
      status: "accepted",
      already_processed: false,
      membership_created: true,
    });

    const { findByText, getByLabelText } = render(<CircleInvitationsScreen />);
    expect(
      await findByText("You've been invited to join a circle")
    ).toBeTruthy();
    fireEvent.press(getByLabelText("Join with invitation link"));

    await waitFor(() => expect(mockRedeem).toHaveBeenCalledWith("tok-123"));
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/circles/circle-1")
    );
  });

  it("ignores a circleId query param that does not belong to the token", async () => {
    mockParams.token = "tok-123";
    mockParams.circleId = "circle-evil";
    mockMine.mockResolvedValue([]);
    mockRedeem.mockResolvedValue({
      invitation_id: "inv-9",
      circle_id: "circle-real",
      status: "accepted",
      already_processed: false,
      membership_created: true,
    });

    const { findByText, getByLabelText, queryByText } = render(
      <CircleInvitationsScreen />
    );
    await findByText("You've been invited to join a circle");

    // The URL's circle id is never looked up or displayed...
    expect(mockCircle).not.toHaveBeenCalledWith("circle-evil");
    expect(queryByText("Village Savers")).toBeNull();

    // ...and the user lands in the circle the server joined them to.
    fireEvent.press(getByLabelText("Join with invitation link"));
    await waitFor(() =>
      expect(mockReplace).toHaveBeenCalledWith("/circles/circle-real")
    );
    expect(mockReplace).not.toHaveBeenCalledWith("/circles/circle-evil");
  });
});

describe("invitation helpers (#1163)", () => {
  it("treats a past expiry or an expired status as expired", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(
      isInvitationExpired(
        { status: "pending", expires_at: "2026-11-30T00:00:00Z" },
        now
      )
    ).toBe(true);
    expect(
      isInvitationExpired({ status: "expired", expires_at: null }, now)
    ).toBe(true);
    expect(
      isInvitationExpired(
        { status: "pending", expires_at: "2026-12-02T00:00:00Z" },
        now
      )
    ).toBe(false);
    expect(
      isInvitationExpired({ status: "pending", expires_at: null }, now)
    ).toBe(false);
  });

  it("builds the circle dashboard path", () => {
    expect(circleDashboardPath("a/b")).toBe("/circles/a%2Fb");
  });
});
