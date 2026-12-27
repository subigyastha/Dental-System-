import type { StaffBookingCheck } from "./staff-booking-check";

/** Audit fields recording what staff saw when they saved (doc 64 §1). */
export function bookingFlags(check: Pick<StaffBookingCheck, "overlaps" | "flags">) {
  return {
    overlapWith: check.overlaps.filter((item) => !item.cleanupOnly).map((item) => item.appointmentId),
    cleanupOnlyWith: check.overlaps.filter((item) => item.cleanupOnly).map((item) => item.appointmentId),
    cleanupOnly: check.flags.cleanupOnly,
    outsideHours: check.flags.outsideHours,
    pastTime: check.flags.pastTime,
  };
}

export function bookingDescription(
  check: Pick<StaffBookingCheck, "flags">,
  fallback: string,
) {
  const parts = [
    check.flags.overlap ? "Booked with overlap" : null,
    check.flags.outsideHours ? "Booked outside hours" : null,
  ].filter(Boolean);
  return parts.length ? parts.join("; ") : fallback;
}
