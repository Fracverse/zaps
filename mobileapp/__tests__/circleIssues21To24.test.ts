import {
  fetchCircleMembershipRequests,
  fetchCircleNotifications,
  fetchCirclePayoutHistory,
  fetchCirclePayoutStatus,
  fetchCircleUnreadNotificationCount,
  fetchMyMembershipRequest,
  fetchPayoutEligibility,
  markAllCircleNotificationsRead,
  markCircleNotificationRead,
  reviewCircleMembershipRequest,
  submitCirclePayoutRequest,
  submitMembershipRequest,
} from "../src/services/circleService";
import { apiFetch } from "../src/services/api";
import {
  MAX_STELLAR_STROOPS,
  canSubmitMembershipRequest,
  filterPayoutsByStatus,
  formatStroopsToDecimal,
  getNotificationVisualMeta,
  isValidStellarDestination,
  isValidStellarTxHash,
  markNotificationReadInList,
  mergeUniqueById,
  parseDecimalToStroops,
  resolveNotificationCategory,
  resolveNotificationRoute,
  upsertMembershipRequest,
  validatePayoutRequest,
} from "../src/utils/circleOperations";
import type {
  CircleMembershipRequest,
  CircleNotification,
  CirclePayoutEligibility,
  CirclePayoutRecord,
  CirclePreview,
} from "../src/types/circle";

jest.mock("../src/services/api", () => ({
  apiFetch: jest.fn(),
}));

const mockApiFetch = jest.mocked(apiFetch);

function jsonResponse(body: unknown, status = 200): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: jest.fn().mockResolvedValue(body),
  } as unknown as Response;
}

const VALID_G_ADDR =
  "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGZ";
const VALID_M_ADDR =
  "MA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJUAAAAAAAAAAAAGZFQ";
const VALID_C_ADDR =
  "CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC";
const VALID_TX_HASH =
  "6391dd190f15f7d1665ba53c63842e368f485651a53d8d852ed442a446d1c69a";

const baseCircle: CirclePreview = {
  id: "circle-1",
  name: "Lagos Builders Circle",
  description: "Shared treasury.",
  objective: "Fund community projects.",
  goal_amount: "100000",
  currency: "USDC",
  progress_amount: "45000",
  contribution_amount: "500",
  contribution_frequency: "WEEKLY",
  contribution_rules: "Weekly contribution required.",
  membership_restrictions: "Approval required.",
  visibility: "PUBLIC",
  member_count: 5,
  member_limit: 20,
  is_member: false,
  can_join: false,
  join_unavailable_reason: null,
  owner_username: "founder",
  created_at: "2026-12-01T10:00:00Z",
  requires_approval: true,
};

const baseEligibility: CirclePayoutEligibility = {
  circle_id: "circle-1",
  can_request_payout: true,
  unavailable_reason: null,
  available_balance: "2500.5000000",
  reserved_balance: "200.0000000",
  min_payout: "50",
  max_payout: "1500",
  currency: "USDC",
  asset: "USDC",
  required_threshold: 2,
  allowed_methods: ["STELLAR_WALLET", "BANK_TRANSFER"],
  withdrawal_permissions: "Active members with 2-of-3 approver threshold",
};

