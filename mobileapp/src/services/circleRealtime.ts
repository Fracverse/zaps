/**
 * circleRealtime.ts
 *
 * Client for the backend circle event channel: `GET /api/circles/:id/events`
 * (Server-Sent Events, #1225). The channel is authenticated with the same
 * `Authorization: Bearer` session token as every other circle request, and the
 * server only streams events to circle members (admin-only events are filtered
 * server-side).
 *
 * React Native's fetch does not expose a readable stream, so the default
 * transport reads the response incrementally through XMLHttpRequest
 * (`responseText` grows as chunks arrive). Tests inject their own transport.
 *
 * Pure helpers (SSE parsing, backoff, dedupe) are exported separately so they
 * can be tested without any network.
 */

import { toCircleErrorInfo } from "../utils/circleErrors";

const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "https://api.zaps.app";

export interface CircleSseMessage {
  id?: string;
  event?: string;
  data: string;
}

/** A decoded circle event as delivered to the UI (deduped by `id`). */
export interface CircleRealtimeEvent {
  /** Server-assigned, monotonically increasing event id. Used for dedupe and resume. */
  id: string;
  /** Event name, e.g. `contribution.created`, `goal.completed`. */
  type: string;
  payload: Record<string, unknown>;
}

// ── Pure SSE parsing ────────────────────────────────────────────────────────

/**
 * Parse as many complete SSE messages as `buffer` contains.
 * Returns the parsed messages and the unconsumed trailing text.
 * Comment lines (`:` prefix, e.g. keep-alive heartbeats) are ignored.
 */
export function parseSseChunk(buffer: string): {
  messages: CircleSseMessage[];
  rest: string;
} {
  const messages: CircleSseMessage[] = [];
  let rest = buffer;

  let boundary = rest.search(/\r\n\r\n|\n\n|\r\r/);
  while (boundary !== -1) {
    const block = rest.slice(0, boundary);
    const separator =
      rest.slice(boundary).match(/^(\r\n\r\n|\n\n|\r\r)/)?.[0] ?? "\n\n";
    rest = rest.slice(boundary + separator.length);

    const message: CircleSseMessage = { data: "" };
    let hasData = false;
    for (const rawLine of block.split(/\r\n|\n|\r/)) {
      if (rawLine === "" || rawLine.startsWith(":")) continue;
      const colon = rawLine.indexOf(":");
      const field = colon === -1 ? rawLine : rawLine.slice(0, colon);
      let value = colon === -1 ? "" : rawLine.slice(colon + 1);
      if (value.startsWith(" ")) value = value.slice(1);
      if (field === "id") message.id = value;
      else if (field === "event") message.event = value;
      else if (field === "data") {
        message.data = hasData ? `${message.data}\n${value}` : value;
        hasData = true;
      }
    }
    if (hasData) messages.push(message);
    boundary = rest.search(/\r\n\r\n|\n\n|\r\r/);
  }

  return { messages, rest };
}

// ── Pure backoff and dedupe ─────────────────────────────────────────────────

/** Exponential reconnect delay: base * 2^attempt, capped at `maxMs`. `attempt` starts at 0. */
export function nextReconnectDelay(
  attempt: number,
  baseMs = 1000,
  maxMs = 30000
): number {
  const safeAttempt = Math.max(0, Math.min(Math.floor(attempt), 30));
  return Math.min(maxMs, baseMs * 2 ** safeAttempt);
}

/**
 * Remembers recently seen event ids so a replayed or duplicated event is
 * ignored. Bounded: only the most recent `limit` ids are kept.
 */
export function createEventDeduper(limit = 500) {
  const seen = new Set<string>();
  return {
    /** Returns true the first time an id is seen, false for duplicates. */
    accept(id: string): boolean {
      if (seen.has(id)) return false;
      seen.add(id);
      if (seen.size > limit) {
        const oldest = seen.values().next().value;
        if (oldest !== undefined) seen.delete(oldest);
      }
      return true;
    },
    size(): number {
      return seen.size;
    },
  };
}

// ── Transport ───────────────────────────────────────────────────────────────

export interface SseTransportRequest {
  url: string;
  headers: Record<string, string>;
  onChunk: (text: string) => void;
  onStatus: (status: number) => void;
  /** Called once when the stream ends. `error` is set for network failures. */
  onDone: (error: Error | null) => void;
}

export interface SseTransport {
  (request: SseTransportRequest): { abort: () => void };
}

