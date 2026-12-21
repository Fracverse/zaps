import React from "react";
import { fireEvent, render, screen } from "@testing-library/react-native";
import {
  CircleEmptyState,
  CircleErrorState,
  CircleLoadingState,
} from "../src/components/CircleStateViews";
import { toCircleErrorInfo } from "../src/utils/circleErrors";

describe("CircleStateViews", () => {
  it("renders the loading state with an accessible label", () => {
    render(<CircleLoadingState label="Loading activities..." />);
    expect(screen.getByLabelText("Loading activities...")).toBeTruthy();
  });

  it("renders an empty state with a next action that fires", () => {
    const onAction = jest.fn();
    render(
      <CircleEmptyState
        title="No activity yet"
        message="Joins will appear here."
        actionLabel="Invite members"
        onAction={onAction}
      />
    );
    expect(screen.getByText("No activity yet")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Invite members"));
    expect(onAction).toHaveBeenCalledTimes(1);
  });

  it("omits the empty-state action when no handler is supplied", () => {
    render(
      <CircleEmptyState
        title="Empty"
        message="Nothing here."
        actionLabel="Do it"
      />
    );
    expect(screen.queryByLabelText("Do it")).toBeNull();
  });

  it("renders error copy and retries for a retryable error", () => {
    const onRetry = jest.fn();
    const error = toCircleErrorInfo(new TypeError("Network request failed"));
    render(<CircleErrorState error={error} onRetry={onRetry} />);
    expect(screen.getByText("You're offline")).toBeTruthy();
    fireEvent.press(screen.getByLabelText("Try again"));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("does not offer retry for a non-retryable error", () => {
    const error = toCircleErrorInfo({
      statusCode: 401,
      message: "unauthorized",
    });
    render(<CircleErrorState error={error} onRetry={jest.fn()} />);
    expect(screen.getByText("Sign in required")).toBeTruthy();
    expect(screen.queryByLabelText("Try again")).toBeNull();
  });

  it("never renders raw technical detail from the error", () => {
    const error = toCircleErrorInfo(
      Object.assign(new Error("panic at src/api/circles.rs:42"), {
        statusCode: 500,
      })
    );
    render(<CircleErrorState error={error} onRetry={jest.fn()} />);
    expect(screen.queryByText(/panic|circles\.rs/)).toBeNull();
    expect(screen.getByText("Something went wrong")).toBeTruthy();
  });
});
