import { useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { getSessionToken } from "../services/api";
import {
  createEventDeduper,
  isFatalRealtimeError,
  nextReconnectDelay,
  openCircleEventStream,
  type CircleRealtimeEvent,
  type SseTransport,
} from "../services/circleRealtime";

export type CircleRealtimeStatus =
  "idle" | "connecting" | "connected" | "reconnecting" | "unauthorized";

export interface UseCircleRealtimeOptions {
  circleId: string | undefined;
  /** Set false to disconnect (e.g. when the screen is not visible). */
  enabled?: boolean;
  /** Receives each event once; duplicates (same event id) are dropped before this runs. */
  onEvent: (event: CircleRealtimeEvent) => void;
  /** Runs on an interval while the live channel is down, so screens still refresh. */
  onFallbackRefresh?: () => void;
  fallbackIntervalMs?: number;
  reconnectBaseMs?: number;
  reconnectMaxMs?: number;
  /** Test seam: replaces the XHR transport. */
  transport?: SseTransport;
  /** Test seam: replaces the session token lookup. */
  getToken?: () => Promise<string | null>;
}

/**
 * Live updates for one circle.
 *
 * - Connects to the authenticated circle event channel with the session token.
 *   With no token it reports `unauthorized` and does not connect.
 * - A 401/403 from the channel is also `unauthorized`; retrying cannot help.
 * - Other failures reconnect with exponential backoff, resuming after the last
 *   event id (`Last-Event-ID`).
 * - Events are deduplicated by id, so a replayed event is never applied twice.
 * - While the channel is not connected, `onFallbackRefresh` runs every
 *   `fallbackIntervalMs`. Reconnection is also attempted when the app returns
 *   to the foreground.
 */
export function useCircleRealtime({
  circleId,
  enabled = true,
  onEvent,
  onFallbackRefresh,
  fallbackIntervalMs = 30000,
  reconnectBaseMs = 1000,
  reconnectMaxMs = 30000,
  transport,
  getToken = getSessionToken,
}: UseCircleRealtimeOptions): { status: CircleRealtimeStatus } {
  const [status, setStatus] = useState<CircleRealtimeStatus>("idle");

  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const onFallbackRef = useRef(onFallbackRefresh);
  onFallbackRef.current = onFallbackRefresh;
  const transportRef = useRef(transport);
  transportRef.current = transport;
  const getTokenRef = useRef(getToken);
  getTokenRef.current = getToken;

  const statusRef = useRef<CircleRealtimeStatus>("idle");
  statusRef.current = status;

  useEffect(() => {
    if (!enabled || !circleId) {
      setStatus("idle");
      return;
    }

    let active = true;
    const deduper = createEventDeduper();
    let lastEventId: string | null = null;
    let attempt = 0;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let subscription: { close: () => void } | null = null;

    const clearReconnect = () => {
      if (reconnectTimer) {
        clearTimeout(reconnectTimer);
        reconnectTimer = null;
      }
    };

    const closeSubscription = () => {
      subscription?.close();
      subscription = null;
    };

    const scheduleReconnect = () => {
      if (!active || reconnectTimer) return;
      const delay = nextReconnectDelay(
        attempt,
        reconnectBaseMs,
        reconnectMaxMs
      );
      attempt += 1;
      setStatus("reconnecting");
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (!active) return;
      closeSubscription();
      const token = await getTokenRef.current();
      if (!active) return;
      if (!token) {
        // Authentication is required for the channel; never connect anonymously.
        setStatus("unauthorized");
        return;
      }
      setStatus(attempt === 0 ? "connecting" : "reconnecting");

      subscription = openCircleEventStream({
        circleId,
        token,
        lastEventId,
        transport: transportRef.current,
        onOpen: () => {
          if (!active) return;
          attempt = 0;
          setStatus("connected");
        },
        onEvent: (event) => {
          if (!active) return;
          if (!deduper.accept(event.id)) return;
          lastEventId = event.id;
          onEventRef.current(event);
        },
        onError: (error) => {
          if (!active) return;
          subscription = null;
          if (isFatalRealtimeError(error)) {
            setStatus("unauthorized");
            return;
          }
          scheduleReconnect();
        },
        onEnd: () => {
          if (!active) return;
          subscription = null;
          scheduleReconnect();
        },
      });
    };

    void connect();

    const appSub = AppState.addEventListener("change", (state) => {
      if (state !== "active" || !active) return;
      if (
        statusRef.current === "connected" ||
        statusRef.current === "unauthorized"
      )
        return;
      // Returning to the foreground: reconnect now instead of waiting out the backoff.
      clearReconnect();
      attempt = 0;
      void connect();
    });

    return () => {
      active = false;
      clearReconnect();
      closeSubscription();
      appSub.remove();
    };
  }, [circleId, enabled, reconnectBaseMs, reconnectMaxMs]);

  // Fallback refresh while the live channel is down.
  useEffect(() => {
    if (!enabled || !circleId) return;
    if (
      status === "connected" ||
      status === "unauthorized" ||
      status === "idle"
    )
      return;
    const timer = setInterval(() => {
      onFallbackRef.current?.();
    }, fallbackIntervalMs);
    return () => clearInterval(timer);
  }, [status, enabled, circleId, fallbackIntervalMs]);

  return { status };
}
