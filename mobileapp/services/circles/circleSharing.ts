export interface CircleShareInput {
  circleId: string;
  inviteCode: string;
  isPublic: boolean;
  callerHasInvitePermission: boolean;
  expiresAtIso: string;
}

export interface CircleSharePayload {
  url: string;
  onboardingFallbackUrl: string;
  message: string;
}

export function generateCircleShareLink(
  input: CircleShareInput,
  baseUrl = "https://zaps.app",
  nowIso = new Date().toISOString(),
): CircleSharePayload {
  if (!input.isPublic && !input.callerHasInvitePermission) {
    throw new Error("Private circle cannot be shared without invite permission.");
  }
  if (input.expiresAtIso <= nowIso) {
    throw new Error("Invitation link has expired.");
  }
  const cleanBase = baseUrl.replace(/\/$/, "");
  const url = `${cleanBase}/circles/${encodeURIComponent(input.circleId)}?invite=${encodeURIComponent(input.inviteCode)}`;
  const onboardingFallbackUrl = `${cleanBase}/onboarding?redirect=${encodeURIComponent(url)}`;
  return {
    url,
    onboardingFallbackUrl,
    message: `Join my Zaps Circle: ${url}`,
  };
}

export function validateCircleInviteLink(
  inviteCode: string | undefined,
  expiresAtIso: string,
  nowIso = new Date().toISOString(),
): { valid: boolean; reason?: "invalid" | "expired" } {
  if (!inviteCode || inviteCode.trim().length < 4) {
    return { valid: false, reason: "invalid" };
  }
  if (expiresAtIso <= nowIso) {
    return { valid: false, reason: "expired" };
  }
  return { valid: true };
}
