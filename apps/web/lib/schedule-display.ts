import type { Appointment, ProviderDayScheduleGrid } from "./domain";
import { toDateKey } from "./calendar";

export type ScheduleSlot =
  ProviderDayScheduleGrid["providers"][number]["slots"][number];

export type ScheduleSlotGroup = {
  /** The original first cell, including its API occupancy end and booking state. */
  slot: ScheduleSlot;
  /** Zero-based row in slotStarts, or the provider's sorted starts when omitted. */
  startRow: number;
  rowSpan: number;
};

export type ScheduleDisplayGroup = Omit<ScheduleSlotGroup, "slot"> & {
  slot: Omit<ScheduleSlot, "state"> & {
    state: ScheduleSlot["state"] | "HISTORY";
  };
};

/** Historical records are a display layer; the original capacity slots never change. */
export function buildDayTimeline(
  slots: readonly ScheduleSlot[],
  appointments: Iterable<Appointment>,
  providerId: string,
  dateKey: string,
  slotStarts = slots.map((slot) => slot.startTime).sort(),
) {
  const groups: ScheduleDisplayGroup[] = groupScheduleSlots(
    slots,
    slotStarts,
  ).filter((group) => group.slot.state === "BOOKED");
  // A conservative occupied grid may arrive before its updated lifecycle record.
  const historyIds = new Set(
    groups
      .map((group) => group.slot.appointmentId)
      .filter((id): id is string => !!id),
  );
  for (const appointment of appointments) {
    if (
      appointment.providerId !== providerId ||
      !["Completed", "NoShow", "Cancelled"].includes(appointment.status) ||
      !Number.isFinite(Date.parse(appointment.startsAtIso)) ||
      !Number.isFinite(appointment.durationMinutes) ||
      appointment.durationMinutes <= 0 ||
      toDateKey(appointment.startsAtIso) !== dateKey ||
      historyIds.has(appointment.id)
    )
      continue;
    const start = Date.parse(appointment.startsAtIso);
    const end = start + appointment.durationMinutes * 60_000;
    const rows = slotStarts
      .map((time, row) => ({ time: Date.parse(time), row }))
      .filter(
        ({ time }, index, all) =>
          time < end && (all[index + 1]?.time ?? time + 15 * 60_000) > start,
      );
    if (!rows.length) continue;
    historyIds.add(appointment.id);
    groups.push({
      startRow: rows[0].row,
      rowSpan: rows.length,
      slot: {
        startTime: appointment.startsAtIso,
        endTime: new Date(end).toISOString(),
        state: "HISTORY",
        appointmentId: appointment.id,
      },
    });
  }
  // Overlapping records use separate lanes, so a replacement cannot cover history.
  const laneEnds: number[] = [];
  const records = groups
    .sort(
      (a, b) =>
        a.startRow - b.startRow ||
        Number(a.slot.state === "HISTORY") -
          Number(b.slot.state === "HISTORY") ||
        (a.slot.appointmentId ?? "").localeCompare(b.slot.appointmentId ?? ""),
    )
    .map((group) => {
      let lane = laneEnds.findIndex((end) => end <= group.startRow);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = group.startRow + group.rowSpan;
      return { group, lane };
    });
  return { records, laneCount: Math.max(1, laneEnds.length) };
}

/** A time overlap is a display hint, not a permanent replacement relationship. */
export function cancelledVisitsInTime(
  appointment: Appointment,
  appointments: Iterable<Appointment>,
) {
  if (appointment.status === "Cancelled") return [];
  const start = Date.parse(appointment.startsAtIso);
  const end = start + appointment.durationMinutes * 60_000;
  return [...appointments].filter(
    (previous) =>
      previous.id !== appointment.id &&
      previous.providerId === appointment.providerId &&
      previous.organizationId === appointment.organizationId &&
      previous.status === "Cancelled" &&
      Date.parse(previous.startsAtIso) < end &&
      Date.parse(previous.startsAtIso) + previous.durationMinutes * 60_000 >
        start,
  );
}

export function replacementCancellationNote(
  appointment: Appointment,
  appointments: Iterable<Appointment>,
) {
  const cancelled = cancelledVisitsInTime(appointment, appointments);
  const active = ["Scheduled", "Confirmed", "CheckedIn", "InProgress"].includes(appointment.status);
  return cancelled.length
    ? `${active ? "Rebooked time" : "Cancellation history"} · ${cancelled.length} ${active ? "prior cancellation" : "cancelled visit"}${cancelled.length === 1 ? "" : "s"}: ${cancelled.map((previous) => previous.cancellationReason || "Reason not recorded").join("; ")}`
    : undefined;
}

/**
 * Call separately for each provider. Consecutive booked cells of one visit merge into one block,
 * even when the shared grid has extra rows from another provider's off-grid start, or the clinic
 * grid steps by more than 15 minutes. Cells without an ID (details hidden by a location filter)
 * merge only when they share the same occupied end, which separates back-to-back visits.
 */
export function groupScheduleSlots(
  slots: readonly ScheduleSlot[],
  slotStarts?: readonly string[],
  intervalMinutes = 15,
): ScheduleSlotGroup[] {
  const ordered = [...slots].sort(
    (left, right) => Date.parse(left.startTime) - Date.parse(right.startTime),
  );
  const rows = new Map(
    (slotStarts ?? ordered.map((slot) => slot.startTime)).map(
      (start, index) => [start, index],
    ),
  );
  const groups: ScheduleSlotGroup[] = [];
  let previous: ScheduleSlot | undefined;

  for (const slot of ordered) {
    const startRow = rows.get(slot.startTime);
    if (startRow === undefined) {
      previous = undefined;
      continue;
    }
    const group = groups.at(-1);
    const canMerge =
      group &&
      previous &&
      startRow > group.startRow + group.rowSpan - 1 &&
      isSameBookedVisit(previous, slot, intervalMinutes);

    if (canMerge) {
      group.rowSpan = startRow - group.startRow + 1;
    } else {
      groups.push({ slot, startRow, rowSpan: 1 });
    }
    previous = slot;
  }

  return groups;
}

function isSameBookedVisit(
  previous: ScheduleSlot,
  slot: ScheduleSlot,
  intervalMinutes: number,
) {
  if (previous.state !== "BOOKED" || slot.state !== "BOOKED") return false;
  const previousStart = Date.parse(previous.startTime);
  const start = Date.parse(slot.startTime);
  if (!(start > previousStart)) return false;
  // The occupied end (visit end + buffer) must reach this cell, so a real gap still splits.
  const previousEnd = Date.parse(previous.endTime);
  const covered =
    start - previousStart <= intervalMinutes * 60_000 ||
    (Number.isFinite(previousEnd) && start < previousEnd);
  if (!covered) return false;
  const previousId = previous.appointmentId?.trim();
  const id = slot.appointmentId?.trim();
  if (previousId || id) return previousId === id;
  return (
    Number.isFinite(previousEnd) &&
    previousEnd === Date.parse(slot.endTime)
  );
}
