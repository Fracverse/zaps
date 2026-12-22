import {
  acceptInvitation,
  createCircleInviteLink,
  declineInvitation,
  fetchCircleInvitations,
  fetchMyInvitations,
  inviteCircleUser,
  redeemInvitationLink,
  searchInvitableUsers,
} from "../src/services/circleInvitations";
import { apiFetch } from "../src/services/api";
import {
  buildInviteQuery,
  describeInviteError,
  formatInvitationExpiry,
  inviteeLabel,
  invitationStatusMeta,
} from "../src/utils/circleInvitations";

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

describe("buildInviteQuery", () => {
  it("strips the @ from usernames and rejects too-short input", () => {
    expect(buildInviteQuery("username", " @alice ")).toEqual({
      ok: true,
      query: "alice",
    });
    expect(buildInviteQuery("username", "a")).toMatchObject({ ok: false });
  });

  it("lowercases valid emails and rejects malformed ones", () => {
    expect(buildInviteQuery("email", " Bob@Example.com ")).toEqual({
      ok: true,
      query: "bob@example.com",
    });
    expect(buildInviteQuery("email", "not-an-email")).toMatchObject({
      ok: false,
    });
  });

  it("normalises phone numbers and rejects short ones", () => {
    expect(buildInviteQuery("phone", "+234 801-234 5678")).toEqual({
      ok: true,
      query: "+2348012345678",
    });
    expect(buildInviteQuery("phone", "12345")).toMatchObject({ ok: false });
  });
});

describe("circle invitation service", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("searches users scoped to the circle", async () => {
    const page = { users: [], total: 0, page: 1, per_page: 20 };
    mockApiFetch.mockResolvedValueOnce(jsonResponse(page));

    await expect(searchInvitableUsers("c-1", "alice")).resolves.toEqual(page);
    const url = String(mockApiFetch.mock.calls[0][0]);
    expect(url).toContain("/api/circles/users/search?");
    expect(url).toContain("circle_id=c-1");
    expect(url).toContain("q=alice");
  });

  it("sends a direct invitation addressed to the user's address", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ invitation: { id: "i-1" }, reused_existing: false }, 201)
    );

    await inviteCircleUser("c-1", "GABC");
    const [url, init] = mockApiFetch.mock.calls[0];
    expect(String(url)).toContain("/api/circles/c-1/invitations");
    expect(init).toMatchObject({ method: "POST" });
    expect(JSON.parse(String(init?.body))).toEqual({ invitee: "GABC" });
  });

  it("creates a link invitation without an invitee", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse(
        { invitation: { id: "i-2" }, token: "t", web_fallback: "https://x" },
        201
      )
    );

    const created = await createCircleInviteLink("c-1");
    expect(created.web_fallback).toBe("https://x");
    expect(JSON.parse(String(mockApiFetch.mock.calls[0][1]?.body))).toEqual({});
  });

  it("lists invitations with an optional status filter", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ invitations: [], total: 0, page: 1, per_page: 50 })
    );
    await fetchCircleInvitations("c-1", { status: "pending" });
    expect(String(mockApiFetch.mock.calls[0][0])).toContain("status=pending");
  });

  it("turns backend rejection codes into clear feedback", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ error: "already_member" }, 409)
    );
    const error = await inviteCircleUser("c-1", "GABC").catch((e) => e);
    expect(describeInviteError(error)).toBe(
      "You are already a member of this circle."
    );

    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ error: "invalid_invitee" }, 400)
    );
    const invalid = await inviteCircleUser("c-1", "bad address").catch(
      (e) => e
    );
    expect(describeInviteError(invalid)).toMatch(/can't be invited/);

    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ error: "permission_denied" }, 403)
    );
    const denied = await inviteCircleUser("c-1", "GABC").catch((e) => e);
    expect(describeInviteError(denied)).toMatch(/admins and moderators/);
  });
});

describe("invitation presentation helpers", () => {
  it("labels invitees by known username, short address or link", () => {
    const known = {
      GABCDEFGHIJKLMNOP: {
        username: "alice",
        address: "GABCDEFGHIJKLMNOP",
        display_name: null,
        avatar_url: null,
      },
    };
    expect(
      inviteeLabel(
        { invite_type: "direct", invitee_address: "GABCDEFGHIJKLMNOP" },
        known
      )
    ).toBe("@alice");
    expect(
      inviteeLabel({
        invite_type: "direct",
        invitee_address: "GZZZZZZZZZZZZZZ",
      })
    ).toBe("GZZZZZ...ZZZZ");
    expect(inviteeLabel({ invite_type: "link", invitee_address: null })).toBe(
      "Shareable link"
    );
  });

  it("reports expiry and status labels", () => {
    const now = new Date("2026-12-01T00:00:00Z");
    expect(formatInvitationExpiry(null, now)).toBe("No expiry");
    expect(formatInvitationExpiry("2026-11-30T00:00:00Z", now)).toBe("Expired");
    expect(invitationStatusMeta("accepted").label).toBe("Accepted");
  });
});

describe("invitation response endpoints (#1163)", () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it("loads the caller's pending invitations", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ invitations: [{ id: "inv-1" }] })
    );
    await expect(fetchMyInvitations()).resolves.toEqual([{ id: "inv-1" }]);
    expect(String(mockApiFetch.mock.calls[0][0])).toContain(
      "/api/circles/invitations/mine"
    );
  });

  it("posts accept and decline to the invitation", async () => {
    mockApiFetch.mockResolvedValue(jsonResponse({ status: "accepted" }));
    await acceptInvitation("inv-1");
    await declineInvitation("inv-1");
    expect(String(mockApiFetch.mock.calls[0][0])).toContain(
      "/api/circles/invitations/inv-1/accept"
    );
    expect(String(mockApiFetch.mock.calls[1][0])).toContain(
      "/api/circles/invitations/inv-1/decline"
    );
  });

  it("sends a link token in the body, not the URL", async () => {
    mockApiFetch.mockResolvedValueOnce(jsonResponse({ status: "accepted" }));
    await redeemInvitationLink("secret-token");
    const [url, init] = mockApiFetch.mock.calls[0];
    expect(String(url)).not.toContain("secret-token");
    expect(JSON.parse(String(init?.body))).toEqual({ token: "secret-token" });
  });

  it("reports an expired invitation with the expiry copy", async () => {
    mockApiFetch.mockResolvedValueOnce(
      jsonResponse({ error: "invitation_expired" }, 410)
    );
    const error = await acceptInvitation("inv-1").catch((e) => e);
    expect(describeInviteError(error)).toMatch(/has expired/);
  });
});
