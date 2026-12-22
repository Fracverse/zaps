import {
  fetchCircleMemberProfile,
  fetchCircleMembers,
  fetchMemberContributions,
} from "../src/services/circleMembers";
import { apiFetch } from "../src/services/api";
import {
  contributionStatusMeta,
  memberDisplayName,
  memberListError,
  mergeMembers,
} from "../src/utils/circleMembers";
import { CircleRequestError } from "../src/services/circleRequest";
import type { CircleMember } from "../src/types/circleMember";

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

function member(address: string): CircleMember {
  return {
    address,
    username: null,
    display_name: null,
    avatar_url: null,
    role: "member",
    contribution_status: null,
    joined_at: null,
  };
}

describe("fetchCircleMembers (#1164)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("requests one page and normalises roles, statuses and profile fields", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({
        members: [
          {
            address: "GOWNER",
            username: "ada",
            display_name: "Ada L",
            avatar_url: "https://img/ada.png",
            role: "Owner",
            contribution_status: "paid",
            joined_at: "2026-11-01T00:00:00Z",
            total_contributed: "5000",
          },
          { address: "GMOD", role: "moderator", contribution_status: "late" },
          { address: "GBOB", role: "something-else", contribution_status: "?" },
          { username: "no-address" },
        ],
        total: 45,
      })
    );

    const page = await fetchCircleMembers("c-1", { page: 2, perPage: 20 });

    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("/api/circles/c-1/members?");
    expect(url).toContain("page=2");
    expect(url).toContain("per_page=20");
    expect(
      page.members.map((m) => [m.address, m.role, m.contribution_status])
    ).toEqual([
      ["GOWNER", "admin", "up_to_date"],
      ["GMOD", "moderator", "overdue"],
      ["GBOB", "member", null],
    ]);
    expect(page.total).toBe(45);
    expect(page.has_more).toBe(true);
    // Financial totals are never carried into the view model.
    expect(JSON.stringify(page)).not.toContain("5000");
  });

  it("works with the backend's current shape (address, total_contributed, joined_at)", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({
        members: [
          {
            address: "GABCDEFGHIJKLMNOP",
            total_contributed: "10",
            joined_at: "2026-11-01T00:00:00Z",
          },
        ],
      })
    );

    const page = await fetchCircleMembers("c-1");
    expect(page.members).toHaveLength(1);
    expect(page.members[0].role).toBe("member");
    expect(page.total).toBeNull();
    expect(page.has_more).toBe(false);
    expect(memberDisplayName(page.members[0])).toBe("GABCDE...MNOP");
  });

  it("stops paging once every member has been loaded", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ members: [{ address: "G1" }], total: 1 })
    );
    expect(
      (await fetchCircleMembers("c-1", { page: 1, perPage: 20 })).has_more
    ).toBe(false);
  });
});

describe("member list helpers (#1164)", () => {
  it("merges pages without duplicating a member", () => {
    const merged = mergeMembers(
      [member("A"), member("B")],
      [member("B"), member("C")]
    );
    expect(merged.map((m) => m.address)).toEqual(["A", "B", "C"]);
  });

  it("prefers display name, then @username, then the short address", () => {
    expect(
      memberDisplayName({ display_name: "Ada", username: "ada", address: "G1" })
    ).toBe("Ada");
    expect(
      memberDisplayName({ display_name: null, username: "ada", address: "G1" })
    ).toBe("@ada");
    expect(contributionStatusMeta("overdue").label).toBe("Overdue");
  });

  it("explains a privacy refusal for non-members", () => {
    const info = memberListError(
      new CircleRequestError("not_member", 403, { error: "not_member" })
    );
    expect(info.title).toBe("Members only");
    expect(info.retryable).toBe(false);
  });
});

describe("member profile service (#1165)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("loads a member profile from the backend", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({
        address: "GADA",
        username: "ada",
        display_name: "Ada L",
        role: "admin",
        joined_at: "2026-11-01T00:00:00Z",
        total_contributed: "999",
      })
    );

    const result = await fetchCircleMemberProfile("c-1", "GADA");
    expect(String(mockApiFetch.mock.calls[0][0])).toContain(
      "/api/circles/c-1/members/GADA"
    );
    expect(result).toMatchObject({
      available: true,
      profile: { username: "ada", role: "admin" },
    });
    expect(JSON.stringify(result)).not.toContain("999");
  });

  it.each([403, 404, 405, 410])(
    "reports the profile as unavailable on HTTP %i",
    async (status) => {
      mockApiFetch.mockResolvedValueOnce(
        jsonResponse({ error: "not_found" }, status)
      );
      await expect(fetchCircleMemberProfile("c-1", "GX")).resolves.toEqual({
        available: false,
      });
    }
  );

  it("still throws on a server failure so it can be retried", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ error: "internal" }, 500)
    );
    await expect(fetchCircleMemberProfile("c-1", "GX")).rejects.toMatchObject({
      statusCode: 500,
    });
  });

  it("keeps only display fields of a member's contributions", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({
        contributions: [
          {
            id: "k-1",
            amount: "100",
            asset: "USDC",
            status: "confirmed",
            is_late: true,
            created_at: "2026-11-02T00:00:00Z",
            tx_hash: "deadbeef",
            destination: "GDEST",
            reference: "memo-1",
            failure_reason: "nope",
          },
          { id: "broken" },
        ],
      })
    );

    const items = await fetchMemberContributions("c-1", "GADA", 5);
    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("/api/circles/c-1/contributions?");
    expect(url).toContain("member=GADA");
    expect(items).toEqual([
      {
        id: "k-1",
        amount: "100",
        asset: "USDC",
        status: "confirmed",
        is_late: true,
        created_at: "2026-11-02T00:00:00Z",
      },
    ]);
    expect(JSON.stringify(items)).not.toMatch(/deadbeef|GDEST|memo-1|nope/);
  });
});