describe("Stellar & Pagination Primitives", () => {
  it("parses decimal amounts into exact 7-decimal BigInt stroops and formats back", () => {
    expect(parseDecimalToStroops("1")).toBe(10_000_000n);
    expect(parseDecimalToStroops("12.3456789")).toBe(123_456_789n);
    expect(parseDecimalToStroops("0.0000001")).toBe(1n);
    expect(parseDecimalToStroops("922337203685.4775807")).toBe(
      MAX_STELLAR_STROOPS
    );
    // Rejects > i64::MAX stroops, > 7 decimal places, negatives, invalid strings
    expect(parseDecimalToStroops("922337203685.4775808")).toBeNull();
    expect(parseDecimalToStroops("0.00000001")).toBeNull();
    expect(parseDecimalToStroops("-10")).toBeNull();
    expect(parseDecimalToStroops("1e5")).toBeNull();
    expect(parseDecimalToStroops("")).toBeNull();

    expect(formatStroopsToDecimal("5002500000")).toBe("500.25");
    expect(formatStroopsToDecimal(10_000_000n)).toBe("1");
    expect(formatStroopsToDecimal("1")).toBe("0.0000001");
  });

  it("validates Stellar SEP-0023 StrKey destinations (G, M, C) with real CRC16-XModem and 64-hex tx hashes", () => {
    expect(isValidStellarDestination(VALID_G_ADDR)).toBe(true);
    expect(isValidStellarDestination(VALID_M_ADDR)).toBe(true);
    expect(isValidStellarDestination(VALID_C_ADDR)).toBe(true);
    // Corrupted final checksum character must fail CRC16-XModem verification
    expect(
      isValidStellarDestination(
        "GA7QYNF7SOWQ3GLR2BGMZEHXAVIRZA4KVWLTJJFC7MGXUA74P7UJVSGA"
      )
    ).toBe(false);
    expect(isValidStellarDestination("S1234")).toBe(false);
    expect(isValidStellarDestination("not-an-address")).toBe(false);

    expect(isValidStellarTxHash(VALID_TX_HASH)).toBe(true);
    expect(isValidStellarTxHash("abcd")).toBe(false);
    expect(isValidStellarTxHash(`${VALID_TX_HASH}0`)).toBe(false);
  });

  it("deduplicates paginated items in O(n + m) preserving order", () => {
    const existing = [{ id: "1" }, { id: "2" }];
    const incoming = [{ id: "2" }, { id: "3" }, { id: "3" }];
    expect(mergeUniqueById(existing, incoming)).toEqual([
      { id: "1" },
      { id: "2" },
      { id: "3" },
    ]);
  });
});

describe("Issue #1178 — Circle Membership Requests", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("allows requesting membership when eligible and blocks duplicate pending requests", () => {
    expect(canSubmitMembershipRequest(baseCircle, null, false)).toEqual({
      allowed: true,
      reason: null,
    });
    expect(canSubmitMembershipRequest(baseCircle, "PENDING", false).allowed).toBe(
      false
    );
    expect(canSubmitMembershipRequest(baseCircle, null, true).allowed).toBe(false);
    expect(
      canSubmitMembershipRequest({ ...baseCircle, is_member: true }, null, false)
        .allowed
    ).toBe(false);
    expect(
      canSubmitMembershipRequest(
        { ...baseCircle, member_count: 20, member_limit: 20 },
        null,
        false
      ).allowed
    ).toBe(false);
  });

  it("submits, retrieves, lists, and reviews membership requests via backend APIs", async () => {
    const createdPayload = {
      id: "req-1",
      circle_id: "circle-1",
      username: "ada",
      status: "pending",
      message: "Happy to contribute weekly",
      requested_at: "2026-12-19T12:00:00Z",
    };

    mockApiFetch
      .mockResolvedValueOnce(jsonResponse(createdPayload, 201))
      .mockResolvedValueOnce(jsonResponse(createdPayload, 200))
      .mockResolvedValueOnce(
        jsonResponse({
          requests: [createdPayload],
          page: 1,
          per_page: 20,
          has_more: false,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({ request_id: "req-1", status: "approved" })
      );

    const submitted = await submitMembershipRequest(
      "circle-1",
      "Happy to contribute weekly"
    );
    expect(submitted.status).toBe("PENDING");

    const mine = await fetchMyMembershipRequest("circle-1");
    expect(mine?.id).toBe("req-1");

    const page = await fetchCircleMembershipRequests("circle-1", {
      status: "PENDING",
      page: 1,
      perPage: 20,
    });
    expect(page.requests).toHaveLength(1);
    expect(page.has_more).toBe(false);

    const reviewed = await reviewCircleMembershipRequest(
      "circle-1",
      "req-1",
      true,
      "Welcome aboard"
    );
    expect(reviewed.status).toBe("APPROVED");

    const updatedList = upsertMembershipRequest(page.requests, {
      ...page.requests[0],
      status: "APPROVED",
    } as CircleMembershipRequest);
    expect(updatedList[0].status).toBe("APPROVED");
  });

  it("returns null when the caller has no existing membership request (404)", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ error: "request_not_found" }, 404)
    );
    await expect(fetchMyMembershipRequest("circle-1")).resolves.toBeNull();
  });
});

