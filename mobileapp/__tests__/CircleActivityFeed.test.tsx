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
  Feather: "Feather",
}));

import React from "react";
import { act, fireEvent, render, waitFor } from "@testing-library/react-native";
import { CircleActivityFeed } from "../src/components/CircleActivityFeed";
import { buildActivityFeedQueryParams } from "../src/services/circleService";
import { useCircleActivityFeed } from "../src/hooks/useCircleActivityFeed";
import { ACTIVITY_FEED_FILTER_OPTIONS } from "../src/types/circle";

const mockFetch = jest.fn();
global.fetch = mockFetch as unknown as typeof fetch;

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

describe("buildActivityFeedQueryParams", () => {
  it("serializes active filter types with cursor and page pagination params", () => {
    const params = buildActivityFeedQueryParams({
      types: ["contributions", "payouts", "contributions"],
      cursor: "cur_10",
      page: 2,
      limit: 15,
    });

    expect(params.get("types")).toBe("contributions,payouts");
    expect(params.get("cursor")).toBe("cur_10");
    expect(params.get("page")).toBe("2");
    expect(params.get("limit")).toBe("15");
  });

  it("omits types param when no filters are active", () => {
    const params = buildActivityFeedQueryParams({
      types: [],
      page: 1,
    });

    expect(params.get("types")).toBeNull();
    expect(params.get("page")).toBe("1");
  });
});

describe("CircleActivityFeed component", () => {
  it("renders all 6 filter chips and supports individual removal and clear all", () => {
    const onToggleFilter = jest.fn();
    const onRemoveFilter = jest.fn();
    const onClearFilters = jest.fn();

    const { getByTestId, getByText } = render(
      <CircleActivityFeed
        items={[]}
        selectedFilters={["contributions", "goals"]}
        viewerRole="member"
        viewerUserId="user_1"
        onToggleFilter={onToggleFilter}
        onRemoveFilter={onRemoveFilter}
        onClearFilters={onClearFilters}
      />
    );

    for (const option of ACTIVITY_FEED_FILTER_OPTIONS) {
      expect(getByTestId(`filter-chip-${option.value}`)).toBeTruthy();
    }

    fireEvent.press(getByTestId("filter-chip-payouts"));
    expect(onToggleFilter).toHaveBeenCalledWith("payouts");

    fireEvent.press(getByTestId("remove-filter-goals"));
    expect(onRemoveFilter).toHaveBeenCalledWith("goals");

    expect(getByText("No matching activity found")).toBeTruthy();
    fireEvent.press(getByTestId("clear-all-filters-button"));
    expect(onClearFilters).toHaveBeenCalledTimes(1);

    fireEvent.press(getByTestId("empty-state-clear-filters-button"));
    expect(onClearFilters).toHaveBeenCalledTimes(2);
  });
});

describe("useCircleActivityFeed pagination & filter resets", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockFetch.mockReset();
  });

  it("resets cursor and page to 1 when filters change and supports single-select mode", async () => {
    mockFetch
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            {
              id: "act_1",
              circleId: "c1",
              type: "contributions",
              title: "Contribution received",
              summary: "Ada contributed 50 USDC",
              actorName: "Ada",
              timestamp: "2026-12-20T10:00:00Z",
            },
          ],
          nextCursor: "cur_1",
          page: 1,
          hasMore: true,
          total: 2,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          items: [
            {
              id: "act_2",
              circleId: "c1",
              type: "payouts",
              title: "Payout sent",
              summary: "Monthly payout processed",
              actorName: "Treasury",
              timestamp: "2026-12-20T11:00:00Z",
            },
          ],
          nextCursor: null,
          page: 2,
          hasMore: false,
          total: 2,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          items: [],
          nextCursor: null,
          page: 1,
          hasMore: false,
          total: 0,
        })
      );

    let hookResult!: ReturnType<typeof useCircleActivityFeed>;
    function Harness() {
      hookResult = useCircleActivityFeed({
        circleId: "c1",
        selectionMode: "single",
        pageSize: 10,
      });
      return null;
    }

    render(<Harness />);

    await waitFor(() => {
      expect(hookResult.items).toHaveLength(1);
    });

    await act(async () => {
      await hookResult.loadMore();
    });

    expect(mockFetch).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining("cursor=cur_1&page=2&limit=10"),
      expect.any(Object)
    );
    expect(hookResult.items).toHaveLength(2);

    await act(async () => {
      hookResult.toggleFilter("announcements");
    });

    await waitFor(() => {
      expect(mockFetch).toHaveBeenCalledTimes(3);
    });

    expect(mockFetch).toHaveBeenNthCalledWith(
      3,
      expect.stringContaining("types=announcements&page=1&limit=10"),
      expect.any(Object)
    );
    expect(hookResult.items).toHaveLength(0);
    expect(hookResult.page).toBe(1);
  });
});
