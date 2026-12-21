import React from "react";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react-native";
import CircleOnboardingScreen from "../app/circles/onboarding";
import {
  CIRCLE_ONBOARDING_STORAGE_KEY,
  getCircleOnboardingStatus,
  isFirstCircleRun,
  setCircleOnboardingStatus,
} from "../src/services/circleOnboarding";

const mockBack = jest.fn();
const mockPush = jest.fn();

jest.mock("expo-router", () => ({
  Stack: { Screen: () => null },
  useRouter: () => ({ back: mockBack, push: mockPush }),
}));


describe("circle onboarding state (first run, skip, revisit, persistence)", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  it("is a first run when nothing has been saved", async () => {
    expect(await getCircleOnboardingStatus()).toBeNull();
    expect(await isFirstCircleRun()).toBe(true);
  });

  it("persists a completed state so it is not a first run any more", async () => {
    await setCircleOnboardingStatus("completed");
    expect(await AsyncStorage.getItem(CIRCLE_ONBOARDING_STORAGE_KEY)).toBe(
      "completed"
    );
    expect(await getCircleOnboardingStatus()).toBe("completed");
    expect(await isFirstCircleRun()).toBe(false);
  });

  it("persists a skipped state", async () => {
    await setCircleOnboardingStatus("skipped");
    expect(await getCircleOnboardingStatus()).toBe("skipped");
    expect(await isFirstCircleRun()).toBe(false);
  });

  it("treats unknown stored values as unseen instead of trusting them", async () => {
    await AsyncStorage.setItem(CIRCLE_ONBOARDING_STORAGE_KEY, "maybe");
    expect(await getCircleOnboardingStatus()).toBeNull();
  });

  it("treats unreadable storage as unseen and never throws", async () => {
    // AsyncStorage is already a jest mock; queue a one-off failure instead of spyOn/mockRestore.
    (AsyncStorage.getItem as jest.Mock).mockRejectedValueOnce(
      new Error("disk")
    );
    expect(await getCircleOnboardingStatus()).toBeNull();
  });

  it("does not throw when saving the state fails", async () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    (AsyncStorage.setItem as jest.Mock).mockRejectedValueOnce(
      new Error("disk")
    );
    await expect(setCircleOnboardingStatus("skipped")).resolves.toBeUndefined();
    warn.mockRestore();
  });
});

describe("CircleOnboardingScreen", () => {
  beforeEach(async () => {
    await AsyncStorage.clear();
    jest.clearAllMocks();
  });

  it("can be opened on first run and walks through each step", async () => {
    render(<CircleOnboardingScreen />);
    expect(screen.getByText("What is a circle?")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Next step"));
    expect(screen.getByText("Create a circle")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Next step"));
    expect(screen.getByText("Invitations")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Next step"));
    expect(screen.getByText("Contributions")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Next step"));
    expect(screen.getByText("Savings goals")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Next step"));
    expect(screen.getByText("Payouts")).toBeTruthy();
  });

  it("skip saves the skipped state and returns without blocking", async () => {
    render(<CircleOnboardingScreen />);
    fireEvent.press(screen.getByLabelText("Skip circles guide"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    await waitFor(async () =>
      expect(await getCircleOnboardingStatus()).toBe("skipped")
    );
  });

  it("finishing the last step saves the completed state", async () => {
    render(<CircleOnboardingScreen />);
    for (let i = 0; i < 5; i += 1) {
      fireEvent.press(screen.getByLabelText("Next step"));
    }
    fireEvent.press(screen.getByLabelText("Finish circles guide"));
    await waitFor(() => expect(mockBack).toHaveBeenCalled());
    await waitFor(async () =>
      expect(await getCircleOnboardingStatus()).toBe("completed")
    );
  });

  it("can be revisited after a skip and shows that it was seen before", async () => {
    await setCircleOnboardingStatus("skipped");
    render(<CircleOnboardingScreen />);
    expect(
      await screen.findByText("You've been through this guide before.")
    ).toBeTruthy();
    // Revisiting still works: the guide starts from the first step.
    expect(screen.getByText("What is a circle?")).toBeTruthy();
  });

  it("the back button stays disabled on the first step", () => {
    render(<CircleOnboardingScreen />);
    const back = screen.getByLabelText("Previous step");
    expect(
      back.props.accessibilityState?.disabled ?? back.props.disabled
    ).toBeTruthy();
  });
});
