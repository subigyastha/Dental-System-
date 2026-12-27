import { apiFetchJson } from "@/lib/api-client";

/** Time-based staff booking (doc 62 §3–4, contract doc 64 §5). Overlaps are shown, never blocked. */

export type BookingCheckResult = "free" | "cleanup_overlap" | "outside_hours" | "overlap";

export type BookingCheckOverlap = {
  appointmentId: string;
  clientLabel: string | null;
  clientName: string | null;
  startsAtIso: string;
  endsAtIso: string;
  cleanupEndsAtIso: string;
  overlapMinutes: number;
  cleanupOnly: boolean;
  sameStart: boolean;
  sameClient: boolean;
  status: string;
  otherLocation: boolean;
};

export type BookingCheckWarning = {
  code: "OUTSIDE_HOURS" | "DAY_OFF" | "IN_BREAK" | "BLOCKED_TIME" | "CLIENT_BUSY" | "POSSIBLE_DUPLICATE" | "PAST_TIME" | "HELD_ONLINE";
  message: string;
  appointmentId?: string;
  providerId?: string;
  startsAtIso?: string;
  endsAtIso?: string;
};

export type BookingCheckSuggestion = {
  kind: "start_after" | "end_before" | "shorten_to_fit" | "next_working_time" | "other_provider";
  label: string;
  startsAtIso: string;
  endsAtIso: string;
  providerId?: string;
};

export type BookingDayBlocks = {
  dateKey: string;
  providerId: string;
  workingHours: Array<{ startsAtIso: string; endsAtIso: string }>;
  breaks: Array<{ startsAtIso: string; endsAtIso: string; reason: string }>;
  blocked: Array<{ startsAtIso: string; endsAtIso: string; reason: string }>;
  visits: Array<{ appointmentId: string; label: string | null; startsAtIso: string; endsAtIso: string; cleanupEndsAtIso: string; status: string; otherLocation: boolean }>;
};

export type BookingCheck = {
  result: BookingCheckResult;
  interval: { startsAtIso: string; endsAtIso: string; durationMinutes: number; bufferMinutes: number };
  flags: { overlap: boolean; cleanupOnly: boolean; outsideHours: boolean; pastTime: boolean; possibleDuplicate: boolean };
  overlaps: BookingCheckOverlap[];
  warnings: BookingCheckWarning[];
  suggestions?: BookingCheckSuggestion[];
  dayBlocks?: BookingDayBlocks;
  checkedAtIso: string;
};

export type BookingCheckRequest = {
  locationId: string;
  providerId: string;
  startsAtIso: string;
  endsAtIso: string;
  clientId?: string;
  serviceId?: string;
  customProcedureName?: string;
  excludeAppointmentId?: string;
  mode?: "booking" | "past";
  include?: Array<"dayBlocks" | "suggestions">;
};

type V1Envelope<T> = { data: T; meta: { apiVersion: "v1" } };

export async function checkBooking(request: BookingCheckRequest, signal?: AbortSignal) {
  const response = await apiFetchJson<V1Envelope<BookingCheck>>("/v1/booking/check", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ include: ["dayBlocks", "suggestions"], ...request }),
    cache: "no-store",
    signal,
  });
  return response.data;
}

export type AdjustTimeResult = {
  appointment: { id: string; providerId: string; status: string; startsAtIso: string; endsAtIso: string; durationMinutes: number; bufferMinutes: number; updatedAtIso: string };
  check: BookingCheck;
};