/** Default transport: XHR with incremental `responseText` (works in React Native). */
export const xhrSseTransport: SseTransport = (request) => {
  const xhr = new XMLHttpRequest();
  let consumed = 0;
  let finished = false;

  const finish = (error: Error | null) => {
    if (finished) return;
    finished = true;
    request.onDone(error);
  };

  xhr.open("GET", request.url, true);
  for (const [name, value] of Object.entries(request.headers)) {
    xhr.setRequestHeader(name, value);
  }
  let statusReported = false;
  xhr.onreadystatechange = () => {
    if (!statusReported && xhr.readyState >= 2 && xhr.status) {
      statusReported = true;
      request.onStatus(xhr.status);
    }
  };
  xhr.onprogress = () => {
    const text = xhr.responseText ?? "";
    if (text.length > consumed) {
      request.onChunk(text.slice(consumed));
      consumed = text.length;
    }
  };
  xhr.onload = () => finish(null);
  xhr.onerror = () => finish(new TypeError("Network request failed"));
  xhr.ontimeout = () => finish(new TypeError("Network request timed out"));
  xhr.send();

  return {
    abort: () => {
      finished = true;
      xhr.abort();
    },
  };
};

// ── Stream ──────────────────────────────────────────────────────────────────

export class CircleRealtimeError extends Error {
  constructor(
    message: string,
    public readonly statusCode?: number,
    /** True when retrying cannot help (missing or rejected credentials). */
    public readonly fatal: boolean = false
  ) {
    super(message);
    this.name = "CircleRealtimeError";
  }
}

export interface OpenCircleEventStreamOptions {
  circleId: string;
  token: string;
  /** Resume after this event id (sent as `Last-Event-ID`). */
  lastEventId?: string | null;
  /** Called once the server accepts the subscription (2xx response). */
  onOpen?: () => void;
  onEvent: (event: CircleRealtimeEvent) => void;
  onError: (error: CircleRealtimeError) => void;
  /** Called when the server ends the stream cleanly (the caller may reconnect). */
  onEnd: () => void;
  transport?: SseTransport;
  baseUrl?: string;
}

function decodeMessage(message: CircleSseMessage): CircleRealtimeEvent | null {
  if (!message.id || !message.event) return null;
  let payload: unknown = {};
  try {
    payload = message.data ? JSON.parse(message.data) : {};
  } catch {
    return null; // malformed payloads are dropped, never rendered
  }
  if (!payload || typeof payload !== "object" || Array.isArray(payload))
    return null;
  return {
    id: message.id,
    type: message.event,
    payload: payload as Record<string, unknown>,
  };
}

/**
 * Open an authenticated SSE stream for one circle. Returns a handle whose
 * `close()` stops the stream without reporting an error.
 */
export function openCircleEventStream(options: OpenCircleEventStreamOptions): {
  close: () => void;
} {
  const transport = options.transport ?? xhrSseTransport;
  const base = options.baseUrl ?? API_BASE;
  const url = `${base}/api/circles/${encodeURIComponent(options.circleId)}/events`;
  const headers: Record<string, string> = {
    Accept: "text/event-stream",
    Authorization: `Bearer ${options.token}`,
  };
  if (options.lastEventId) headers["Last-Event-ID"] = options.lastEventId;

  let buffer = "";
  let closed = false;
  let rejectedStatus = false;

  const handle = transport({
    url,
    headers,
    onStatus: (status) => {
      if (closed) return;
      if (status >= 200 && status < 300) {
        options.onOpen?.();
        return;
      }
      rejectedStatus = true;
      const fatal = status === 401 || status === 403;
      closed = true;
      handle.abort();
      options.onError(
        new CircleRealtimeError(
          `Circle events rejected (HTTP ${status}).`,
          status,
          fatal
        )
      );
    },
    onChunk: (text) => {
      if (closed) return;
      const parsed = parseSseChunk(buffer + text);
      buffer = parsed.rest;
      for (const message of parsed.messages) {
        const event = decodeMessage(message);
        if (event) options.onEvent(event);
      }
    },
    onDone: (error) => {
      if (closed) return;
      closed = true;
      if (error) {
        options.onError(
          new CircleRealtimeError(error.message, undefined, false)
        );
      } else if (!rejectedStatus) {
        options.onEnd();
      }
    },
  });

  return {
    close: () => {
      if (closed) return;
      closed = true;
      handle.abort();
    },
  };
}

/** Whether an error from the channel should stop reconnection attempts. */
export function isFatalRealtimeError(error: unknown): boolean {
  return error instanceof CircleRealtimeError && error.fatal;
}

/** Map a realtime failure to user-facing copy (never raw detail). */
export function realtimeErrorCopy(error: unknown): string {
  return toCircleErrorInfo(error).message;
}

/**
 * Event names that change the circle activity feed. Backend publishes these
 * from the circle handlers; unknown names are ignored by the feed.
 */
export const CIRCLE_ACTIVITY_EVENT_TYPES: ReadonlySet<string> = new Set([
  "member.joined",
  "contribution.created",
  "contribution.confirmed",
  "payout.requested",
  "payout.processed",
  "goal.created",
  "goal.completed",
  "comment.created",
  "reaction.changed",
]);

export function isCircleActivityEvent(type: string): boolean {
  return CIRCLE_ACTIVITY_EVENT_TYPES.has(type);
}
