import assert from "node:assert/strict";
import test from "node:test";

import {
  ApiRequestError,
  apiFetchJson,
  rememberCsrfToken,
  warmApi,
} from "./api-client";
import { subscribeToSessionEnd } from "./session-events";

test("sign-in warmup coalesces concurrent mounts and recovers silently after an outage", async () => {
  const originalFetch = globalThis.fetch;
  let finish!: () => void;
  let calls = 0;
  globalThis.fetch = ((_url, init) => {
    calls++;
    assert.equal(String(_url), "/api/health/live");
    assert.equal(init?.credentials, "omit");
    assert.equal(init?.cache, "no-store");
    return new Promise<Response>(resolve => { finish = () => resolve(Response.json({ status: "ok" })); });
  }) as typeof fetch;
  try {
    const first = warmApi();
    assert.equal(warmApi(), first);
    assert.equal(calls, 1);
    finish(); await first;
    globalThis.fetch = (async () => { calls++; throw new Error("offline"); }) as typeof fetch;
    await warmApi();
    assert.equal(calls, 2);
    await warmApi();
    assert.equal(calls, 3);
  } finally { globalThis.fetch = originalFetch; }
});

test("cookie transport never sends a bearer header", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), init });
    return Response.json({ ok: true });
  }) as typeof fetch;

  try {
    await apiFetchJson("/auth/me");
    assert.equal(requests.length, 1);
    assert.equal(requests[0].init?.credentials, "include");
    assert.equal(new Headers(requests[0].init?.headers).has("authorization"), false);
    assert.ok(requests[0].init?.signal instanceof AbortSignal);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("unsafe cookie requests obtain and send an in-memory CSRF token", async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; init?: RequestInit }> = [];
  rememberCsrfToken();
  globalThis.fetch = (async (url, init) => {
    requests.push({ url: String(url), init });
    return requests.length === 1
      ? Response.json({ csrfToken: "test-csrf-token" })
      : Response.json({ ok: true });
  }) as typeof fetch;

  try {
    await apiFetchJson("/appointments", { method: "POST" });
    assert.match(requests[0].url, /\/auth\/csrf$/);
    assert.equal(new Headers(requests[1].init?.headers).get("x-csrf-token"), "test-csrf-token");
    assert.equal(new Headers(requests[1].init?.headers).has("authorization"), false);
  } finally {
    rememberCsrfToken();
    globalThis.fetch = originalFetch;
  }
});

test("an expired cookie session emits the global sign-in event", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  const browserEvents = new EventTarget();
  let expiredEvents = 0;
  Object.defineProperty(globalThis, "window", {
    configurable: true,
    value: browserEvents,
  });
  const unsubscribe = subscribeToSessionEnd(() => {
    expiredEvents += 1;
  });
  globalThis.fetch = (async () =>
    Response.json(
      { error: { message: "Invalid session" } },
      { status: 401 },
    )) as typeof fetch;

  try {
    await assert.rejects(apiFetchJson("/auth/me"), /Invalid session/);
    assert.equal(expiredEvents, 1);
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, "window", {
      configurable: true,
      value: originalWindow,
    });
  }
});

test("invalid sign-in credentials and API outages do not end existing sessions", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  const ended: string[] = [];
  const unsubscribe = subscribeToSessionEnd((reason) => ended.push(reason));
  try {
    globalThis.fetch = (async () => Response.json({ message: "Invalid credentials" }, { status: 401 })) as typeof fetch;
    await assert.rejects(apiFetchJson("/auth/login", { method: "POST" }), (error: unknown) => error instanceof ApiRequestError && error.status === 401);
    globalThis.fetch = (async () => Response.json({ message: "Unavailable" }, { status: 503 })) as typeof fetch;
    await assert.rejects(apiFetchJson("/v1/workspace/bootstrap"), (error: unknown) => error instanceof ApiRequestError && error.status === 503);
    assert.deepEqual(ended, []);
  } finally {
    unsubscribe();
    globalThis.fetch = originalFetch;
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
  }
});

test("an idempotent mutation can allow a longer deadline including CSRF setup", async () => {
  const originalFetch = globalThis.fetch;
  const originalTimeout = AbortSignal.timeout;
  const deadlines: number[] = [];
  const requests: RequestInit[] = [];
  rememberCsrfToken();
  AbortSignal.timeout = (milliseconds) => {
    deadlines.push(milliseconds);
    return originalTimeout(milliseconds);
  };
  globalThis.fetch = (async (_url, init) => {
    requests.push(init!);
    return requests.length === 1 ? Response.json({ csrfToken: "proof" }) : Response.json({ ok: true });
  }) as typeof fetch;
  try {
    await apiFetchJson("/v1/booking/holds", { method: "POST", timeoutMs: 30_000 });
    assert.deepEqual(deadlines, [30_000, 30_000]);
    assert.ok(requests.every((request) => !("timeoutMs" in request)));
    assert.equal(new Headers(requests[1].headers).get("x-csrf-token"), "proof");
    await apiFetchJson("/auth/me");
    assert.equal(deadlines.at(-1), 8_000);
  } finally {
    AbortSignal.timeout = originalTimeout;
    globalThis.fetch = originalFetch;
    rememberCsrfToken();
  }
});

