import type { AppointmentStatus } from "@prisma/client";

/** How far back staff may see past free times and log a past appointment. */
export const PAST_BOOKING_LIMIT_DAYS = 30;

/**
 * Statuses that do not occupy the Provider's time. Every other status, including
 * Completed and NoShow, blocks an after-the-fact log at an overlapping time.
 */
export const NON_OCCUPYING_STATUSES: AppointmentStatus[] = [
  "Cancelled",
  "Rescheduled",
];

export function pastBookingEarliestStart(now: Date) {
  return new Date(now.getTime() - PAST_BOOKING_LIMIT_DAYS * 24 * 60 * 60_000);
}

export function overlaps(
  leftStart: Date,
  leftEnd: Date,
  rightStart: Date,
  rightEnd: Date,
) {
  return leftStart < rightEnd && rightStart < leftEnd;
}
