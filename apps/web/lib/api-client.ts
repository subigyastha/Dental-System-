"use client";

import { publishSessionEnd } from "@/lib/session-events";

// API calls stay same-origin. Next proxies this path to the Nest API before
// its intentionally disabled legacy route handlers can return 410.
const configuredApiBase = "/api";
const UNSAFE_METHODS = new Set(["DELETE", "PATCH", "POST", "PUT"]);
const DEFAULT_API_TIMEOUT_MS = 8_000;
export const API_WAKE_TIMEOUT_MS = 60_000;

let csrfToken: string | null = null;
let pendingWarmup: Promise<void> | null = null;

export type ApiRequestInit = RequestInit & { timeoutMs?: number };

export class ApiRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly reason?: string,
    readonly requestId?: string,
  ) {
    super(message);
    this.name = "ApiRequestError";
  }
}

function normalizeApiBase(value: string) {
  return value.replace(/\/$/, "");
}

function apiUrl(path: string) {
  return `${normalizeApiBase(configuredApiBase)}${path}`;
}

function isUnsafeRequest(path: string, method?: string) {
  return UNSAFE_METHODS.has((method ?? "GET").toUpperCase()) && path !== "/auth/login";
}

function emitSessionExpired() {
  publishSessionEnd("expired");
}

async function fetchWithDeadline(url: string, init?: ApiRequestInit) {
  const { timeoutMs = DEFAULT_API_TIMEOUT_MS, ...requestInit } = init ?? {};
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = init?.signal
    ? AbortSignal.any([init.signal, timeoutSignal])
    : timeoutSignal;
  try {
    return await fetch(url, { ...requestInit, signal });
  } catch (error) {
    if (timeoutSignal.aborted && !init?.signal?.aborted) {
      throw new ApiRequestError(
        "The server took too long to respond. Please try again.",
        408,
        "REQUEST_TIMEOUT",
      );
    }
    throw error;
  }
}

// Start the free backend while the user enters their credentials. Coalesce
// mounts, never poll, and leave actual sign-in responsible for reporting errors.
export function warmApi(): Promise<void> {
  if (pendingWarmup) return pendingWarmup;
  const request = fetchWithDeadline(apiUrl("/health/live"), {
    credentials: "omit",
    cache: "no-store",
    timeoutMs: API_WAKE_TIMEOUT_MS,
  }).then(() => undefined, () => undefined).finally(() => {
    if (pendingWarmup === request) pendingWarmup = null;
  });
  pendingWarmup = request;
  return request;
}

async function ensureCsrfToken(timeoutMs?: number) {
  if (csrfToken) {
    return csrfToken;
  }

  const response = await fetchWithDeadline(apiUrl("/auth/csrf"), {
    credentials: "include",
    cache: "no-store",
    timeoutMs,
  });
  if (!response.ok) {
    if (response.status === 401) {
      csrfToken = null;
      emitSessionExpired();
    }
    throw new ApiRequestError("Could not establish a protected session request.", response.status);
  }

  const payload = (await response.json()) as { csrfToken?: string };
  if (!payload.csrfToken) {
    throw new ApiRequestError("The API did not provide a CSRF token.", 500);
  }

  csrfToken = payload.csrfToken;
  return csrfToken;
}

export function rememberCsrfToken(value?: string) {
  csrfToken = value ?? null;
}

/**
 * Compatibility wrapper for older call sites while they are migrated to the
 * cookie session transport. It deliberately never creates an Authorization
 * header; apiFetch supplies credentials and CSRF protection centrally.
 */
export function withSessionRequest(_session: unknown, init?: RequestInit) {
  return init ?? {};
}

/**
 * True only for the CSRF guard's own refusal. The guard runs before any handler,
 * so nothing was saved and one retry with a fresh token is safe.
 */
async function isCsrfRefusal(response: Response) {
  if (response.status !== 401) return false;
  try {
    // v1 routes wrap errors as { error: { message } }; older routes use { message }.
    const body = (await response.clone().json()) as { message?: unknown; error?: { message?: unknown } | string } | null;
    const message = (typeof body?.error === "object" ? body.error?.message : undefined) ?? body?.message;
    return message === "Invalid CSRF token" || message === "Missing CSRF token";
  } catch {
    return false;
  }
}

export async function apiFetch(path: string, init?: ApiRequestInit) {
  const unsafe = isUnsafeRequest(path, init?.method);
  const send = async () => {
    const headers = new Headers(init?.headers);
    if (unsafe) headers.set("x-csrf-token", await ensureCsrfToken(init?.timeoutMs));
    return fetchWithDeadline(apiUrl(path), { ...init, headers, credentials: "include" });
  };

  let response = await send();
  // One session has one CSRF token; another tab fetching a new one makes this
  // tab's copy stale. Refetch it once. An expired session still fails at /auth/csrf.
  if (unsafe && path !== "/auth/login" && (await isCsrfRefusal(response))) {
    csrfToken = null;
    response = await send();
  }

  if (response.status === 401 && path !== "/auth/login") {
    csrfToken = null;
    emitSessionExpired();
  }

  return response;
}

export async function apiFetchJson<T>(path: string, init?: ApiRequestInit) {
  const response = await apiFetch(path, init);

  if (!response.ok) {
    const fallbackMessage = `Request failed with status ${response.status}`;
    let message = fallbackMessage;
    let reason: string | undefined;
    let requestId: string | undefined;

    try {
      const payload = (await response.json()) as {
        error?: string | { message?: string; reason?: string };
        message?: string;
        meta?: { requestId?: string };
      };
      message =
        (typeof payload.error === "string" ? payload.error : payload.error?.message) ??
        payload.message ??
        fallbackMessage;
      reason =
        typeof payload.error === "object"
          ? payload.error.reason
          : undefined;
      requestId = payload.meta?.requestId;
    } catch {
      // Keep fallback message.
    }

    throw new ApiRequestError(
      message,
      response.status,
      reason,
      requestId,
    );
  }

  return (await response.json()) as T;
}
