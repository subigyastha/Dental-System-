/**
 * "Adjust" from a heads-up toast opens that visit's details on the schedule or Today page.
 * The page that has the visit loaded takes the request; a page opened later picks it up.
 */
let pendingAppointmentId: string | null = null;

export const OPEN_APPOINTMENT_EVENT = "clinicflow:open-appointment";

export function requestOpenAppointment(appointmentId: string) {
  pendingAppointmentId = appointmentId;
  if (typeof window !== "undefined") window.dispatchEvent(new CustomEvent(OPEN_APPOINTMENT_EVENT, { detail: { appointmentId } }));
}

/** Returns the pending visit id when `has` finds it, and clears the request. */
export function takeOpenAppointment(has: (appointmentId: string) => boolean) {
  if (!pendingAppointmentId || !has(pendingAppointmentId)) return null;
  const id = pendingAppointmentId;
  pendingAppointmentId = null;
  return id;
}