describe("Issue #1179 — Circle Payout Request Screen", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("validates permissions, available funds, circle rules, Stellar address, and metadata", () => {
    const valid = validatePayoutRequest(
      {
        amount: "500.25",
        destination_wallet: VALID_G_ADDR,
        purpose: "Vendor Payment",
        description: "Invoice #401 for venue booking",
        payout_method: "STELLAR_WALLET",
      },
      baseEligibility
    );
    expect(valid.isValid).toBe(true);

    // Permission denied
    const denied = validatePayoutRequest(
      {
        amount: "500",
        destination_wallet: VALID_G_ADDR,
        purpose: "Vendor Payment",
        description: "Details",
        payout_method: "STELLAR_WALLET",
      },
      { ...baseEligibility, can_request_payout: false }
    );
    expect(denied.isValid).toBe(false);
    expect(denied.errors.permission).toBeTruthy();

    // Exceeds available funds
    const overBalance = validatePayoutRequest(
      {
        amount: "3000",
        destination_wallet: VALID_G_ADDR,
        purpose: "Vendor Payment",
        description: "Details",
        payout_method: "STELLAR_WALLET",
      },
      baseEligibility
    );
    expect(overBalance.isValid).toBe(false);
    expect(overBalance.errors.amount).toContain("exceeds available");

    // Exceeds circle max_payout rule
    const overRuleMax = validatePayoutRequest(
      {
        amount: "1800",
        destination_wallet: VALID_G_ADDR,
        purpose: "Vendor Payment",
        description: "Details",
        payout_method: "STELLAR_WALLET",
      },
      baseEligibility
    );
    expect(overRuleMax.isValid).toBe(false);
    expect(overRuleMax.errors.amount).toContain("Maximum payout");

    // Below circle min_payout rule
    const underRuleMin = validatePayoutRequest(
      {
        amount: "10",
        destination_wallet: VALID_G_ADDR,
        purpose: "Vendor Payment",
        description: "Details",
        payout_method: "STELLAR_WALLET",
      },
      baseEligibility
    );
    expect(underRuleMin.isValid).toBe(false);
    expect(underRuleMin.errors.amount).toContain("Minimum payout");

    // Invalid Stellar wallet
    const badWallet = validatePayoutRequest(
      {
        amount: "100",
        destination_wallet: "0x1234567890",
        purpose: "Vendor Payment",
        description: "Details",
        payout_method: "STELLAR_WALLET",
      },
      baseEligibility
    );
    expect(badWallet.isValid).toBe(false);
    expect(badWallet.errors.destination_wallet).toContain("Stellar address");

    // Disallowed method
    const badMethod = validatePayoutRequest(
      {
        amount: "100",
        destination_wallet: "08012345678",
        purpose: "Vendor Payment",
        description: "Details",
        payout_method: "MOBILE_MONEY",
      },
      baseEligibility
    );
    expect(badMethod.isValid).toBe(false);
    expect(badMethod.errors.payout_method).toBeTruthy();
  });

  it("fetches eligibility, submits payout request, and retrieves live status", async () => {
    mockApiFetch
      .mockResolvedValueOnce(jsonResponse(baseEligibility))
      .mockResolvedValueOnce(
        jsonResponse({ request_id: 7, status: "pending" }, 201)
      )
      .mockResolvedValueOnce(
        jsonResponse({
          request_id: 7,
          status: "approved",
          current_approvals: 2,
          required_threshold: 2,
          approvers: [VALID_G_ADDR, VALID_C_ADDR],
          is_executed: false,
        })
      );

    const eligibility = await fetchPayoutEligibility("circle-1");
    expect(eligibility.can_request_payout).toBe(true);

    const created = await submitCirclePayoutRequest("circle-1", {
      amount: "250",
      destination_wallet: VALID_G_ADDR,
      purpose: "Goal Disbursement",
      description: "Final sprint disbursement",
      payout_method: "STELLAR_WALLET",
      asset: "USDC",
    });
    expect(created.request_id).toBe(7);
    expect(created.payout_status).toBe("PENDING");
    // Verifies i64 stroops serialization for backend POST /api/circles/:id/payout
    const postCall = mockApiFetch.mock.calls[1];
    expect(JSON.parse(String(postCall[1]?.body)).amount).toBe("2500000000");

    const status = await fetchCirclePayoutStatus("circle-1", 7, {
      destination_wallet: VALID_G_ADDR,
      amount: "250",
      asset: "USDC",
    });
    expect(status.approval_status).toBe("APPROVED");
    expect(status.current_approvals).toBe(2);
    expect(status.required_threshold).toBe(2);
  });

  it("falls back to GET /api/circles/:id when /payout-eligibility returns 404 and honors is_executed", async () => {
    mockApiFetch
      .mockResolvedValueOnce(jsonResponse({ error: "not_found" }, 404))
      .mockResolvedValueOnce(
        jsonResponse({
          id: "circle-1",
          caller_is_member: true,
          balance: "5000000000",
          reserved: "1000000000",
          max_payout: "2000000000",
          threshold: 2,
          token: VALID_C_ADDR,
        })
      )
      .mockResolvedValueOnce(
        jsonResponse({
          request_id: 9,
          status: "approved",
          current_approvals: 2,
          required_threshold: 2,
          approvers: [VALID_G_ADDR],
          is_executed: true,
        })
      );

    const derived = await fetchPayoutEligibility("circle-1");
    expect(derived.can_request_payout).toBe(true);
    expect(derived.available_balance).toBe("400");
    expect(derived.reserved_balance).toBe("100");
    expect(derived.max_payout).toBe("200");
    expect(derived.asset).toBe(VALID_C_ADDR);

    const executedStatus = await fetchCirclePayoutStatus("circle-1", 9, {
      destination_wallet: VALID_G_ADDR,
      amount: "100",
    });
    expect(executedStatus.payout_status).toBe("COMPLETED");
  });
});

