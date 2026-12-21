import React from "react";
import { fireEvent, render } from "@testing-library/react-native";
import MemberProfileScreen from "../app/circles/[id]/members/[address]";
import {
  fetchCircleMemberProfile,
  fetchMemberContributions,
} from "../src/services/circleMembers";
import { CircleRequestError } from "../src/services/circleRequest";

const mockBack = jest.fn();

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "circle-1", address: "GADAADDRESS" }),
  useRouter: () => ({ back: (...args: unknown[]) => mockBack(...args) }),
  Stack: { Screen: () => null },
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("../src/components/Avatar", () => ({ Avatar: () => null }));

jest.mock("../src/services/circleMembers", () => ({
  fetchCircleMemberProfile: jest.fn(),
  fetchMemberContributions: jest.fn(),
}));

const mockProfile = jest.mocked(fetchCircleMemberProfile);
const mockActivity = jest.mocked(fetchMemberContributions);

const profile = {
  address: "GADAADDRESS",
  username: "ada",
  display_name: "Ada Lovelace",
  avatar_url: null,
  role: "admin" as const,
  contribution_status: "up_to_date" as const,
  joined_at: "2026-11-01T00:00:00Z",
};

describe("CircleMemberProfileScreen (#1165)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("shows the member's profile and permitted contribution activity", async () => {
    mockProfile.mockResolvedValue({ available: true, profile });
    mockActivity.mockResolvedValue([
      {
        id: "k-1",
        amount: "100",
        asset: "USDC",
        status: "confirmed",
        is_late: false,
        created_at: "2026-11-02T00:00:00Z",
      },
    ]);

    const { findByText, getByText, queryByText } = render(
      <MemberProfileScreen />
    );
    expect(await findByText("Ada Lovelace")).toBeTruthy();
    expect(getByText("@ada")).toBeTruthy();
    expect(getByText("Admin")).toBeTruthy();
    expect(getByText("Up to date")).toBeTruthy();
    expect(
      getByText(new Date(profile.joined_at).toLocaleDateString())
    ).toBeTruthy();
    expect(getByText("100 USDC")).toBeTruthy();
    expect(getByText("Confirmed")).toBeTruthy();
    expect(mockProfile).toHaveBeenCalledWith("circle-1", "GADAADDRESS");
    // The wallet address is never printed on the profile.
    expect(queryByText(/GADAADDRESS/)).toBeNull();
  });

  it("shows an unavailable state when the profile cannot be shown", async () => {
    mockProfile.mockResolvedValue({ available: false });
    mockActivity.mockResolvedValue([]);

    const { findByText, getByLabelText, queryByText } = render(
      <MemberProfileScreen />
    );
    expect(await findByText("Profile unavailable")).toBeTruthy();
    expect(queryByText("Contribution activity")).toBeNull();

    fireEvent.press(getByLabelText("Back to members"));
    expect(mockBack).toHaveBeenCalled();
  });

  it("keeps the profile when only contribution activity is unavailable", async () => {
    mockProfile.mockResolvedValue({ available: true, profile });
    mockActivity.mockRejectedValue(
      new CircleRequestError("permission_denied", 403, {
        error: "permission_denied",
      })
    );

    const { findByText } = render(<MemberProfileScreen />);
    expect(await findByText("Ada Lovelace")).toBeTruthy();
    expect(
      await findByText(/Contribution activity isn't available/)
    ).toBeTruthy();
  });

  it("offers a retry when the profile request fails", async () => {
    mockProfile.mockRejectedValue(
      new CircleRequestError("internal_error", 500, { error: "internal_error" })
    );
    mockActivity.mockResolvedValue([]);

    const { findByLabelText } = render(<MemberProfileScreen />);
    fireEvent.press(await findByLabelText("Try again"));
    expect(mockProfile).toHaveBeenCalledTimes(2);
  });
});
