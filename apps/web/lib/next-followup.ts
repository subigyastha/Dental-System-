import { apiFetchJson } from "./api-client";
import { closeOpenFollowup } from "./followup-close";
import { clinicDateTime } from "./followup-work";
import { staffFollowupDate } from "./staff-followup";

type FetchJson = <T>(path: string, init?: RequestInit) => Promise<T>;

/** The required "Next follow-up" step after Complete (doc 61 Form 3). */
export type NextFollowupChoice =
  | { kind: "call"; date: string; time?: string; reason: string; note: string }
  | { kind: "book" }
  | { kind: "none"; reason: string };

/** "What next?" after Cancel or No-show. */
export type WhatNextChoice =
  | { kind: "rebook" }
  | { kind: "call"; date: string; time?: string; reason: string }
  | { kind: "none" };

export const VISIT_FOLLOWUP_REASONS = ["Check healing", "Review treatment", "Next stage of treatment", "Routine check-up"];
export const NO_FOLLOWUP_REASONS = ["Treatment finished", "Client will call", "Referred elsewhere", "Other"];
export const BOOK_NEXT_VISIT_REASON = "Book next visit";

export function nextFollowupProblem(choice: NextFollowupChoice | null): string | null {
  if (!choice) return "Choose the next follow-up, Book now or No follow-up.";
  if (choice.kind === "call" && !choice.date) return "Choose the follow-up date.";
  if (choice.kind === "none" && !choice.reason.trim()) return "Choose why no follow-up is needed.";
  return null;
}

export function whatNextProblem(choice: WhatNextChoice | null): string | null {
  if (!choice) return "Choose what happens next.";
  if (choice.kind === "call" && !choice.date) return "Choose when to call.";
  return null;
}

/** Note saved with Complete. "No follow-up" keeps its reason on the visit (doc 61, server changes). */
export function completeNote(choice: NextFollowupChoice) {
  return choice.kind === "none" ? `No follow-up: ${choice.reason.trim()}` : undefined;
}

export function nextFollowupSummary(choice: NextFollowupChoice) {
  if (choice.kind === "book") return "book next visit now";
  if (choice.kind === "none") return "no follow-up";
  const label = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(choice.date + "T00:00:00Z")).replace(",", "");
  return `call on ${label}${choice.time ? " " + choice.time : ""}`;
}

function scheduleBody(input: { requestId: string; appointmentId?: string; date: string; time?: string; reason: string }, now: Date) {
  return JSON.stringify({ action: "schedule", requestId: input.requestId, appointmentId: input.appointmentId, ...staffFollowupDate(input.date, input.time ?? "", now), reason: input.reason.slice(0, 500) || undefined });
}

async function schedule(fetchJson: FetchJson, clientId: string, body: string) {
  await fetchJson("/followups/clients/" + encodeURIComponent(clientId) + "/actions", { method: "POST", headers: { "content-type": "application/json" }, body });
}

/**
 * Saves the follow-up part with the existing schedule / update actions only.
 * The same `requestId` is reused on retry, so a repeated save never doubles.
 */
export async function saveNextFollowup(choice: NextFollowupChoice, input: { clientId: string; appointmentId: string; requestId: string; fetchJson?: FetchJson; now?: Date }) {
  const fetchJson = input.fetchJson ?? (apiFetchJson as FetchJson);
  const now = input.now ?? new Date();
  if (choice.kind === "call") {
    const reason = [choice.reason.trim(), choice.note.trim()].filter(Boolean).join(" — ");
    await schedule(fetchJson, input.clientId, scheduleBody({ requestId: input.requestId, appointmentId: input.appointmentId, date: choice.date, time: choice.time, reason: reason || "Check in after the visit" }, now));
  } else if (choice.kind === "book") {
    // Kept open and due today; it closes as "Booked" once the booking is confirmed.
    await schedule(fetchJson, input.clientId, scheduleBody({ requestId: input.requestId, appointmentId: input.appointmentId, date: clinicDateTime(now).date, reason: BOOK_NEXT_VISIT_REASON }, now));
  } else {
    const result = await closeOpenFollowup({ clientId: input.clientId, outcome: `No follow-up: ${choice.reason.trim()}`, fetchJson });
    if (result.error) throw result.error;
  }
}

export async function saveWhatNext(choice: WhatNextChoice, input: { clientId: string; requestId: string; fetchJson?: FetchJson; now?: Date }) {
  const fetchJson = input.fetchJson ?? (apiFetchJson as FetchJson);
  const now = input.now ?? new Date();
  if (choice.kind === "call") {
    await schedule(fetchJson, input.clientId, scheduleBody({ requestId: input.requestId, date: choice.date, time: choice.time, reason: choice.reason || "Call to rebook" }, now));
  } else if (choice.kind === "rebook") {
    // Safety net while booking is open: due today, closed by the confirmed booking.
    await schedule(fetchJson, input.clientId, scheduleBody({ requestId: input.requestId, date: clinicDateTime(now).date, reason: BOOK_NEXT_VISIT_REASON }, now));
  }
}
