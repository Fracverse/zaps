import {
  CIRCLE_ACTIVITY_EVENT_TYPES,
  CircleRealtimeError,
  createEventDeduper,
  isCircleActivityEvent,
  nextReconnectDelay,
  openCircleEventStream,
  parseSseChunk,
  type SseTransport,
  type SseTransportRequest,
} from "../src/services/circleRealtime";

/** A transport the test drives by hand: it records the request and exposes its callbacks. */
function fakeTransport() {
  const requests: SseTransportRequest[] = [];
  const aborted = jest.fn();
  const transport: SseTransport = (request) => {
    requests.push(request);
    return { abort: aborted };
  };
  return { transport, requests, aborted };
}

describe("parseSseChunk", () => {
  it("parses id, event and data fields", () => {
    const { messages, rest } = parseSseChunk(
      'id: 7\nevent: contribution.created\ndata: {"a":1}\n\n'
    );
    expect(rest).toBe("");
    expect(messages).toEqual([
      { id: "7", event: "contribution.created", data: '{"a":1}' },
    ]);
  });

  it("ignores heartbeat comments", () => {
    const { messages } = parseSseChunk(
      ": heartbeat\n\nid: 2\nevent: goal.created\ndata: {}\n\n"
    );
    expect(messages).toHaveLength(1);
    expect(messages[0].id).toBe("2");
  });

  it("keeps an incomplete trailing message buffered until it is complete", () => {
    const first = parseSseChunk("id: 3\nevent: payout.requested\nda");
    expect(first.messages).toHaveLength(0);
    const second = parseSseChunk(first.rest + 'ta: {"x":2}\n\n');
    expect(second.messages).toEqual([
      { id: "3", event: "payout.requested", data: '{"x":2}' },
    ]);
  });

  it("joins multi-line data and accepts CRLF line endings", () => {
    const { messages } = parseSseChunk(
      "id: 4\r\nevent: x\r\ndata: line1\r\ndata: line2\r\n\r\n"
    );
    expect(messages[0].data).toBe("line1\nline2");
  });
});

describe("nextReconnectDelay", () => {
  it("doubles from the base and never exceeds the cap", () => {
    expect(nextReconnectDelay(0, 1000, 30000)).toBe(1000);
    expect(nextReconnectDelay(1, 1000, 30000)).toBe(2000);
    expect(nextReconnectDelay(3, 1000, 30000)).toBe(8000);
    expect(nextReconnectDelay(10, 1000, 30000)).toBe(30000);
    expect(nextReconnectDelay(500, 1000, 30000)).toBe(30000);
  });
});

describe("createEventDeduper", () => {
  it("accepts an event id once and rejects repeats", () => {
    const deduper = createEventDeduper();
    expect(deduper.accept("10")).toBe(true);
    expect(deduper.accept("10")).toBe(false);
    expect(deduper.accept("11")).toBe(true);
  });

  it("bounds memory to the most recent ids", () => {
    const deduper = createEventDeduper(3);
    ["1", "2", "3", "4"].forEach((id) => deduper.accept(id));
    expect(deduper.size()).toBe(3);
    expect(deduper.accept("4")).toBe(false);
  });
});

describe("activity event types", () => {
  it("covers joins, contributions, comments, reactions, payouts and goals", () => {
    for (const type of [
      "member.joined",
      "contribution.created",
      "comment.created",
      "reaction.changed",
      "payout.requested",
      "goal.completed",
    ]) {
      expect(isCircleActivityEvent(type)).toBe(true);
    }
    expect(CIRCLE_ACTIVITY_EVENT_TYPES.has("circle.settings_updated")).toBe(
      false
    );
  });
});

describe("openCircleEventStream", () => {
  it("sends the bearer token and resume cursor to the circle events endpoint", () => {
    const { transport, requests } = fakeTransport();
    openCircleEventStream({
      circleId: "c-1",
      token: "tok",
      lastEventId: "41",
      transport,
      baseUrl: "https://api.test",
      onEvent: jest.fn(),
      onError: jest.fn(),
      onEnd: jest.fn(),
    });
    expect(requests[0].url).toBe("https://api.test/api/circles/c-1/events");
    expect(requests[0].headers.Authorization).toBe("Bearer tok");
    expect(requests[0].headers["Last-Event-ID"]).toBe("41");
  });

  it("decodes events and drops malformed payloads", () => {
    const { transport, requests } = fakeTransport();
    const onEvent = jest.fn();
    openCircleEventStream({
      circleId: "c-1",
      token: "tok",
      transport,
      onEvent,
      onError: jest.fn(),
      onEnd: jest.fn(),
    });
    requests[0].onChunk(
      'id: 1\nevent: goal.created\ndata: {"goal_id":"g"}\n\nid: 2\nevent: broken\ndata: {not json\n\n'
    );
    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEvent).toHaveBeenCalledWith({
      id: "1",
      type: "goal.created",
      payload: { goal_id: "g" },
    });
  });

  it("reports onOpen for a 2xx response", () => {
    const { transport, requests } = fakeTransport();
    const onOpen = jest.fn();
    openCircleEventStream({
      circleId: "c-1",
      token: "tok",
      transport,
      onOpen,
      onEvent: jest.fn(),
      onError: jest.fn(),
      onEnd: jest.fn(),
    });
    requests[0].onStatus(200);
    expect(onOpen).toHaveBeenCalledTimes(1);
  });

  it("treats 401 and 403 as fatal so the caller stops retrying", () => {
    for (const status of [401, 403]) {
      const { transport, requests, aborted } = fakeTransport();
      const onError = jest.fn();
      openCircleEventStream({
        circleId: "c-1",
        token: "expired",
        transport,
        onEvent: jest.fn(),
        onError,
        onEnd: jest.fn(),
      });
      requests[0].onStatus(status);
      expect(aborted).toHaveBeenCalled();
      const error = onError.mock.calls[0][0] as CircleRealtimeError;
      expect(error.statusCode).toBe(status);
      expect(error.fatal).toBe(true);
    }
  });

  it("treats a network failure as retryable", () => {
    const { transport, requests } = fakeTransport();
    const onError = jest.fn();
    openCircleEventStream({
      circleId: "c-1",
      token: "tok",
      transport,
      onEvent: jest.fn(),
      onError,
      onEnd: jest.fn(),
    });
    requests[0].onDone(new TypeError("Network request failed"));
    expect((onError.mock.calls[0][0] as CircleRealtimeError).fatal).toBe(false);
  });

  it("does not deliver events after close()", () => {
    const { transport, requests, aborted } = fakeTransport();
    const onEvent = jest.fn();
    const handle = openCircleEventStream({
      circleId: "c-1",
      token: "tok",
      transport,
      onEvent,
      onError: jest.fn(),
      onEnd: jest.fn(),
    });
    handle.close();
    expect(aborted).toHaveBeenCalled();
    requests[0].onChunk("id: 9\nevent: x\ndata: {}\n\n");
    expect(onEvent).not.toHaveBeenCalled();
  });
});
