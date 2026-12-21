import React from "react";
import { fireEvent, render, waitFor } from "@testing-library/react-native";
import CircleMembersScreen from "../app/circles/[id]/members";
import { fetchCircleMembers } from "../src/services/circleMembers";
import { CircleRequestError } from "../src/services/circleRequest";
import type { CircleMember } from "../src/types/circleMember";

const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  useLocalSearchParams: () => ({ id: "circle-1" }),
  useRouter: () => ({
    back: jest.fn(),
    push: (...args: unknown[]) => mockPush(...args),
  }),
  Stack: { Screen: () => null },
}));

jest.mock("react-native-safe-area-context", () => ({
  SafeAreaView: ({ children }: { children: React.ReactNode }) => children,
}));

jest.mock("@expo/vector-icons", () => ({ Ionicons: () => null }));
jest.mock("../src/components/Avatar", () => ({ Avatar: () => null }));

jest.mock("../src/services/circleMembers", () => ({
  MEMBERS_PAGE_SIZE: 20,
  fetchCircleMembers: jest.fn(),
}));

const mockFetch = jest.mocked(fetchCircleMembers);

function member(overrides: Partial<CircleMember>): CircleMember {
  return {
    address: "G1",
    username: null,
    display_name: null,
    avatar_url: null,
    role: "member",
    contribution_status: null,
    joined_at: null,
    ...overrides,
  };
}

const ada = member({
  address: "GADA",
  username: "ada",
  display_name: "Ada Lovelace",
  role: "admin",
  contribution_status: "up_to_date",
  joined_at: "2026-11-01T00:00:00Z",
});
const bob = member({
  address: "GBOB",
  username: "bob",
  contribution_status: "overdue",
  joined_at: "2026-11-05T00:00:00Z",
});

describe("CircleMembersScreen (#1164)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("lists members with role, contribution status and join date", async () => {
    mockFetch.mockResolvedValue({
      members: [ada, bob],
      total: 2,
      page: 1,
      per_page: 20,
      has_more: false,
    });

    const { findByText, getByText } = render(<CircleMembersScreen />);
    expect(await findByText("Ada Lovelace")).toBeTruthy();
    expect(getByText("Members (2)")).toBeTruthy();
    expect(getByText("Admin")).toBeTruthy();
    expect(getByText("Member")).toBeTruthy();
    expect(getByText("Up to date")).toBeTruthy();
    expect(getByText("Overdue")).toBeTruthy();
    expect(getByText("@bob")).toBeTruthy();
    expect(
      getByText(
        `Joined ${new Date(ada.joined_at as string).toLocaleDateString()}`
      )
    ).toBeTruthy();
  });

  it("opens a member's profile when the row is tapped", async () => {
    mockFetch.mockResolvedValue({
      members: [ada],
      total: 1,
      page: 1,
      per_page: 20,
      has_more: false,
    });

    const { findByLabelText } = render(<CircleMembersScreen />);
    fireEvent.press(await findByLabelText("View Ada Lovelace's profile"));
    expect(mockPush).toHaveBeenCalledWith("/circles/circle-1/members/GADA");
  });

  it("loads the next page on demand", async () => {
    mockFetch
      .mockResolvedValueOnce({
        members: [ada],
        total: 2,
        page: 1,
        per_page: 20,
        has_more: true,
      })
      .mockResolvedValueOnce({
        members: [bob],
        total: 2,
        page: 2,
        per_page: 20,
        has_more: false,
      });

    const { findByText, getByLabelText, queryByLabelText } = render(
      <CircleMembersScreen />
    );
    await findByText("Ada Lovelace");
    fireEvent.press(getByLabelText("Load more members"));

    expect(await findByText("@bob")).toBeTruthy();
    expect(mockFetch).toHaveBeenLastCalledWith("circle-1", {
      page: 2,
      perPage: 20,
    });
    await waitFor(() =>
      expect(queryByLabelText("Load more members")).toBeNull()
    );
  });

  it("shows a members-only message when the circle hides its members", async () => {
    mockFetch.mockRejectedValue(
      new CircleRequestError("not_member", 403, { error: "not_member" })
    );

    const { findByText, queryByLabelText } = render(<CircleMembersScreen />);
    expect(await findByText("Members only")).toBeTruthy();
    expect(queryByLabelText("Try again")).toBeNull();
  });

  it("shows an empty state for a circle with no members", async () => {
    mockFetch.mockResolvedValue({
      members: [],
      total: 0,
      page: 1,
      per_page: 20,
      has_more: false,
    });
    const { findByText } = render(<CircleMembersScreen />);
    expect(await findByText("No members yet")).toBeTruthy();
  });
});
