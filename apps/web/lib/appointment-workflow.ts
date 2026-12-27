import type { AppointmentStatus } from "./domain";

/**
 * Staff see Booked → Confirmed → Completed (doc 63, doc 64 §7). Check in and In progress are
 * retired; old CheckedIn/InProgress rows read and act as Confirmed. Cancel and No-show stay.
 */
export function displayAppointmentStatus(status: AppointmentStatus): AppointmentStatus {
  return status === "CheckedIn" || status === "InProgress" ? "Confirmed" : status;
}

export function appointmentStatusLabel(status: AppointmentStatus) {
  const shown = displayAppointmentStatus(status);
  if (shown === "Scheduled") return "Booked";
  if (shown === "NoShow") return "No-show";
  if (shown === "FollowUpRequired") return "Follow-up required";
  return shown;
}

/** The main next step. Booked can also be completed directly (see `canCompleteAppointment`). */
export function getPrimaryAppointmentAction(status: AppointmentStatus) {
  switch (displayAppointmentStatus(status)) {
    case "Scheduled": return { label: "Confirm", status: "Confirmed" as const };
    case "Confirmed": return { label: "Complete", status: "Completed" as const };
    default: return null;
  }
}

/** Booked and Confirmed visits can be completed, cancelled, marked no-show, edited or moved. */
export function isOpenAppointment(status: AppointmentStatus) {
  return displayAppointmentStatus(status) === "Scheduled" || displayAppointmentStatus(status) === "Confirmed";
}
