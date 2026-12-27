import { BadRequestException } from "@nestjs/common";
import type { AppointmentStatus } from "@prisma/client";

import { getNepalAdDateKeyFromIso, getNepalMinutesFromIso } from "../../lib/nepal-time";

/** Staff book by start and end time in 5-minute steps (doc 64 §1). */
export const BOOKING_STEP_MINUTES = 5;
export const MIN_BOOKING_MINUTES = 5;
export const MAX_BOOKING_MINUTES = 1440;

/** Statuses that occupy a doctor's time for overlap reporting. */
export const OVERLAP_STATUSES: AppointmentStatus[] = [
  "Scheduled",
  "Confirmed",
  "CheckedIn",
  "InProgress",
];
/** Logging a past booking also counts visits that were completed (owner Q5). */
export const PAST_OVERLAP_STATUSES: AppointmentStatus[] = [
  ...OVERLAP_STATUSES,
  "Completed",
];

export function isValidBookingLength(minutes: unknown): minutes is number {
  return (
    typeof minutes === "number" &&
    Number.isInteger(minutes) &&
    minutes >= MIN_BOOKING_MINUTES &&
    minutes <= MAX_BOOKING_MINUTES &&
    minutes % BOOKING_STEP_MINUTES === 0
  );
}

export const BOOKING_LENGTH_MESSAGE =
  "Length must be 5-1440 minutes in 5-minute steps.";

function invalidTime(message: string): never {
  throw new BadRequestException({ code: "INVALID_TIME", message });
}

/**
 * Validates a staff booking time. Only data errors are refused: a bad date,
 * an off-grid start, end not after start, a bad length, or crossing midnight.
 * `endsAtIso` wins; `durationMinutes` alone is accepted for older clients and
 * must match the end when both are sent.
 */
export function normalizeStaffBookingTime(input: {
  startsAtIso: string;
  endsAtIso?: string;
  durationMinutes?: number;
}) {
  const startsAt = new Date(input.startsAtIso);
  if (Number.isNaN(startsAt.getTime())) invalidTime("Choose a valid start time.");
  if (
    startsAt.getUTCSeconds() !== 0 ||
    startsAt.getUTCMilliseconds() !== 0 ||
    getNepalMinutesFromIso(startsAt.toISOString()) % BOOKING_STEP_MINUTES !== 0
  ) {
    invalidTime("Start time must be on a 5-minute mark.");
  }
  let endsAt: Date;
  if (input.endsAtIso !== undefined) {
    endsAt = new Date(input.endsAtIso);
    if (Number.isNaN(endsAt.getTime())) invalidTime("Choose a valid end time.");
  } else if (input.durationMinutes !== undefined) {
    endsAt = new Date(startsAt.getTime() + input.durationMinutes * 60_000);
  } else {
    invalidTime("Choose an end time.");
  }
  if (endsAt <= startsAt) invalidTime("End time must be after the start time.");
  const durationMinutes = (endsAt.getTime() - startsAt.getTime()) / 60_000;
  if (!isValidBookingLength(durationMinutes)) invalidTime(BOOKING_LENGTH_MESSAGE);
  if (input.durationMinutes !== undefined && input.durationMinutes !== durationMinutes) {
    invalidTime("Length does not match the start and end times.");
  }
  const startDateKey = getNepalAdDateKeyFromIso(startsAt.toISOString());
  const lastMinuteDateKey = getNepalAdDateKeyFromIso(
    new Date(endsAt.getTime() - 60_000).toISOString(),
  );
  if (startDateKey !== lastMinuteDateKey) invalidTime("A booking cannot cross midnight.");
  return { startsAt, endsAt, durationMinutes, dateKey: startDateKey };
}

export type TimedVisit = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  bufferMinutes: number;
};

export type OverlapFinding<T extends TimedVisit> = {
  visit: T;
  overlapMinutes: number;
  cleanupOnly: boolean;
  sameStart: boolean;
};

const cleanupEnd = (visit: { endsAt: Date; bufferMinutes: number }) =>
  new Date(visit.endsAt.getTime() + visit.bufferMinutes * 60_000);

/**
 * Half-open overlap: back-to-back (end = next start) is free. A cleanup-only
 * overlap touches only the cleanup time after one of the two visits.
 */
export function findOverlaps<T extends TimedVisit>(
  candidate: { startsAt: Date; endsAt: Date; bufferMinutes: number },
  visits: T[],
): OverlapFinding<T>[] {
  const findings: OverlapFinding<T>[] = [];
  for (const visit of visits) {
    const coreStart = Math.max(candidate.startsAt.getTime(), visit.startsAt.getTime());
    const coreEnd = Math.min(candidate.endsAt.getTime(), visit.endsAt.getTime());
    if (coreStart < coreEnd) {
      findings.push({
        visit,
        overlapMinutes: Math.round((coreEnd - coreStart) / 60_000),
        cleanupOnly: false,
        sameStart: candidate.startsAt.getTime() === visit.startsAt.getTime(),
      });
      continue;
    }
    const withCleanup =
      candidate.startsAt < cleanupEnd(visit) && visit.startsAt < cleanupEnd(candidate);
    if (withCleanup) {
      const start = Math.max(candidate.startsAt.getTime(), visit.startsAt.getTime());
      const end = Math.min(cleanupEnd(candidate).getTime(), cleanupEnd(visit).getTime());
      findings.push({
        visit,
        overlapMinutes: Math.max(0, Math.round((end - start) / 60_000)),
        cleanupOnly: true,
        sameStart: false,
      });
    }
  }
  return findings.sort((left, right) => left.visit.startsAt.getTime() - right.visit.startsAt.getTime());
}

/** Merges intervals so overlapping visits are not counted twice. */
export function mergeIntervals(intervals: Array<{ start: number; end: number }>) {
  const sorted = intervals
    .filter((item) => item.end > item.start)
    .sort((left, right) => left.start - right.start);
  const merged: Array<{ start: number; end: number }> = [];
  for (const item of sorted) {
    const last = merged[merged.length - 1];
    if (last && item.start <= last.end) last.end = Math.max(last.end, item.end);
    else merged.push({ ...item });
  }
  return merged;
}

export function busyMinutes(intervals: Array<{ start: number; end: number }>) {
  return mergeIntervals(intervals).reduce((sum, item) => sum + (item.end - item.start), 0);
}

/**
 * Staff see Booked → Confirmed → Completed. Check-in and In progress are no
 * longer used; old records keep their stored value and read as Confirmed.
 */
export function displayAppointmentStatus<S extends string>(status: S): S | "Confirmed" {
  return status === "CheckedIn" || status === "InProgress" ? "Confirmed" : status;
}

export function roundUpToStep(minutes: number, step = BOOKING_STEP_MINUTES) {
  return Math.ceil(minutes / step) * step;
}
