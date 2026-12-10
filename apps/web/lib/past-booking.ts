import { apiFetchJson } from "./api-client";
import type { RankedAvailability, RankedBookingSlot } from "./booking-availability";

/** Contract: plan 60 §3a, POST /v1/booking/past-appointments. */
export type PastOutcome = "Completed" | "Cancelled" | "NoShow";

export type LogPastAppointmentRequest = {
  clientId: string;
  locationId: string;
  providerId: string;
  serviceId?: string;
  customProcedureName?: string;
  durationMinutes: number;
  startsAtIso: string;
  outcome: PastOutcome;
  reason?: string;
  notes?: string;
};

export type LogPastAppointmentResult = {
  logId: string;
  appointment: { id: string; status: string; startsAtIso: string; endsAtIso: string; durationMinutes: number; bufferMinutes: 0; reason: string | null;
    loggedAfterTheFact: true; loggedAtIso: string; loggedByUserId: string };
  client: { id: string; name: string; clientCode: string | null };
  replayed: boolean;
};

export function buildPastAppointmentRequest(input: {
  clientId: string; locationId: string; providerId: string; serviceId?: string; customProcedureName?: string;
  durationMinutes: number | undefined; startsAtIso: string; outcome: PastOutcome | ""; reason?: string; notes?: string;
}, now = new Date()): LogPastAppointmentRequest {
  if (!input.clientId) throw new Error("Choose the client first.");
  if (!input.providerId) throw new Error("Choose a doctor.");
  if (!input.serviceId && !input.customProcedureName?.trim()) throw new Error("Choose a procedure.");
  const minutes = input.durationMinutes;
  if (!minutes || !Number.isInteger(minutes) || minutes < 15 || minutes > 1440 || minutes % 15 !== 0) throw new Error("Use 15–1440 minutes in steps of 15.");
  if (!(new Date(input.startsAtIso).getTime() <= now.getTime())) throw new Error("This time has not passed. Book it as a normal appointment.");
  if (!input.outcome) throw new Error("Choose what happened.");
  const reason = input.reason?.trim();
  if (input.outcome !== "Completed" && !reason) throw new Error("Choose or enter a reason.");
  return {
    clientId: input.clientId,
    locationId: input.locationId,
    providerId: input.providerId,
    ...(input.serviceId ? { serviceId: input.serviceId } : { customProcedureName: input.customProcedureName!.trim() }),
    durationMinutes: minutes,
    startsAtIso: input.startsAtIso,
    outcome: input.outcome,
    ...(reason && input.outcome !== "Completed" ? { reason: reason.slice(0, 500) } : {}),
    ...(input.notes?.trim() ? { notes: input.notes.trim().slice(0, 2000) } : {}),
  };
}

export async function logPastAppointment(payload: LogPastAppointmentRequest, idempotencyKey: string) {
  const response = await apiFetchJson<{ data: LogPastAppointmentResult }>("/v1/booking/past-appointments", {
    method: "POST",
    headers: { "Content-Type": "application/json", "Idempotency-Key": idempotencyKey },
    body: JSON.stringify(payload),
  });
  return response.data;
}

/** Free times for the list: past times first (oldest first), then future ones; each past one flagged. */
export function bookingTimeList(availability: Pick<RankedAvailability, "recommended" | "later" | "pastSlots"> | null): RankedBookingSlot[] {
  if (!availability) return [];
  const past = (availability.pastSlots ?? []).map((slot) => ({ ...slot, past: true }));
  const future = [...availability.recommended, ...availability.later].filter((slot) => !slot.past);
  return [...past, ...future];
}

export function isPastSlot(slot: Pick<RankedBookingSlot, "past" | "startsAtIso">, now = new Date()) {
  return slot.past === true || new Date(slot.startsAtIso).getTime() <= now.getTime();
}

/** "This time has passed (Thu 10 Dec, 09:00). Log it as a past booking?" */
export function pastConfirmMessage(startsAtIso: string) {
  const value = new Date(startsAtIso);
  const date = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kathmandu" }).format(value).replace(",", "");
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kathmandu" }).format(value);
  return `This time has passed (${date}, ${time}). Log it as a past booking?`;
}

export const CANCEL_REASONS = ["Client asked to cancel", "Clinic changed plans", "Client unwell", "Other"];
export const NO_SHOW_REASONS = ["Did not come, no call", "Could not reach client", "Came too late", "Other"];
