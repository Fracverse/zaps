import { act, renderHook } from "@testing-library/react-native";
import { useCircleRealtime } from "../src/hooks/useCircleRealtime";
import type { SseTransportRequest } from "../src/services/circleRealtime";

jest.mock("../src/services/api", () => ({
  getSessionToken: jest.fn(async () => "session-token"),
}));

function harness() {
  const requests: SseTransportRequest[] = [];
  const transport = jest.fn((request: SseTransportRequest) => {
    requests.push(request);
    return { abort: jest.fn() };
  });
  return { requests, transport };
}

describe("useCircleRealtime", () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  it("requires authentication: with no token it never connects", async () => {
    const { transport } = harness();
    const { result } = renderHook(() =>
      useCircleRealtime({
        circleId: "c-1",
        onEvent: jest.fn(),
        transport,
        getToken: async () => null,
      })
    );
    await act(async () => {});
    expect(result.current.status).toBe("unauthorized");
    expect(transport).not.toHaveBeenCalled();
  });

  it("connects with the bearer token and reports connected after the server accepts", async () => {
    const { requests, transport } = harness();
    const { result } = renderHook(() =>
      useCircleRealtime({
        circleId: "c-1",
        onEvent: jest.fn(),
        transport,
        getToken: async () => "tok",
      })
    );
    await act(async () => {});
    expect(requests[0].headers.Authorization).toBe("Bearer tok");
    act(() => requests[0].onStatus(200));
    expect(result.current.status).toBe("connected");
  });

  it("delivers each event id once even when the server repeats it", async () => {
    const { requests, transport } = harness();
    const onEvent = jest.fn();
    renderHook(() =>
      useCircleRealtime({
        circleId: "c-1",
        onEvent,
        transport,
        getToken: async () => "tok",
      })
    );
    await act(async () => {});
    act(() => requests[0].onStatus(200));
    act(() => {
      requests[0].onChunk(
        'id: 5\nevent: contribution.created\ndata: {"n":1}\n\n'
      );
      requests[0].onChunk(
        'id: 5\nevent: contribution.created\ndata: {"n":1}\n\n'
      );
      requests[0].onChunk("id: 6\nevent: comment.created\ndata: {}\n\n");
    });
    expect(onEvent.mock.calls.map((c) => c[0].id)).toEqual(["5", "6"]);
  });

  it("reconnects with backoff and resumes after the last event id", async () => {
    const { requests, transport } = harness();
    const { result } = renderHook(() =>
      useCircleRealtime({
        circleId: "c-1",
        onEvent: jest.fn(),
        transport,
        getToken: async () => "tok",
        reconnectBaseMs: 1000,
        reconnectMaxMs: 8000,
      })
    );
    await act(async () => {});
    act(() => requests[0].onStatus(200));
    act(() => requests[0].onChunk("id: 40\nevent: goal.created\ndata: {}\n\n"));
    act(() => requests[0].onDone(new TypeError("Network request failed")));
    expect(result.current.status).toBe("reconnecting");

    await act(async () => {
      jest.advanceTimersByTime(999);
    });
    expect(transport).toHaveBeenCalledTimes(1);
    await act(async () => {
      jest.advanceTimersByTime(1);
      await Promise.resolve();
    });
    expect(transport).toHaveBeenCalledTimes(2);
    expect(requests[1].headers["Last-Event-ID"]).toBe("40");
  });

  it("does not retry after 401: the session is rejected and retrying cannot help", async () => {
    const { requests, transport } = harness();
    const { result } = renderHook(() =>
      useCircleRealtime({
        circleId: "c-1",
        onEvent: jest.fn(),
        transport,
        getToken: async () => "tok",
      })
    );
    await act(async () => {});
    act(() => requests[0].onStatus(401));
    expect(result.current.status).toBe("unauthorized");
    await act(async () => {
      jest.advanceTimersByTime(60000);
    });
    expect(transport).toHaveBeenCalledTimes(1);
  });

  it("runs the fallback refresh while the channel is down, and stops once connected", async () => {
    const { requests, transport } = harness();
    const onFallbackRefresh = jest.fn();
    renderHook(() =>
      useCircleRealtime({
        circleId: "c-1",
        onEvent: jest.fn(),
        onFallbackRefresh,
        fallbackIntervalMs: 5000,
        transport,
        getToken: async () => "tok",
      })
    );
    await act(async () => {});
    await act(async () => {
      jest.advanceTimersByTime(5000);
    });
    expect(onFallbackRefresh).toHaveBeenCalledTimes(1);

    act(() => requests[0].onStatus(200));
    await act(async () => {
      jest.advanceTimersByTime(20000);
    });
    expect(onFallbackRefresh).toHaveBeenCalledTimes(1);
  });

  it("disconnects and aborts when disabled", async () => {
    const { requests, transport } = harness();
    const abort = jest.fn();
    transport.mockImplementation((request: SseTransportRequest) => {
      requests.push(request);
      return { abort };
    });
    const { rerender } = renderHook(
      ({ enabled }: { enabled: boolean }) =>
        useCircleRealtime({
          circleId: "c-1",
          enabled,
          onEvent: jest.fn(),
          transport,
          getToken: async () => "tok",
        }),
      { initialProps: { enabled: true } }
    );
    await act(async () => {});
    rerender({ enabled: false });
    expect(abort).toHaveBeenCalled();
  });
});
