import {
  MISSING_CIRCLE_ERROR,
  circleErrorMessage,
  logCircleError,
  toCircleErrorInfo,
} from "../src/utils/circleErrors";

const withStatus = (statusCode: number, message: string) =>
  Object.assign(new Error(message), { statusCode });

describe("toCircleErrorInfo", () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it.each([
    [401, "unauthorized", "Sign in required"],
    [403, "forbidden", "Not allowed"],
    [404, "not_found", "Not found"],
    [409, "conflict", "Couldn't complete that"],
    [429, "rate_limited", "Too many requests"],
    [500, "server", "Something went wrong"],
    [503, "server", "Something went wrong"],
  ])("maps HTTP %i to %s", (status, kind, title) => {
    const info = toCircleErrorInfo(
      withStatus(status, "Request failed (HTTP " + status + ").")
    );
    expect(info.kind).toBe(kind);
    expect(info.title).toBe(title);
    expect(info.statusCode).toBe(status);
  });

  it("maps a network failure to an offline message that is retryable", () => {
    const info = toCircleErrorInfo(new TypeError("Network request failed"));
    expect(info.kind).toBe("network");
    expect(info.title).toBe("You're offline");
    expect(info.retryable).toBe(true);
  });

  it("maps a known backend code to fixed copy, even when the message is the bare code", () => {
    const info = toCircleErrorInfo(withStatus(409, "already_member"));
    expect(info.message).toBe("You are already a member of this circle.");
    expect(info.retryable).toBe(false);
  });

  it("maps invitation_expired from a 410-style body to the invitation copy", () => {
    const info = toCircleErrorInfo({
      statusCode: 400,
      body: { error: "invitation_expired" },
    });
    expect(info.message).toBe(
      "This invitation has expired. Ask the circle owner for a new one."
    );
  });

  it("keeps transaction_failed retryable because a retry can succeed", () => {
    const info = toCircleErrorInfo(withStatus(500, "transaction_failed"));
    expect(info.message).toMatch(/did not go through/);
    expect(info.retryable).toBe(true);
  });

  it("never shows raw stack traces, SQL or internal messages", () => {
    const raw = [
      new Error(
        "SQLSTATE 23505: duplicate key value violates unique constraint circle_members_pkey\n    at pg.query (/srv/app/db.js:10:5)"
      ),
      withStatus(500, "panic: index out of bounds at src/api/circles.rs:42"),
      withStatus(400, "Error: ECONNREFUSED 10.0.0.5:5432"),
      new TypeError("Cannot read properties of undefined (reading 'id')"),
      withStatus(418, "Traceback (most recent call last): secret=abc123"),
    ];
    for (const error of raw) {
      const { message, title } = toCircleErrorInfo(error);
      const shown = `${title} ${message}`;
      expect(shown).not.toMatch(
        /SQL|stack|panic|ECONN|Traceback|circles\.rs|srv\/|secret|undefined|at pg|10\.0\.0\.5|Cannot read/i
      );
    }
  });

  it("does not show an unknown server code as copy", () => {
    const info = toCircleErrorInfo(withStatus(400, "some_internal_flag_xyz"));
    expect(info.message).toBe("We couldn't complete that. Please try again.");
  });

  it("falls back to generic copy for unrecognised errors", () => {
    expect(toCircleErrorInfo("boom").kind).toBe("unknown");
    expect(toCircleErrorInfo(null).message).toBe(
      "We couldn't complete that. Please try again."
    );
  });

  it("classifies a JSON parse failure as an invalid response", () => {
    const info = toCircleErrorInfo(
      new SyntaxError("Unexpected token < in JSON")
    );
    expect(info.kind).toBe("invalid_response");
    expect(info.message).not.toMatch(/JSON|Unexpected token/);
  });

  it("exposes a fixed copy for a missing circle id", () => {
    expect(MISSING_CIRCLE_ERROR.title).toBe("Circle not found");
    expect(MISSING_CIRCLE_ERROR.retryable).toBe(false);
  });
});

describe("logging", () => {
  it("logs the raw detail for developers instead of returning it", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    const raw = new Error("SQLSTATE 23505 internal");
    const message = circleErrorMessage(raw, "circle test");
    expect(message).not.toMatch(/SQLSTATE/);
    expect(warn).toHaveBeenCalledWith(
      "[circles] circle test failed",
      expect.objectContaining({ message: "SQLSTATE 23505 internal" })
    );
    warn.mockRestore();
  });

  it("logs non-Error values under a value key", () => {
    const warn = jest.spyOn(console, "warn").mockImplementation(() => {});
    logCircleError("circle test", { detail: 1 });
    expect(warn).toHaveBeenCalledWith("[circles] circle test failed", {
      value: { detail: 1 },
    });
    warn.mockRestore();
  });
});