/** One-tap fix or time edit on an existing Booked/Confirmed visit, in place (doc 64 §5.3). */
export async function adjustAppointmentTime(appointmentId: string, body: { startsAtIso: string; endsAtIso: string; providerId?: string; expectedUpdatedAtIso?: string }) {
  return apiFetchJson<AdjustTimeResult>(`/appointments/${encodeURIComponent(appointmentId)}/adjust-time`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

// ---------- clinic time (Asia/Kathmandu, fixed +05:45, no daylight saving) ----------

export const STEP_MINUTES = 5;
const NEPAL_OFFSET_MINUTES = 5 * 60 + 45;

/** Minutes since clinic midnight for an ISO time. */
export function clinicMinutes(iso: string) {
  const date = new Date(iso);
  const local = Math.floor(date.getTime() / 60_000) + NEPAL_OFFSET_MINUTES;
  return ((local % 1440) + 1440) % 1440;
}

/** Clinic date key (YYYY-MM-DD) for an ISO time. */
export function clinicDateKey(iso: string) {
  const local = new Date(new Date(iso).getTime() + NEPAL_OFFSET_MINUTES * 60_000);
  return local.toISOString().slice(0, 10);
}

/** ISO with the clinic offset, as the contract shows: "2026-12-21T14:05:00+05:45". */
export function clinicIso(dateKey: string, minutes: number) {
  return `${dateKey}T${hhmm(minutes)}:00+05:45`;
}

export function hhmm(minutes: number) {
  const safe = Math.max(0, Math.min(1440, Math.round(minutes)));
  return `${String(Math.floor(safe / 60)).padStart(2, "0")}:${String(safe % 60).padStart(2, "0")}`;
}

export function clinicTime(iso: string) {
  return hhmm(clinicMinutes(iso));
}

/** "45 min", "1 h", "1 h 30 min". */
export function lengthLabel(minutes: number) {
  if (minutes < 60) return `${minutes} min`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export function snapToStep(minutes: number) {
  return Math.round(minutes / STEP_MINUTES) * STEP_MINUTES;
}

/**
 * Typed time → minutes since midnight, 24-hour clock. Accepts "14:05", "14.05", "1405", "905", "9".
 * Returns null when it is not a time. Not snapped; the caller snaps to 5 minutes.
 */
export function parseClockInput(value: string): number | null {
  const text = value.trim();
  if (!text) return null;
  let hours: number;
  let minutes: number;
  const separated = /^(\d{1,2})[:.](\d{1,2})$/.exec(text);
  if (separated) {
    hours = Number(separated[1]);
    minutes = Number(separated[2]);
  } else if (/^\d{1,4}$/.test(text)) {
    if (text.length <= 2) { hours = Number(text); minutes = 0; }
    else { hours = Number(text.slice(0, text.length - 2)); minutes = Number(text.slice(-2)); }
  } else {
    return null;
  }
  if (hours > 24 || minutes > 59 || (hours === 24 && minutes > 0)) return null;
  return hours * 60 + minutes;
}

/** Start/End pair after Start moves: End follows and keeps the length (doc 62 §3). */
export function moveStart(start: number, end: number, nextStart: number) {
  const length = Math.max(STEP_MINUTES, end - start);
  const clampedStart = Math.max(0, Math.min(1440 - STEP_MINUTES, snapToStep(nextStart)));
  return { start: clampedStart, end: Math.min(1440, clampedStart + length) };
}

/** End moves on its own; it stays at least 5 minutes after Start and inside the day. */
export function moveEnd(start: number, nextEnd: number) {
  return { start, end: Math.max(start + STEP_MINUTES, Math.min(1440, snapToStep(nextEnd))) };
}

// ---------- labels ----------

/** The Book button states the result (doc 62 §3): Book / Book with overlap / Book outside hours. */
export function bookButtonLabel(check: Pick<BookingCheck, "result"> | null | undefined, base = "Book") {
  if (check?.result === "overlap") return `${base} with overlap`;
  if (check?.result === "outside_hours") return `${base} outside hours`;
  return base;
}

export type CheckStatusTone = "free" | "overlap" | "warning";

function overlapName(overlap: BookingCheckOverlap) {
  return overlap.clientLabel || overlap.clientName || (overlap.otherLocation ? "a visit at another location" : "a visit");
}

/** The one-line status above the footer (doc 62 §3 table). */
export function checkStatusLine(check: BookingCheck): { tone: CheckStatusTone; text: string; strong?: boolean } {
  const range = `${clinicTime(check.interval.startsAtIso)}–${clinicTime(check.interval.endsAtIso)}`;
  if (check.flags.pastTime) return { tone: "warning", text: "This time has passed" };
  const real = check.overlaps.filter((overlap) => !overlap.cleanupOnly);
  const same = real.find((overlap) => overlap.sameStart);
  if (same) return { tone: "overlap", text: `Same time as ${overlapName(same)}`, strong: true };
  if (real.length) {
    const first = real[0];
    const more = real.length > 1 ? ` and ${real.length - 1} more` : "";
    return { tone: "overlap", text: `Overlaps ${overlapName(first)} (${clinicTime(first.startsAtIso)}–${clinicTime(first.endsAtIso)}) by ${first.overlapMinutes} min${more}` };
  }
  const hours = check.warnings.find((warning) => ["OUTSIDE_HOURS", "DAY_OFF", "IN_BREAK", "BLOCKED_TIME"].includes(warning.code));
  if (hours) return { tone: "warning", text: hours.message };
  const busy = check.warnings.find((warning) => warning.code === "CLIENT_BUSY");
  if (busy) return { tone: "warning", text: busy.message };
  const duplicate = check.warnings.find((warning) => warning.code === "POSSIBLE_DUPLICATE");
  if (duplicate) return { tone: "warning", text: duplicate.message };
  const cleanup = check.overlaps.find((overlap) => overlap.cleanupOnly);
  if (cleanup) return { tone: "warning", text: `Cleanup time overlaps ${overlapName(cleanup)} by ${cleanup.overlapMinutes} min` };
  return { tone: "free", text: `Free · ${range}` };
}

/** "Overlaps M33 14:00–14:15" for the details drawer and toasts. */
export function overlapSummary(overlap: BookingCheckOverlap) {
  return `${overlap.cleanupOnly ? "Cleanup overlaps" : "Overlaps"} ${overlapName(overlap)} ${clinicTime(overlap.startsAtIso)}–${clinicTime(overlap.endsAtIso)}`;
}

/**
 * Post-save heads-up (doc 62 §4): the live check was free or showed fewer overlaps, and the
 * saved check shows a new one, so someone else booked in the meantime.
 */
export function newOverlapsSince(before: BookingCheck | null | undefined, after: BookingCheck | null | undefined) {
  if (!after) return [];
  const seen = new Set((before?.overlaps ?? []).map((overlap) => overlap.appointmentId));
  return after.overlaps.filter((overlap) => !overlap.cleanupOnly && !seen.has(overlap.appointmentId));
}

// ---------- schedule overlaps (cards) ----------

type ScheduleVisit = { id: string; providerId: string; startsAtIso: string; endsAtIso: string; bufferMinutes?: number; status: string };

const activeStatuses = new Set(["Scheduled", "Confirmed", "CheckedIn", "InProgress"]);

export type VisitOverlapMark = { kind: "overlap" | "cleanup"; withIds: string[] };

/** Overlap marks for the schedule cards: same doctor, active visits; cleanup-only overlaps are lighter. */
export function scheduleOverlapMarks(visits: readonly ScheduleVisit[]) {
  const marks = new Map<string, VisitOverlapMark>();
  const active = visits.filter((visit) => activeStatuses.has(visit.status));
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.providerId !== b.providerId) continue;
      const aStart = new Date(a.startsAtIso).getTime();
      const aEnd = new Date(a.endsAtIso).getTime();
      const bStart = new Date(b.startsAtIso).getTime();
      const bEnd = new Date(b.endsAtIso).getTime();
      const real = aStart < bEnd && bStart < aEnd;
      const aClean = aEnd + (a.bufferMinutes ?? 0) * 60_000;
      const bClean = bEnd + (b.bufferMinutes ?? 0) * 60_000;
      const cleanup = !real && aStart < bClean && bStart < aClean;
      if (!real && !cleanup) continue;
      for (const [self, other] of [[a, b], [b, a]] as const) {
        const current = marks.get(self.id);
        const kind = real || current?.kind === "overlap" ? "overlap" : "cleanup";
        marks.set(self.id, { kind, withIds: [...(current?.withIds ?? []), other.id] });
      }
    }
  }
  return marks;
}
