import { calculateSavingsProgress } from "../src/components/CircleSavingsProgress";
import {
  cancelCircleInvitation,
  fetchCircleAdminOverview,
  fetchCircleRules,
  postCircleAnnouncement,
  promoteCircleMember,
  removeCircleMember,
  reviewMembershipRequest,
  updateCircleSettings,
} from "../src/services/circleService";
import { apiFetch } from "../src/services/api";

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

describe("Circle Savings Goal Progress (#1174)", () => {
  it("calculates percentage and figures from verified contributions", () => {
    const progress = calculateSavingsProgress("2500", "10000");
    expect(progress).toEqual({
      raisedAmount: 2500,
      targetAmount: 10000,
      rawPercentage: 25,
      barWidthPercentage: 25,
      exceededTarget: false,
      surplusAmount: 0,
    });
  });

  it("handles goals that exceed 100% of their target", () => {
    const progress = calculateSavingsProgress("12500", "10000");
    expect(progress).toEqual({
      raisedAmount: 12500,
      targetAmount: 10000,
      rawPercentage: 125,
      barWidthPercentage: 100,
      exceededTarget: true,
      surplusAmount: 2500,
    });
  });
});

describe("Circle Rules, Settings, and Admin Controls (#1175, #1176, #1177)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("fetches active circle contribution rules (#1175)", async () => {
    const rules = {
      circle_id: "c1",
      min_contribution: "100",
      max_contribution: "1000",
      fixed_contribution: null,
      currency: "NGN",
      frequency: "WEEKLY",
      deadline: "2026-12-31",
      late_policy: "5% late fee",
      withdrawal_permissions: "Admin approval required",
      restricted_actions: ["Early withdrawal"],
      can_edit: false,
      updated_at: "2026-12-18",
    };
    mockApiFetch.mockResolvedValueOnce(jsonResponse(rules));

    await expect(fetchCircleRules("c1")).resolves.toEqual(rules);
  });

  it("validates and updates circle settings (#1176)", async () => {
    await expect(
      updateCircleSettings("c1", {
        name: "   ",
        description: "Desc",
        category: "Savings",
        visibility: "PUBLIC",
        member_limit: 20,
        membership_restrictions: "Verified only",
        contribution_amount: "500",
        contribution_frequency: "WEEKLY",
        contribution_rules: "Weekly",
      })
    ).rejects.toThrow("Circle name is required.");

    mockApiFetch.mockResolvedValueOnce(jsonResponse({ id: "c1", name: "Updated" }));
    await expect(
      updateCircleSettings("c1", {
        name: "Updated",
        description: "Desc",
        category: "Savings",
        visibility: "PRIVATE",
        member_limit: 20,
        membership_restrictions: "Verified only",
        contribution_amount: "500",
        contribution_frequency: "WEEKLY",
        contribution_rules: "Weekly",
      })
    ).resolves.toMatchObject({ id: "c1", name: "Updated" });
  });

  it("supports admin actions: overview, promote, remove, cancel invite, review request, and announcement (#1177)", async () => {
    mockApiFetch
      .mockResolvedValueOnce(
        jsonResponse({
          can_manage: true,
          supports_moderator_promotion: true,
          members: [],
          pending_invitations: [],
          membership_requests: [],
          announcements: [],
        })
      )
      .mockResolvedValueOnce(jsonResponse({}, 200))
      .mockResolvedValueOnce(jsonResponse({}, 200))
      .mockResolvedValueOnce(jsonResponse({}, 200))
      .mockResolvedValueOnce(jsonResponse({}, 200))
      .mockResolvedValueOnce(
        jsonResponse({
          id: "ann-1",
          title: "Milestone",
          body: "Reached 50%",
          created_at: "2026-12-18",
        })
      );

    await expect(fetchCircleAdminOverview("c1")).resolves.toMatchObject({
      can_manage: true,
    });
    await expect(promoteCircleMember("c1", "m1")).resolves.toBeUndefined();
    await expect(removeCircleMember("c1", "m2")).resolves.toBeUndefined();
    await expect(cancelCircleInvitation("c1", "inv1")).resolves.toBeUndefined();
    await expect(
      reviewMembershipRequest("c1", "req1", "APPROVE")
    ).resolves.toBeUndefined();
    await expect(
      postCircleAnnouncement("c1", "Milestone", "Reached 50%")
    ).resolves.toMatchObject({ id: "ann-1", title: "Milestone" });
  });
});
