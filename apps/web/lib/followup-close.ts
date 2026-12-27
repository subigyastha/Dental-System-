import { apiFetchJson } from "./api-client";

type FetchJson = <T>(path: string, init?: RequestInit) => Promise<T>;

type ClientPlan = { items: Array<{ customerId: string; upcomingFollowup?: { id: string; canManage: boolean } | null }> };

/** "Booked for Fri 12 Dec 10:00" in clinic time. */
export function bookedOutcome(startsAtIso: string) {
  const value = new Date(startsAtIso);
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kathmandu" }).format(value).replace(",", "");
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kathmandu" }).format(value);
  return `Booked for ${date} ${time}`;
}

export type CloseFollowupResult = { closed: boolean; taskId: string | null; attempts: number; error?: unknown };

/**
 * Closes the client's open follow-up as Done with the existing PATCH /followups/:id
 * (plan 60 §3b R18). Uses the known task id when the booking started from a follow-up,
 * otherwise the client's `upcomingFollowup`. Retries once; never throws.
 */
export async function closeOpenFollowup(options: {
  clientId: string;
  outcome: string;
  taskId?: string | null;
  fetchJson?: FetchJson;
  retries?: number;
}): Promise<CloseFollowupResult> {
  const fetchJson = options.fetchJson ?? (apiFetchJson as FetchJson);
  const retries = options.retries ?? 1;
  let attempts = 0;
  let taskId = options.taskId ?? null;
  let lastError: unknown;
  while (attempts <= retries) {
    attempts += 1;
    try {
      if (!taskId) {
        const plan = await fetchJson<ClientPlan>("/followups/clients?" + new URLSearchParams({ view: "all", customerId: options.clientId }).toString());
        const open = plan.items.find((item) => item.customerId === options.clientId)?.upcomingFollowup;
        if (!open || !open.canManage) return { closed: false, taskId: null, attempts };
        taskId = open.id;
      }
      await fetchJson("/followups/" + encodeURIComponent(taskId), {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ status: "Done", outcome: options.outcome.slice(0, 2000) }),
      });
      if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent("clinicflow:followup-changed", { detail: { clientId: options.clientId } }));
      return { closed: true, taskId, attempts };
    } catch (cause) {
      lastError = cause;
    }
  }
  return { closed: false, taskId, attempts, error: lastError };
}
