import type { AppointmentStatus } from "@prisma/client";

import {
  buildNepalIsoFromDateAndTime,
  getNepalMinutesFromIso,
  inputTimeToMinutes,
  minutesToTimeLabel,
} from "../../lib/nepal-time";
import {
  BOOKING_STEP_MINUTES,
  findOverlaps,
  mergeIntervals,
  MIN_BOOKING_MINUTES,
} from "./booking-time";

/** Inform, don't block (doc 62/64): the result of checking a staff booking. */
export type StaffBookingResult = "free" | "cleanup_overlap" | "outside_hours" | "overlap";

export type StaffBookingOverlap = {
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

export type StaffBookingWarning = {
  code:
    | "OUTSIDE_HOURS"
    | "DAY_OFF"
    | "IN_BREAK"
    | "BLOCKED_TIME"
    | "CLIENT_BUSY"
    | "POSSIBLE_DUPLICATE"
    | "PAST_TIME"
    | "HELD_ONLINE";
  message: string;
  appointmentId?: string;
  providerId?: string;
  startsAtIso?: string;
  endsAtIso?: string;
};

export type StaffBookingSuggestion = {
  kind:
    | "start_after"
    | "end_before"
    | "shorten_to_fit"
    | "next_working_time"
    | "other_provider";
  label: string;
  startsAtIso: string;
  endsAtIso: string;
  providerId?: string;
};

export type StaffBookingDayBlocks = {
  dateKey: string;
  providerId: string;
  workingHours: Array<{ startsAtIso: string; endsAtIso: string }>;
  breaks: Array<{ startsAtIso: string; endsAtIso: string; reason: string }>;
  blocked: Array<{ startsAtIso: string; endsAtIso: string; reason: string }>;
  visits: Array<{
    appointmentId: string;
    label: string | null;
    startsAtIso: string;
    endsAtIso: string;
    cleanupEndsAtIso: string;
    status: string;
    otherLocation: boolean;
  }>;
};

export type StaffBookingCheck = {
  result: StaffBookingResult;
  interval: {
    startsAtIso: string;
    endsAtIso: string;
    durationMinutes: number;
    bufferMinutes: number;
  };
  flags: {
    overlap: boolean;
    cleanupOnly: boolean;
    outsideHours: boolean;
    pastTime: boolean;
    possibleDuplicate: boolean;
  };
  overlaps: StaffBookingOverlap[];
  warnings: StaffBookingWarning[];
  suggestions?: StaffBookingSuggestion[];
  dayBlocks?: StaffBookingDayBlocks;
  checkedAtIso: string;
};

export type DayVisit = {
  id: string;
  startsAt: Date;
  endsAt: Date;
  bufferMinutes: number;
  status: AppointmentStatus;
  locationId: string | null;
  customerId: string;
  customer: { fullName: string; patientCode: string | null } | null;
};

export type DayWindow = {
  startsAtLocal: string;
  endsAtLocal: string;
  bufferMinutes: number;
};

export type DayContext = {
  providerName: string;
  availability: DayWindow[];
  recurringBlocks: Array<{ startsAtLocal: string; endsAtLocal: string; reason: string }>;
  blockedTimes: Array<{ startsAt: Date; endsAt: Date; reason: string }>;
};

const iso = (date: Date) => date.toISOString();
const plusMinutes = (date: Date, minutes: number) => new Date(date.getTime() + minutes * 60_000);
const cleanupEnd = (visit: { endsAt: Date; bufferMinutes: number }) =>
  plusMinutes(visit.endsAt, visit.bufferMinutes);

export function localTimeLabel(date: Date) {
  return minutesToTimeLabel(getNepalMinutesFromIso(iso(date)));
}

export function windowRange(dateKey: string, window: { startsAtLocal: string; endsAtLocal: string }) {
  return {
    start: new Date(buildNepalIsoFromDateAndTime(dateKey, window.startsAtLocal)),
    end: new Date(buildNepalIsoFromDateAndTime(dateKey, window.endsAtLocal)),
  };
}

/** The working-hours window holding the whole visit, if any. */
export function containingWindow<T extends DayWindow>(
  dateKey: string,
  windows: T[],
  startsAt: Date,
  endsAt: Date,
) {
  return windows.find((window) => {
    const range = windowRange(dateKey, window);
    return startsAt >= range.start && endsAt <= range.end;
  });
}

export function visitLabel(visit: DayVisit) {
  return visit.customer?.patientCode ?? visit.customer?.fullName ?? null;
}

/** Pure part of the check: everything after the rows are loaded. */
export function evaluateStaffBooking(input: {
  dateKey: string;
  providerId: string;
  locationId?: string;
  clientId?: string;
  startsAt: Date;
  endsAt: Date;
  bufferMinutes: number;
  now: Date;
  context: DayContext;
  visits: DayVisit[];
  clientVisitsElsewhere: Array<DayVisit & { providerId: string; providerName: string }>;
  foreignHolds: Array<{ startsAt: Date; endsAt: Date; bufferMinutes: number }>;
  canSeeLocation: (locationId: string | null) => boolean;
  include?: { suggestions?: boolean; dayBlocks?: boolean };
}): StaffBookingCheck {
  const { startsAt, endsAt, bufferMinutes, context } = input;
  const durationMinutes = Math.round((endsAt.getTime() - startsAt.getTime()) / 60_000);
  const candidate = { startsAt, endsAt, bufferMinutes };
  const visible = (visit: DayVisit) =>
    visit.locationId === input.locationId || input.canSeeLocation(visit.locationId);

  const overlaps = findOverlaps(candidate, input.visits).map((finding) => {
    const visit = finding.visit;
    const shown = visible(visit);
    return {
      appointmentId: visit.id,
      clientLabel: shown ? visitLabel(visit) : null,
      clientName: shown ? visit.customer?.fullName ?? null : null,
      startsAtIso: iso(visit.startsAt),
      endsAtIso: iso(visit.endsAt),
      cleanupEndsAtIso: iso(cleanupEnd(visit)),
      overlapMinutes: finding.overlapMinutes,
      cleanupOnly: finding.cleanupOnly,
      sameStart: finding.sameStart,
      sameClient: Boolean(input.clientId && visit.customerId === input.clientId),
      status: visit.status,
      otherLocation: visit.locationId !== input.locationId,
    } satisfies StaffBookingOverlap;
  });

  const warnings: StaffBookingWarning[] = [];
  const name = context.providerName;
  if (!context.availability.length) {
    warnings.push({ code: "DAY_OFF", message: `${name} is not working this day` });
  } else if (!containingWindow(input.dateKey, context.availability, startsAt, endsAt)) {
    const ranges = context.availability.map((window) => windowRange(input.dateKey, window));
    const firstStart = ranges.reduce((min, range) => (range.start < min ? range.start : min), ranges[0].start);
    const lastEnd = ranges.reduce((max, range) => (range.end > max ? range.end : max), ranges[0].end);
    const message = startsAt < firstStart
      ? `Before ${name}'s hours (${localTimeLabel(firstStart)})`
      : endsAt > lastEnd
        ? `After ${name}'s hours (${localTimeLabel(lastEnd)})`
        : `Outside ${name}'s hours`;
    warnings.push({ code: "OUTSIDE_HOURS", message });
  }
  for (const block of context.recurringBlocks) {
    const range = windowRange(input.dateKey, block);
    if (startsAt < range.end && endsAt > range.start) {
      warnings.push({
        code: "IN_BREAK",
        message: `${block.reason || "Break"} ${localTimeLabel(range.start)}–${localTimeLabel(range.end)}`,
        startsAtIso: iso(range.start),
        endsAtIso: iso(range.end),
      });
    }
  }
  for (const blocked of context.blockedTimes) {
    if (startsAt < blocked.endsAt && endsAt > blocked.startsAt) {
      warnings.push({
        code: "BLOCKED_TIME",
        message: `Blocked: ${blocked.reason || "time off"}`,
        startsAtIso: iso(blocked.startsAt),
        endsAtIso: iso(blocked.endsAt),
      });
    }
  }
  for (const visit of input.clientVisitsElsewhere) {
    if (startsAt < visit.endsAt && visit.startsAt < endsAt) {
      warnings.push({
        code: "CLIENT_BUSY",
        message: `${visitLabel(visit) ?? "Client"} is with ${visit.providerName} ${localTimeLabel(visit.startsAt)}–${localTimeLabel(visit.endsAt)}`,
        appointmentId: visit.id,
        providerId: visit.providerId,
        startsAtIso: iso(visit.startsAt),
        endsAtIso: iso(visit.endsAt),
      });
    }
  }
  const duplicate = overlaps.find((item) => item.sameClient && item.sameStart);
  if (duplicate) {
    warnings.push({
      code: "POSSIBLE_DUPLICATE",
      message: `This looks like a duplicate of ${duplicate.clientLabel ?? "a visit"} ${localTimeLabel(new Date(duplicate.startsAtIso))}`,
      appointmentId: duplicate.appointmentId,
      startsAtIso: duplicate.startsAtIso,
      endsAtIso: duplicate.endsAtIso,
    });
  }
  if (startsAt < input.now) {
    warnings.push({ code: "PAST_TIME", message: "This time has passed" });
  }
  const heldOnline = input.foreignHolds.some(
    (hold) => startsAt < cleanupEnd(hold) && hold.startsAt < cleanupEnd(candidate),
  );
  if (heldOnline) {
    warnings.push({ code: "HELD_ONLINE", message: "Someone is holding this time for an online booking" });
  }

  const overlap = overlaps.some((item) => !item.cleanupOnly);
  const cleanupOnly = !overlap && overlaps.length > 0;
  const outsideHours = warnings.some((item) =>
    ["OUTSIDE_HOURS", "DAY_OFF", "IN_BREAK", "BLOCKED_TIME"].includes(item.code),
  );
  const result: StaffBookingResult = overlap
    ? "overlap"
    : outsideHours
      ? "outside_hours"
      : cleanupOnly
        ? "cleanup_overlap"
        : "free";

  const check: StaffBookingCheck = {
    result,
    interval: { startsAtIso: iso(startsAt), endsAtIso: iso(endsAt), durationMinutes, bufferMinutes },
    flags: {
      overlap,
      cleanupOnly,
      outsideHours,
      pastTime: startsAt < input.now,
      possibleDuplicate: Boolean(duplicate),
    },
    overlaps,
    warnings,
    checkedAtIso: iso(input.now),
  };

  if (input.include?.suggestions) {
    check.suggestions = sameDoctorSuggestions(input, durationMinutes, result);
  }
  if (input.include?.dayBlocks) {
    check.dayBlocks = {
      dateKey: input.dateKey,
      providerId: input.providerId,
      workingHours: context.availability.map((window) => {
        const range = windowRange(input.dateKey, window);
        return { startsAtIso: iso(range.start), endsAtIso: iso(range.end) };
      }),
      breaks: context.recurringBlocks.map((block) => {
        const range = windowRange(input.dateKey, block);
        return { startsAtIso: iso(range.start), endsAtIso: iso(range.end), reason: block.reason };
      }),
      blocked: context.blockedTimes.map((blocked) => ({
        startsAtIso: iso(blocked.startsAt),
        endsAtIso: iso(blocked.endsAt),
        reason: blocked.reason,
      })),
      visits: input.visits.map((visit) => ({
        appointmentId: visit.id,
        label: visible(visit) ? visitLabel(visit) : null,
        startsAtIso: iso(visit.startsAt),
        endsAtIso: iso(visit.endsAt),
        cleanupEndsAtIso: iso(cleanupEnd(visit)),
        status: visit.status,
        otherLocation: visit.locationId !== input.locationId,
      })),
    };
  }
  return check;
}

/** Is [start, end) free of visits (with cleanup) and inside working hours? */
export function isFreeInsideHours(
  dateKey: string,
  context: Pick<DayContext, "availability" | "recurringBlocks" | "blockedTimes">,
  visits: Array<{ id: string; startsAt: Date; endsAt: Date; bufferMinutes: number }>,
  startsAt: Date,
  endsAt: Date,
  bufferMinutes: number,
) {
  if (!containingWindow(dateKey, context.availability, startsAt, endsAt)) return false;
  const reservedEnd = plusMinutes(endsAt, bufferMinutes);
  if (context.recurringBlocks.some((block) => {
    const range = windowRange(dateKey, block);
    return startsAt < range.end && reservedEnd > range.start;
  })) return false;
  if (context.blockedTimes.some((blocked) => startsAt < blocked.endsAt && reservedEnd > blocked.startsAt)) {
    return false;
  }
  return findOverlaps({ startsAt, endsAt, bufferMinutes }, visits).length === 0;
}

const ceilToStep = (date: Date) => {
  const step = BOOKING_STEP_MINUTES * 60_000;
  return new Date(Math.ceil(date.getTime() / step) * step);
};
const floorToStep = (date: Date) => {
  const step = BOOKING_STEP_MINUTES * 60_000;
  return new Date(Math.floor(date.getTime() / step) * step);
};

function sameDoctorSuggestions(
  input: Parameters<typeof evaluateStaffBooking>[0],
  durationMinutes: number,
  result: StaffBookingResult,
): StaffBookingSuggestion[] {
  if (result === "free") return [];
  const { startsAt, endsAt, bufferMinutes, context, dateKey } = input;
  const suggestions: StaffBookingSuggestion[] = [];
  const add = (
    kind: StaffBookingSuggestion["kind"],
    label: (start: Date, end: Date) => string,
    start: Date,
    end: Date,
  ) => {
    if (end <= start || (end.getTime() - start.getTime()) / 60_000 < MIN_BOOKING_MINUTES) return;
    if (start.getTime() === startsAt.getTime() && end.getTime() === endsAt.getTime()) return;
    if (start < input.now && !(startsAt < input.now)) return;
    if (!isFreeInsideHours(dateKey, context, input.visits, start, end, bufferMinutes)) return;
    if (suggestions.some((item) => item.startsAtIso === iso(start) && item.endsAtIso === iso(end))) return;
    suggestions.push({ kind, label: label(start, end), startsAtIso: iso(start), endsAtIso: iso(end) });
  };

  const clashing = findOverlaps({ startsAt, endsAt, bufferMinutes }, input.visits).map((item) => item.visit);
  if (clashing.length) {
    const latest = clashing.reduce((max, visit) => (cleanupEnd(visit) > cleanupEnd(max) ? visit : max));
    const label = visitLabel(latest as DayVisit);
    const after = ceilToStep(cleanupEnd(latest));
    add(
      "start_after",
      (start) => `Start after ${label ?? "that visit"} (${localTimeLabel(start)})`,
      after,
      plusMinutes(after, durationMinutes),
    );
    const next = clashing
      .filter((visit) => visit.startsAt > startsAt)
      .reduce<DayVisit | undefined>((min, visit) => (!min || visit.startsAt < min.startsAt ? visit as DayVisit : min), undefined);
    if (next) {
      const end = floorToStep(plusMinutes(next.startsAt, -bufferMinutes));
      add(
        "end_before",
        (_start, finish) => `End before next (${localTimeLabel(finish)})`,
        plusMinutes(end, -durationMinutes),
        end,
      );
      add(
        "shorten_to_fit",
        (start, finish) => `Shorten to fit (${Math.round((finish.getTime() - start.getTime()) / 60_000)} min)`,
        startsAt,
        end,
      );
    }
  }

  // Nearest free start inside working hours: first later the same day, else
  // the latest earlier one (e.g. "Move to 16:15" when 16:45 runs past hours).
  const windows = [...context.availability].sort((left, right) =>
    inputTimeToMinutes(left.startsAtLocal) - inputTimeToMinutes(right.startsAtLocal),
  );
  const fits = (start: Date) =>
    !(start < input.now && !(startsAt < input.now)) &&
    isFreeInsideHours(dateKey, context, input.visits, start, plusMinutes(start, durationMinutes), bufferMinutes);
  let nearest: Date | undefined;
  for (const window of windows) {
    const range = windowRange(dateKey, window);
    for (
      let cursor = ceilToStep(new Date(Math.max(range.start.getTime(), startsAt.getTime())));
      plusMinutes(cursor, durationMinutes) <= range.end;
      cursor = plusMinutes(cursor, BOOKING_STEP_MINUTES)
    ) {
      if (cursor.getTime() !== startsAt.getTime() && fits(cursor)) { nearest = cursor; break; }
    }
    if (nearest) break;
  }
  if (!nearest) {
    for (const window of [...windows].reverse()) {
      const range = windowRange(dateKey, window);
      for (
        let cursor = floorToStep(new Date(Math.min(range.end.getTime() - durationMinutes * 60_000, startsAt.getTime())));
        cursor >= range.start;
        cursor = plusMinutes(cursor, -BOOKING_STEP_MINUTES)
      ) {
        if (cursor.getTime() !== startsAt.getTime() && fits(cursor)) { nearest = cursor; break; }
      }
      if (nearest) break;
    }
  }
  if (nearest) {
    add(
      "next_working_time",
      (start) => `Move to ${localTimeLabel(start)}`,
      nearest,
      plusMinutes(nearest, durationMinutes),
    );
  }
  return suggestions.slice(0, 3);
}

/** Free gaps between real busy intervals inside working hours (doc 62 §5.6). */
export function freeGaps(
  dateKey: string,
  context: Pick<DayContext, "availability" | "recurringBlocks" | "blockedTimes">,
  visits: Array<{ startsAt: Date; endsAt: Date; bufferMinutes: number }>,
) {
  const busy = mergeIntervals([
    ...visits.map((visit) => ({ start: visit.startsAt.getTime(), end: cleanupEnd(visit).getTime() })),
    ...context.recurringBlocks.map((block) => {
      const range = windowRange(dateKey, block);
      return { start: range.start.getTime(), end: range.end.getTime() };
    }),
    ...context.blockedTimes.map((blocked) => ({ start: blocked.startsAt.getTime(), end: blocked.endsAt.getTime() })),
  ]);
  const gaps: Array<{ start: Date; end: Date }> = [];
  for (const window of context.availability) {
    const range = windowRange(dateKey, window);
    let cursor = range.start.getTime();
    for (const item of busy) {
      if (item.end <= cursor || item.start >= range.end.getTime()) continue;
      if (item.start > cursor) gaps.push({ start: new Date(cursor), end: new Date(item.start) });
      cursor = Math.max(cursor, item.end);
    }
    if (cursor < range.end.getTime()) gaps.push({ start: new Date(cursor), end: range.end });
  }
  return gaps;
}
