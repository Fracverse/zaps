import { useCallback, useEffect, useRef, useState } from "react";
import { AppState } from "react-native";
import { getSessionToken } from "../services/api";

const WS_BASE = (process.env.EXPO_PUBLIC_API_URL ?? "https://api.zaps.app").replace(/^http/, "ws");

export type SplitRealtimeEvent = {
  id?: string;
  type: string;
  split_id?: string;
  payload?: Record<string, unknown>;
  [key: string]: unknown;
};

type Options = {
  /** Called when a split-related event is received (deduped). */
  onEvent?: (event: SplitRealtimeEvent) => void;
  /** Whether the hook should connect. */
  enabled?: boolean;
};

/**
 * Connects to the Zaps real-time event stream and surfaces split payment updates.
 * - Reconnects with exponential backoff.
 * - Dedupes events by id (and falls back to a content fingerprint).
 * - Reconnects when the app returns to foreground.
 */
export function useSplitRealtime({ onEvent, enabled = true }: Options = {}) {
  const [status, setStatus] = useState<"idle" | "connecting" | "connected" | "offline" | "error">("idle");
  const [lastEvent, setLastEvent] = useState<SplitRealtimeEvent | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const retryRef = useRef(0);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const seenRef = useRef<Set<string>>(new Set());
  const mountedRef = useRef(true);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;

  const clearTimer = () => {
    if (timerRef.current) {
      clearTimeout(timerRef.current);
      timerRef.current = null;
    }
  };

  const closeSocket = useCallback(() => {
    clearTimer();
    if (wsRef.current) {
      try {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
      } catch {
        // ignore
      }
      wsRef.current = null;
    }
  }, []);

  const connect = useCallback(async () => {
    if (!enabled || !mountedRef.current) return;
    closeSocket();
    setStatus("connecting");
    try {
      const token = await getSessionToken();
      const url = token ? `${WS_BASE}/api/events/ws?token=${encodeURIComponent(token)}` : `${WS_BASE}/api/events/ws`;
      const ws = new WebSocket(url);
      wsRef.current = ws;

      ws.onopen = () => {
        if (!mountedRef.current) return;
        retryRef.current = 0;
        setStatus("connected");
      };

      ws.onmessage = (msg) => {
        if (!mountedRef.current) return;
        try {
          const raw = typeof msg.data === "string" ? msg.data : "";
          if (!raw) return;
          const event = JSON.parse(raw) as SplitRealtimeEvent;
          // Only surface split-related events; ignore unrelated noise.
          const type = String(event.type || "").toLowerCase();
          const isSplitEvent =
            type.includes("split") ||
            (typeof event.split_id === "string" && event.split_id.length > 0);
          if (!isSplitEvent) return;

          const key =
            (event.id && String(event.id)) ||
            `${type}:${event.split_id ?? ""}:${JSON.stringify(event.payload ?? {})}`;
          if (seenRef.current.has(key)) return; // dedupe
          seenRef.current.add(key);
          // Bound memory.
          if (seenRef.current.size > 500) {
            const first = seenRef.current.values().next().value;
            if (first) seenRef.current.delete(first);
          }

          setLastEvent(event);
          onEventRef.current?.(event);
        } catch {
          // Ignore malformed events.
        }
      };

      ws.onerror = () => {
        if (!mountedRef.current) return;
        setStatus("error");
      };

      ws.onclose = () => {
        if (!mountedRef.current || !enabled) return;
        setStatus("offline");
        const attempt = Math.min(retryRef.current, 5);
        const delay = Math.min(1000 * 2 ** attempt, 15000);
        retryRef.current += 1;
        clearTimer();
        timerRef.current = setTimeout(() => {
          void connect();
        }, delay);
      };
    } catch {
      if (!mountedRef.current) return;
      setStatus("error");
      const attempt = Math.min(retryRef.current, 5);
      const delay = Math.min(1000 * 2 ** attempt, 15000);
      retryRef.current += 1;
      clearTimer();
      timerRef.current = setTimeout(() => {
        void connect();
      }, delay);
    }
  }, [closeSocket, enabled]);

  const reconnect = useCallback(() => {
    retryRef.current = 0;
    void connect();
  }, [connect]);

  useEffect(() => {
    mountedRef.current = true;
    if (enabled) void connect();
    return () => {
      mountedRef.current = false;
      closeSocket();
    };
  }, [enabled, connect, closeSocket]);

  // Reconnect when app returns to foreground.
  useEffect(() => {
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active" && enabled) {
        if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) {
          reconnect();
        }
      }
    });
    return () => sub.remove();
  }, [enabled, reconnect]);

  return { status, lastEvent, reconnect };
}
