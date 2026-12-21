import {
  contributionPaymentStatus,
  outstandingContribution,
  participantPaidAmount,
  validateContributionAmount,
} from "../src/utils/splitContribution";

describe("split contribution calculations", () => {
  it("calculates paid and outstanding amounts", () => {
    const participant = { amount: 20000, amount_paid: 5000 };
    expect(participantPaidAmount(participant)).toBe(5000);
    expect(outstandingContribution(participant)).toBe(15000);
  });

  it("derives paid, partial, and unpaid statuses", () => {
    expect(contributionPaymentStatus({ amount: 100, amount_paid: 100 })).toBe("paid");
    expect(contributionPaymentStatus({ amount: 100, amount_paid: 25 })).toBe("partial");
    expect(contributionPaymentStatus({ amount: 100 })).toBe("unpaid");
  });

  it("rejects amounts above outstanding and invalid values", () => {
    expect(validateContributionAmount(500, 400, true)).toContain("cannot exceed");
    expect(validateContributionAmount(0, 400, true)).toContain("positive");
  });

  it("requires full payment when partial payments are disabled", () => {
    expect(validateContributionAmount(100, 400, false)).toContain("full contribution");
  });

  it("allows valid partial payments", () => {
    expect(validateContributionAmount(100, 400, true)).toBeNull();
  });
});