test("deadline failure stays an uncertain timeout and does not imply session expiry", async () => {
  const originalFetch = globalThis.fetch;
  const keepAlive = setTimeout(() => undefined, 100);
  globalThis.fetch = ((_url, init) => new Promise((_resolve, reject) => {
    init!.signal!.addEventListener("abort", () => reject(init!.signal!.reason), { once: true });
  })) as typeof fetch;
  try {
    await assert.rejects(apiFetchJson("/v1/booking/holds", { timeoutMs: 5 }), (error: unknown) => error instanceof ApiRequestError && error.status === 408 && error.reason === "REQUEST_TIMEOUT");
  } finally {
    clearTimeout(keepAlive);
    globalThis.fetch = originalFetch;
  }
});

test("v1 errors preserve a safe domain reason for deterministic recovery", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () =>
    Response.json(
      {
        error: {
          code: "conflict",
          reason: "HOLD_EXPIRED",
          message: "The selected hold expired.",
        },
        meta: { requestId: "request-a" },
      },
      { status: 409 },
    )) as typeof fetch;

  try {
    await assert.rejects(
      apiFetchJson("/v1/booking/confirm"),
      (error: unknown) =>
        error instanceof ApiRequestError &&
        error.status === 409 &&
        error.reason === "HOLD_EXPIRED" &&
        error.requestId === "request-a",
    );
  } finally {
    globalThis.fetch = originalFetch;
  }
});

for (const [shape, refusal] of [
  ["v1 envelope", { error: { code: "unauthenticated", message: "Invalid CSRF token" }, meta: { apiVersion: "v1", requestId: "r" } }],
  ["plain", { message: "Invalid CSRF token" }],
] as const) test(`a CSRF token made stale by another tab is refreshed once and the save retried (${shape})`, async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  const requests: Array<{ url: string; csrf: string | null }> = [];
  let ended = 0;
  const unsubscribe = subscribeToSessionEnd(() => { ended++; });
  rememberCsrfToken("stale-token");
  globalThis.fetch = (async (url, init) => {
    const csrf = new Headers(init?.headers).get("x-csrf-token");
    requests.push({ url: String(url), csrf });
    if (String(url) === "/api/auth/csrf") return Response.json({ csrfToken: "fresh-token" });
    if (csrf === "stale-token") return Response.json(refusal, { status: 401 });
    return Response.json({ ok: true });
  }) as typeof fetch;
  try {
    const result = await apiFetchJson<{ ok: boolean }>("/v1/booking/confirm", { method: "POST", body: "{}" });
    assert.deepEqual(result, { ok: true });
    assert.deepEqual(requests.map((request) => request.url), ["/api/v1/booking/confirm", "/api/auth/csrf", "/api/v1/booking/confirm"]);
    assert.equal(requests[2].csrf, "fresh-token");
    assert.equal(ended, 0, "no sign-out");
  } finally {
    globalThis.fetch = originalFetch;
    unsubscribe();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    rememberCsrfToken();
  }
});

test("an expired session still signs out, and other 401s are not retried", async () => {
  const originalFetch = globalThis.fetch;
  const originalWindow = globalThis.window;
  Object.defineProperty(globalThis, "window", { configurable: true, value: new EventTarget() });
  const urls: string[] = [];
  let ended = 0;
  const unsubscribe = subscribeToSessionEnd(() => { ended++; });
  try {
    rememberCsrfToken("stale-token");
    globalThis.fetch = (async (url) => {
      urls.push(String(url));
      if (String(url) === "/api/auth/csrf") return Response.json({ message: "Unauthorized" }, { status: 401 });
      return Response.json({ message: "Invalid CSRF token" }, { status: 401 });
    }) as typeof fetch;
    await assert.rejects(apiFetchJson("/v1/booking/confirm", { method: "POST", body: "{}" }));
    assert.deepEqual(urls, ["/api/v1/booking/confirm", "/api/auth/csrf"]);
    assert.ok(ended >= 1, "session end published");

    urls.length = 0;
    rememberCsrfToken("token");
    globalThis.fetch = (async (url) => { urls.push(String(url)); return Response.json({ message: "Unauthorized" }, { status: 401 }); }) as typeof fetch;
    await assert.rejects(apiFetchJson("/v1/booking/confirm", { method: "POST", body: "{}" }));
    assert.deepEqual(urls, ["/api/v1/booking/confirm"], "a plain 401 is not retried");
  } finally {
    globalThis.fetch = originalFetch;
    unsubscribe();
    Object.defineProperty(globalThis, "window", { configurable: true, value: originalWindow });
    rememberCsrfToken();
  }
});