describe("Issue #1180 — Circle Payout History", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("retrieves paginated payout records, filters statuses, and enforces member authorization", async () => {
    const records: CirclePayoutRecord[] = [
      {
        id: "p-1",
        request_id: 1,
        circle_id: "circle-1",
        recipient: VALID_G_ADDR,
        recipient_username: "chidi",
        amount: "400",
        currency: "USDC",
        transaction_reference: VALID_TX_HASH,
        approval_status: "APPROVED",
        payout_status: "COMPLETED",
        current_approvals: 2,
        required_threshold: 2,
        approvers: [VALID_G_ADDR],
        created_at: "2026-12-10T10:00:00Z",
      },
      {
        id: "p-2",
        request_id: 2,
        circle_id: "circle-1",
        recipient: VALID_M_ADDR,
        amount: "150",
        currency: "USDC",
        transaction_reference: null,
        approval_status: "PENDING",
        payout_status: "PENDING",
        current_approvals: 1,
        required_threshold: 2,
        approvers: [VALID_G_ADDR],
        created_at: "2026-12-18T10:00:00Z",
      },
      {
        id: "p-3",
        request_id: 3,
        circle_id: "circle-1",
        recipient: VALID_C_ADDR,
        amount: "900",
        currency: "USDC",
        transaction_reference: null,
        approval_status: "REJECTED",
        payout_status: "REJECTED",
        current_approvals: 0,
        required_threshold: 2,
        approvers: [],
        created_at: "2026-12-17T10:00:00Z",
      },
    ];

    mockApiFetch
      .mockResolvedValueOnce(
        jsonResponse({
          payouts: records,
          page: 1,
          per_page: 20,
          has_more: false,
          total: 3,
        })
      )
      .mockResolvedValueOnce(jsonResponse({ error: "not_member" }, 403));

    const history = await fetchCirclePayoutHistory("circle-1", {
      page: 1,
      perPage: 20,
    });
    expect(history.payouts).toHaveLength(3);
    expect(filterPayoutsByStatus(history.payouts, "COMPLETED")).toHaveLength(1);
    expect(filterPayoutsByStatus(history.payouts, "PENDING")).toHaveLength(1);
    expect(filterPayoutsByStatus(history.payouts, "REJECTED")).toHaveLength(1);

    await expect(fetchCirclePayoutHistory("circle-private")).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});

describe("Issue #1181 — Circle Notification Center", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  const makeNotification = (
    overrides: Partial<CircleNotification>
  ): CircleNotification => ({
    id: "n-1",
    circle_id: "circle-1",
    notification_type: "invitation",
    title: "Circle update",
    body: "Details",
    metadata: {},
    is_read: false,
    created_at: "2026-12-19T12:00:00Z",
    ...overrides,
  });

  it("classifies all 9 required notification categories and resolves navigation targets", () => {
    const cases: Array<{
      n: CircleNotification;
      expectedCategory: string;
      expectedPath: string;
    }> = [
      {
        n: makeNotification({ notification_type: "invitation" }),
        expectedCategory: "invitation",
        expectedPath: "/circles/circle-1",
      },
      {
        n: makeNotification({ notification_type: "membership_change" }),
        expectedCategory: "new_member",
        expectedPath: "/circles/circle-1/activity",
      },
      {
        n: makeNotification({ notification_type: "contribution" }),
        expectedCategory: "contribution",
        expectedPath: "/circles/circle-1/activity",
      },
      {
        n: makeNotification({
          notification_type: "contribution_reminder",
        }),
        expectedCategory: "contribution_reminder",
        expectedPath: "/circles/circle-1/contribute",
      },
      {
        n: makeNotification({
          notification_type: "comment",
          metadata: { activity_id: "act-42" },
        }),
        expectedCategory: "comment_reaction",
        expectedPath: "/circles/circle-1/activity",
      },
      {
        n: makeNotification({ notification_type: "reaction" }),
        expectedCategory: "comment_reaction",
        expectedPath: "/circles/circle-1/activity",
      },
      {
        n: makeNotification({ notification_type: "goal_completed" }),
        expectedCategory: "goal_completed",
        expectedPath: "/circles/circle-1/activity",
      },
      {
        n: makeNotification({
          notification_type: "payout_request",
          metadata: { request_id: 9 },
        }),
        expectedCategory: "payout_request",
        expectedPath: "/circles/circle-1/payout-history",
      },
      {
        n: makeNotification({ notification_type: "payout_approval" }),
        expectedCategory: "payout_approval",
        expectedPath: "/circles/circle-1/payout-history",
      },
      {
        n: makeNotification({
          notification_type: "announcement",
          metadata: { subtype: "rule_change" },
        }),
        expectedCategory: "rule_change",
        expectedPath: "/circles/circle-1/rules",
      },
    ];

    for (const testCase of cases) {
      expect(resolveNotificationCategory(testCase.n)).toBe(
        testCase.expectedCategory
      );
      expect(getNotificationVisualMeta(testCase.n).label).toBeTruthy();
      expect(resolveNotificationRoute(testCase.n)?.pathname).toBe(
        testCase.expectedPath
      );
    }
  });

  it("retrieves paginated notifications, unread counts, and marks items as read", async () => {
    const sample = makeNotification({ id: "notif-1", is_read: false });
    mockApiFetch
      .mockResolvedValueOnce(
        jsonResponse({
          notifications: [sample],
          page: 1,
          per_page: 20,
        })
      )
      .mockResolvedValueOnce(jsonResponse({ unread_count: 3 }))
      .mockResolvedValueOnce(jsonResponse({}, 204))
      .mockResolvedValueOnce(jsonResponse({ updated: 3 }));

    const page = await fetchCircleNotifications({ page: 1, perPage: 20 });
    expect(page.notifications).toHaveLength(1);
    expect(page.has_more).toBe(false);

    const unread = await fetchCircleUnreadNotificationCount();
    expect(unread).toBe(3);

    await expect(markCircleNotificationRead("notif-1")).resolves.toBeUndefined();
    await expect(markAllCircleNotificationsRead()).resolves.toBe(3);

    const marked = markNotificationReadInList(page.notifications, "notif-1");
    expect(marked.changed).toBe(true);
    expect(marked.items[0].is_read).toBe(true);

    // No-op when already read
    const secondMark = markNotificationReadInList(marked.items, "notif-1");
    expect(secondMark.changed).toBe(false);
  });
});
