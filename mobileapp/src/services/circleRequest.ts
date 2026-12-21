/**
 * circleRequest.ts
 *
 * Thin JSON request helper for the circle membership endpoints (invitations,
 * members, member profiles). It goes through `apiFetch`, so the session token
 * and 401 handling are shared with the rest of the app.
 *
 * Failures throw `CircleRequestError`, which carries the HTTP status and the
 * parsed body. `toCircleErrorInfo` (src/utils/circleErrors.ts) reads both to
 * produce user-facing copy, so screens never show raw error text.
 */

import { apiFetch } from "./api";

const API_BASE = process.env.EXPO_PUBLIC_API_URL ?? "https://api.zaps.app";

export class CircleRequestError extends Error {
  readonly statusCode: number;
  readonly body: unknown;

  constructor(message: string, statusCode: number, body?: unknown) {
    super(message);
    this.name = "CircleRequestError";
    this.statusCode = statusCode;
    this.body = body;
  }
}

function errorCode(body: unknown, status: number): string {
  if (body && typeof body === "object") {
    const code = (body as { error?: unknown }).error;
    if (typeof code === "string" && code) return code;
  }
  return `Request failed (${status})`;
}

/** Request `path` (e.g. `/api/circles/...`) and return the parsed JSON body. */
export async function circleRequest<T>(
  path: string,
  init?: RequestInit
): Promise<T> {
  const response = await apiFetch(`${API_BASE}${path}`, init);

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null; // e.g. 204 No Content
  }

  if (!response.ok) {
    throw new CircleRequestError(
      errorCode(body, response.status),
      response.status,
      body
    );
  }
  return body as T;
}
