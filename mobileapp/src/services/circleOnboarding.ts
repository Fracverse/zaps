/**
 * circleOnboarding.ts
 *
 * First-run state for the Zaps Circles introduction. The guide is never a
 * navigation gate: this module only records whether the user has completed or
 * skipped it, so screens can decide whether to show a non-blocking invitation.
 *
 * Storage follows the split guide pattern (AsyncStorage, versioned key).
 */

import AsyncStorage from "@react-native-async-storage/async-storage";

export const CIRCLE_ONBOARDING_STORAGE_KEY = "circle_onboarding_status_v1";

export type CircleOnboardingStatus = "completed" | "skipped";

const VALID_STATUSES: readonly CircleOnboardingStatus[] = [
  "completed",
  "skipped",
];

/** Returns the saved status, or null when the user has never finished or skipped the guide. */
export async function getCircleOnboardingStatus(): Promise<CircleOnboardingStatus | null> {
  try {
    const raw = await AsyncStorage.getItem(CIRCLE_ONBOARDING_STORAGE_KEY);
    return VALID_STATUSES.includes(raw as CircleOnboardingStatus)
      ? (raw as CircleOnboardingStatus)
      : null;
  } catch {
    // Unreadable storage means we treat the guide as unseen; it is never blocking.
    return null;
  }
}

/** Persists the completed or skipped state. Failures are non-fatal and logged. */
export async function setCircleOnboardingStatus(
  status: CircleOnboardingStatus
): Promise<void> {
  try {
    await AsyncStorage.setItem(CIRCLE_ONBOARDING_STORAGE_KEY, status);
  } catch (error) {
    console.warn("[circles] could not save onboarding status", error);
  }
}

/** True on first run, before the user has completed or skipped the guide. */
export async function isFirstCircleRun(): Promise<boolean> {
  return (await getCircleOnboardingStatus()) === null;
}
