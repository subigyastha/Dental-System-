import { clinicDateTime } from "./followup-work";

/**
 * Next follow-up presets (plan 60 §3b R17). Dates are clinic dates (Asia/Kathmandu).
 * A preset with a `time` is a timed follow-up; without one it is a whole-day follow-up.
 */
export type FollowupPresetKey =
  | "in-2-hours" | "this-evening" | "tomorrow" | "3-days" | "1-week" | "2-weeks" | "1-month" | "3-months" | "6-months";

export type FollowupPreset = { key: FollowupPresetKey; label: string; date: string; time?: string };

export const EVENING_TIME = "17:00";
/** No-answer default switches from "In 2 hours" to "Tomorrow" at this clinic time. */
export const NO_ANSWER_CUTOFF = "15:00";

export function addDaysToDateKey(dateKey: string, days: number) {
  const value = new Date(dateKey + "T00:00:00Z");
  value.setUTCDate(value.getUTCDate() + days);
  return value.toISOString().slice(0, 10);
}

/** Calendar months, clamped to the last day of the month (31 Jan + 1 month = 28/29 Feb). */
export function addMonthsToDateKey(dateKey: string, months: number) {
  const [year, month, day] = dateKey.split("-").map(Number);
  const target = new Date(Date.UTC(year, month - 1 + months, 1));
  const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate();
  target.setUTCDate(Math.min(day, lastDay));
  return target.toISOString().slice(0, 10);
}

function roundUpToQuarter(time: string) {
  const [hours, minutes] = time.split(":").map(Number);
  const total = Math.ceil((hours * 60 + minutes) / 15) * 15;
  return { total, label: `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}` };
}

/** All call presets that have not passed yet, in display order (same-day first). */
export function followupCallPresets(now = new Date()): FollowupPreset[] {
  const today = clinicDateTime(now).date;
  const inTwoHours = clinicDateTime(new Date(now.getTime() + 2 * 3600_000));
  const rounded = roundUpToQuarter(inTwoHours.time);
  const presets: FollowupPreset[] = [];
  // Hidden once it would fall on another day (late evening).
  if (inTwoHours.date === today && rounded.total < 24 * 60) presets.push({ key: "in-2-hours", label: "In 2 hours", date: today, time: rounded.label });
  if (clinicDateTime(now).time < EVENING_TIME) presets.push({ key: "this-evening", label: "This evening (17:00)", date: today, time: EVENING_TIME });
  presets.push(
    { key: "tomorrow", label: "Tomorrow", date: addDaysToDateKey(today, 1) },
    { key: "3-days", label: "3 days", date: addDaysToDateKey(today, 3) },
    { key: "1-week", label: "1 week", date: addDaysToDateKey(today, 7) },
    { key: "2-weeks", label: "2 weeks", date: addDaysToDateKey(today, 14) },
    { key: "1-month", label: "1 month", date: addMonthsToDateKey(today, 1) },
    { key: "6-months", label: "6 months", date: addMonthsToDateKey(today, 6) },
  );
  return presets;
}

/** Answered → 1 week; No answer → In 2 hours before 15:00, otherwise Tomorrow. */
export function defaultCallPreset(result: "reached" | "no_answer", now = new Date()): FollowupPresetKey {
  if (result === "reached") return "1-week";
  const available = followupCallPresets(now);
  return clinicDateTime(now).time < NO_ANSWER_CUTOFF && available.some((preset) => preset.key === "in-2-hours") ? "in-2-hours" : "tomorrow";
}

/** Safety net used by "Save and book": the follow-up is due tomorrow until the booking closes it. */
export function safetyNetDate(now = new Date()) {
  return addDaysToDateKey(clinicDateTime(now).date, 1);
}

/**
 * Presets after a visit (doc 61 Form 3), counted from the visit date, not from today.
 * Dates before today are dropped (a visit logged later can make short presets pass).
 */
export function visitFollowupPresets(visitDateKey: string, now = new Date()): FollowupPreset[] {
  const today = clinicDateTime(now).date;
  const presets: FollowupPreset[] = [
    { key: "1-week", label: "1 week", date: addDaysToDateKey(visitDateKey, 7) },
    { key: "2-weeks", label: "2 weeks", date: addDaysToDateKey(visitDateKey, 14) },
    { key: "1-month", label: "1 month", date: addMonthsToDateKey(visitDateKey, 1) },
    { key: "3-months", label: "3 months", date: addMonthsToDateKey(visitDateKey, 3) },
    { key: "6-months", label: "6 months", date: addMonthsToDateKey(visitDateKey, 6) },
  ];
  return presets.filter((preset) => preset.date >= today);
}

export const VISIT_DEFAULT_PRESET: FollowupPresetKey = "1-month";

export function shortDateLabel(dateKey: string, time?: string) {
  const label = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(dateKey + "T00:00:00Z")).replace(",", "");
  return time ? `${label} ${time}` : label;
}
