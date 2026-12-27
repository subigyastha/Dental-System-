import { clinicDateTime } from "./followup-work";

export type ClientUpcoming = {
  upcomingVisitAtIso: string | null;
  upcomingFollowup?: { id: string; dueAtIso: string; dateOnly?: boolean | null; reason: string } | null;
};

export type UpcomingNotice =
  | { kind: "same-day"; atIso: string }
  | { kind: "other-day"; atIso: string }
  | { kind: "followup"; dueAtIso: string; dateOnly: boolean | null; taskId: string }
  | null;

/**
 * Which "already has something coming up" strip to show (plan 60 §3b R16).
 * A booking wins over a follow-up; a booking on the chosen day is a warning.
 */
export function chooseUpcomingNotice(client: ClientUpcoming | null | undefined, bookingDateKey: string): UpcomingNotice {
  if (!client) return null;
  if (client.upcomingVisitAtIso) {
    const sameDay = Boolean(bookingDateKey) && clinicDateTime(new Date(client.upcomingVisitAtIso)).date === bookingDateKey;
    return { kind: sameDay ? "same-day" : "other-day", atIso: client.upcomingVisitAtIso };
  }
  if (client.upcomingFollowup) {
    return { kind: "followup", dueAtIso: client.upcomingFollowup.dueAtIso, dateOnly: client.upcomingFollowup.dateOnly ?? null, taskId: client.upcomingFollowup.id };
  }
  return null;
}
