import { addDaysToDateKey } from "./followup-presets";

/** Owner decision (plan 60 §3b): the clinic books up to 60 days ahead; the server allows a year. */
export const BOOKING_LIMIT_DAYS = 60;
/** Past bookings can be logged up to 30 days back (server PAST_BOOKING_LIMIT_DAYS). */
export const PAST_BOOKING_LIMIT_DAYS = 30;

export function bookingDateLimits(todayKey: string) {
  return { min: addDaysToDateKey(todayKey, -PAST_BOOKING_LIMIT_DAYS), max: addDaysToDateKey(todayKey, BOOKING_LIMIT_DAYS) };
}

export function isBeyondBookingLimit(dateKey: string, todayKey: string) {
  return Boolean(dateKey) && dateKey > bookingDateLimits(todayKey).max;
}

export function isBeforePastLimit(dateKey: string, todayKey: string) {
  return Boolean(dateKey) && dateKey < bookingDateLimits(todayKey).min;
}
