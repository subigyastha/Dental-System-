import type { Appointment } from "./domain";
import { shortDateLabel } from "./followup-presets";
import { clinicDateTime } from "./followup-work";

/** "Thu 10 Dec · 14:00–14:45 · Dr. Sharma" (doc 61 Form 2), in clinic time. */
export function appointmentWhenLabel(startsAtIso: string, durationMinutes: number, doctorName?: string) {
  const start = new Date(startsAtIso);
  const from = clinicDateTime(start);
  const to = clinicDateTime(new Date(start.getTime() + durationMinutes * 60_000));
  const parts = [shortDateLabel(from.date), `${from.time}–${to.time}`];
  if (doctorName) parts.push(doctorName);
  return parts.join(" · ");
}

const closedStatuses: ReadonlySet<Appointment["status"]> = new Set(["Completed", "Cancelled", "NoShow", "Rescheduled"]);

/**
 * "Move that one here" needs the upcoming visit's id. Find it in the schedule data
 * already loaded: same client, same start, still open. Null hides the button.
 */
export function findUpcomingAppointment<T extends Pick<Appointment, "id" | "customerId" | "startsAtIso" | "status">>(
  appointments: readonly T[],
  clientId: string,
  atIso: string,
): T | null {
  const at = new Date(atIso).getTime();
  if (!clientId || Number.isNaN(at)) return null;
  return appointments.find((item) =>
    item.customerId === clientId &&
    !closedStatuses.has(item.status) &&
    new Date(item.startsAtIso).getTime() === at,
  ) ?? null;
}

export type ChangeTimeState =
  /** Keeps the current time (edit with a notes/procedure change). */
  | "keep"
  /** A new free time is picked. */
  | "new"
  /** Still checking whether the current time fits the new length/doctor/date. */
  | "checking"
  /** The current time no longer fits; Save waits for a new time. */
  | "doesnt-fit"
  /** Reschedule (or another date) without a new time yet. */
  | "pick";

/**
 * Edit keeps the current time when nothing that decides the time changed, or when
 * the live free times still include it. Reschedule always needs a different time.
 */
export function changeTimeState({
  isReschedule,
  originalIso,
  selectedIso,
  timeInputsChanged,
  dateChanged = false,
  slotsLoading,
  originalInSlots,
}: {
  isReschedule: boolean;
  dateChanged?: boolean;
  originalIso: string;
  selectedIso: string;
  timeInputsChanged: boolean;
  slotsLoading: boolean;
  originalInSlots: boolean;
}): ChangeTimeState {
  if (selectedIso && selectedIso !== originalIso) return "new";
  if (isReschedule || dateChanged) return "pick";
  if (!timeInputsChanged) return "keep";
  if (slotsLoading) return "checking";
  return originalInSlots ? "keep" : "doesnt-fit";
}

/** Amber line when a longer length / other doctor or date no longer fits the current time. */
export function doesntFitMessage(originalIso: string, durationMinutes: number) {
  const time = clinicDateTime(new Date(originalIso)).time;
  const hours = durationMinutes / 60;
  const length = durationMinutes % 60 === 0 ? `${hours} h` : durationMinutes > 60 ? `${Math.floor(hours)} h ${durationMinutes % 60} min` : `${durationMinutes} min`;
  return `${time} doesn't fit ${length}. Pick a new time.`;
}
