import type { Appointment, ProviderDayScheduleGrid } from "./domain";
import { toDateKey } from "./calendar";
import { scheduleOverlapMarks } from "./booking-check";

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

export type DayTimelineRecord = {
  group: ScheduleDisplayGroup;
  lane: number;
  /** Exact-minute placement inside the spanned rows, in row heights (doc 62 §4). */
  top: number;
  height: number;
  /** Same-doctor overlap with another active visit; "cleanup" when only cleanup time overlaps. */
  overlap?: "overlap" | "cleanup";
};

const activeStatuses = new Set(["Scheduled", "Confirmed", "CheckedIn", "InProgress"]);
const historyStatuses = new Set(["Completed", "NoShow", "Cancelled"]);

/**
 * One card per visit at its exact minutes (doc 62 §4). Active visits come from the loaded
 * appointments, so visits that overlap each get a card, side by side in their own lanes, with an
 * Overlap mark. Grid cells whose visit is not loaded (hidden by a location filter) still show as
 * occupied. History records are a display layer; the original capacity slots never change.
 */
export function buildDayTimeline(
  slots: readonly ScheduleSlot[],
  appointments: Iterable<Appointment>,
  providerId: string,
  dateKey: string,
  slotStarts = slots.map((slot) => slot.startTime).sort(),
) {
  const starts = slotStarts.map((time) => Date.parse(time));
  const rowEnd = (row: number) => starts[row + 1] ?? starts[row] + Math.max(5, (starts[row] - (starts[row - 1] ?? starts[row] - 15 * 60_000)) / 60_000) * 60_000;
  /** Row index plus the fraction of that row, for any time. */
  const position = (time: number) => {
    if (!starts.length || time <= starts[0]) return 0;
    let row = 0;
    while (row + 1 < starts.length && starts[row + 1] <= time) row += 1;
    const end = rowEnd(row);
    if (time >= end) return row + 1;
    return row + (time - starts[row]) / (end - starts[row]);
  };
  const gridEnd = starts.length ? rowEnd(starts.length - 1) : 0;

  const visits = new Map<string, Appointment>();
  for (const appointment of appointments) {
    const start = Date.parse(appointment.startsAtIso);
    if (
      appointment.providerId !== providerId ||
      !(activeStatuses.has(appointment.status) || historyStatuses.has(appointment.status)) ||
      !Number.isFinite(start) ||
      !Number.isFinite(appointment.durationMinutes) ||
      appointment.durationMinutes <= 0 ||
      toDateKey(appointment.startsAtIso) !== dateKey ||
      visits.has(appointment.id)
    )
      continue;
    visits.set(appointment.id, appointment);
  }

  type Item = { slot: ScheduleDisplayGroup["slot"]; start: number; end: number; history: boolean };
  const items: Item[] = [];
  const gridSlotById = new Map<string, ScheduleSlot>();
  for (const group of groupScheduleSlots(slots, slotStarts)) {
    if (group.slot.state !== "BOOKED") continue;
    const id = group.slot.appointmentId;
    if (id && visits.has(id)) {
      if (!gridSlotById.has(id)) gridSlotById.set(id, group.slot);
      continue;
    }
    // Occupied without a loaded visit: keep the grid's own block.
    items.push({ slot: group.slot, start: Date.parse(group.slot.startTime), end: starts[group.startRow + group.rowSpan] ?? Date.parse(group.slot.endTime), history: false });
  }
  for (const appointment of visits.values()) {
    const start = Date.parse(appointment.startsAtIso);
    const end = start + appointment.durationMinutes * 60_000;
    if (!starts.length || end <= starts[0] || start >= gridEnd) continue;
    const history = !activeStatuses.has(appointment.status);
    const base = gridSlotById.get(appointment.id);
    items.push({
      start,
      end,
      history,
      slot: {
        ...(base ?? {}),
        startTime: new Date(start).toISOString(),
        endTime: new Date(end).toISOString(),
        state: history ? "HISTORY" : "BOOKED",
        appointmentId: appointment.id,
      },
    });
  }

  const marks = scheduleOverlapMarks(
    [...visits.values()].map((item) => ({
      id: item.id,
      providerId: item.providerId,
      startsAtIso: item.startsAtIso,
      endsAtIso: new Date(Date.parse(item.startsAtIso) + item.durationMinutes * 60_000).toISOString(),
      bufferMinutes: item.bufferMinutes,
      status: item.status,
    })),
  );

  // Visits that overlap in time use separate lanes, so nothing covers another card.
  const laneEnds: number[] = [];
  const records: DayTimelineRecord[] = items
    .sort((a, b) => a.start - b.start || Number(a.history) - Number(b.history) || (a.slot.appointmentId ?? "").localeCompare(b.slot.appointmentId ?? ""))
    .map((item) => {
      let lane = laneEnds.findIndex((end) => end <= item.start);
      if (lane < 0) lane = laneEnds.length;
      laneEnds[lane] = item.end;
      const from = position(item.start);
      const to = Math.max(from + 0.01, position(item.end));
      const startRow = Math.min(Math.max(0, starts.length - 1), Math.floor(from));
      const rowSpan = Math.max(1, Math.ceil(to - 1e-9) - startRow);
      const mark = item.slot.appointmentId ? marks.get(item.slot.appointmentId) : undefined;
      return { group: { slot: item.slot, startRow, rowSpan }, lane, top: from - startRow, height: to - from, overlap: item.history ? undefined : mark?.kind };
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
