export interface ContributionParticipant {
  amount: number;
  amount_paid?: number;
  paid?: boolean;
}

export function participantPaidAmount(participant: ContributionParticipant): number {
  if (typeof participant.amount_paid === "number") {
    return Math.max(0, participant.amount_paid);
  }
  return participant.paid ? participant.amount : 0;
}

export function outstandingContribution(participant: ContributionParticipant): number {
  const paid = participantPaidAmount(participant);
  return Math.max(0, participant.amount - paid);
}

export function contributionPaymentStatus(
  participant: ContributionParticipant
): "paid" | "partial" | "unpaid" {
  if (participant.paid) return "paid";
  const paid = participantPaidAmount(participant);
  if (paid <= 0) return "unpaid";
  return paid >= participant.amount ? "paid" : "partial";
}

export function validateContributionAmount(
  amount: number,
  outstanding: number,
  allowPartial: boolean
): string | null {
  if (!Number.isFinite(amount) || amount <= 0) {
    return "Enter a positive contribution amount.";
  }
  if (!allowPartial && amount + 1e-8 < outstanding) {
    return "A full contribution is required for this split.";
  }
  if (amount > outstanding + 1e-8) {
    return "Payment amount cannot exceed your outstanding balance.";
  }
  return null;
}
