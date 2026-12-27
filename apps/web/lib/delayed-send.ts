/**
 * Undo by delayed send (doc 61 Form 3). The server cannot move an appointment out of
 * Completed, so nothing is sent until the window ends, the drawer closes or the page hides.
 */
export type DelayedSendState = "idle" | "waiting" | "sending" | "sent" | "failed";

export const UNDO_WINDOW_MS = 10_000;

type Timers = {
  setTimeout: (callback: () => void, ms: number) => unknown;
  clearTimeout: (handle: unknown) => void;
  now: () => number;
};

const realTimers: Timers = {
  setTimeout: (callback, ms) => globalThis.setTimeout(callback, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle as ReturnType<typeof setTimeout>),
  now: () => Date.now(),
};

export type DelayedSend<T> = {
  readonly state: DelayedSendState;
  readonly payload: T | null;
  readonly error: unknown;
  start: (payload: T) => void;
  /** Cancels a waiting send. Returns false when it is already sending or sent. */
  undo: () => boolean;
  /** Sends a waiting (or failed) payload now. Safe to call more than once. */
  flush: () => Promise<void>;
  remainingMs: () => number;
};

export function createDelayedSend<T>(options: {
  send: (payload: T) => Promise<void>;
  onChange?: (state: DelayedSendState) => void;
  delayMs?: number;
  timers?: Timers;
}): DelayedSend<T> {
  const timers = options.timers ?? realTimers;
  const delayMs = options.delayMs ?? UNDO_WINDOW_MS;
  let state: DelayedSendState = "idle";
  let payload: T | null = null;
  let error: unknown = null;
  let handle: unknown = null;
  let deadline = 0;
  let inFlight: Promise<void> | null = null;

  const setState = (next: DelayedSendState) => {
    state = next;
    options.onChange?.(next);
  };
  const clear = () => {
    if (handle !== null) timers.clearTimeout(handle);
    handle = null;
  };

  const flush = async () => {
    if (inFlight) return inFlight;
    if ((state !== "waiting" && state !== "failed") || payload === null) return;
    clear();
    const current = payload;
    setState("sending");
    inFlight = options.send(current).then(
      () => { error = null; setState("sent"); },
      (cause) => { error = cause; setState("failed"); },
    ).finally(() => { inFlight = null; });
    return inFlight;
  };

  return {
    get state() { return state; },
    get payload() { return payload; },
    get error() { return error; },
    start(next) {
      if (state === "waiting" || state === "sending") throw new Error("A send is already pending.");
      payload = next;
      error = null;
      deadline = timers.now() + delayMs;
      setState("waiting");
      handle = timers.setTimeout(() => { handle = null; void flush(); }, delayMs);
    },
    undo() {
      if (state !== "waiting" && state !== "failed") return false;
      clear();
      payload = null;
      setState("idle");
      return true;
    },
    flush,
    remainingMs() {
      return state === "waiting" ? Math.max(0, deadline - timers.now()) : 0;
    },
  };
}
