"use client";

import Link from "next/link";
import { RefreshCw } from "lucide-react";
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button, Panel, StatusPill } from "@/components/ui";
import { useWorkspaceApp } from "@/components/workspace/app-state";
import { AppointmentBookingModal } from "@/components/workspace/appointment-booking-modal";
import { AppointmentDetailDrawer } from "@/components/workspace/appointment-detail-drawer";
import { EmptyState, PageHeader } from "@/components/workspace/elements";
import type { FollowupWorkTask } from "@/components/workspace/followup-work-queue";
import { useQuickBook } from "@/components/workspace/quick-book-provider";
import { StaffFollowupDialog } from "@/components/workspace/staff-followup-actions";
import { buildAppointmentView } from "@/components/workspace/workspace-utils";
import { apiFetchJson } from "@/lib/api-client";
import { getPrimaryAppointmentAction } from "@/lib/appointment-workflow";
import type { Appointment, AppointmentStatus } from "@/lib/domain";
import { clinicDateTime, isTimedFollowup, orderTodayFollowups } from "@/lib/followup-work";
import { isAbortedRequest, requestErrorMessage } from "@/lib/request-error";
import { scheduleLoadErrorMessage } from "@/lib/schedule-day";
import { followupDateLabel } from "@/lib/staff-followup";
import { canUseFollowups } from "@/lib/workspace-nav";

/**
 * Today (docs/55 step 2): the home screen on phone and desktop, built from the
 * schedule day and the follow-up queue the app already loads. No clinic-wide
 * metrics here; those stay with Finance.
 */

const upcomingStatuses: AppointmentStatus[] = ["Scheduled", "Confirmed", "CheckedIn", "InProgress", "FollowUpRequired"];
const closedStatuses: AppointmentStatus[] = ["Cancelled", "NoShow", "Rescheduled"];

export type TodayFollowup = FollowupWorkTask & { overdue: boolean };
type FollowupQueue = { items: FollowupWorkTask[]; counts?: { today: number; overdue: number } };

/** Today's appointments split for the list: still to come (by time), and done. */
export function todayAppointments(appointments: Appointment[]) {
  const byStart = [...appointments].sort((a, b) => Date.parse(a.startsAtIso) - Date.parse(b.startsAtIso) || a.id.localeCompare(b.id));
  const upcoming = byStart.filter((item) => upcomingStatuses.includes(item.status));
  const done = byStart.filter((item) => item.status === "Completed");
  const booked = byStart.filter((item) => !closedStatuses.includes(item.status));
  return {
    upcoming,
    done,
    counts: {
      booked: booked.length,
      toCome: upcoming.length,
      here: upcoming.filter((item) => item.status === "CheckedIn" || item.status === "InProgress").length,
      done: done.length,
    },
  };
}

/** Follow-ups due now: today's (timed first, then whole-day), then the overdue ones. */
export function todayFollowups(dueToday: FollowupWorkTask[], overdue: FollowupWorkTask[]): TodayFollowup[] {
  const open = (task: FollowupWorkTask) => task.status !== "Done";
  return [
    ...orderTodayFollowups(dueToday.filter(open)).map((task) => ({ ...task, overdue: false })),
    ...overdue.filter(open).map((task) => ({ ...task, overdue: true })),
  ];
}

/** The status step a row offers; it opens the details drawer, where the change is made. */
export function todayActionLabel(status: AppointmentStatus) {
  const action = getPrimaryAppointmentAction(status);
  if (!action) return "Open";
  return action.status === "Confirmed" ? "Confirm" : action.status === "CheckedIn" ? "Check in" : "Complete";
}

function timeLabel(iso: string) {
  return clinicDateTime(new Date(iso)).time;
}

function endIso(appointment: Appointment) {
  return new Date(Date.parse(appointment.startsAtIso) + appointment.durationMinutes * 60_000).toISOString();
}

export function TodayPage() {
  const {
    data,
    deleteAppointment,
    fetchScheduleDay,
    invalidatePlanningCaches,
    sessionUser,
    updateAppointmentStatus,
  } = useWorkspaceApp();
  const { canOpen: canBook, openQuickBook } = useQuickBook();
  const todayKey = clinicDateTime(new Date()).date;
  const canFollowup = sessionUser ? canUseFollowups(sessionUser) : false;

  const [appointments, setAppointments] = useState<Appointment[] | null>(null);
  const [appointmentError, setAppointmentError] = useState<string | null>(null);
  const [followups, setFollowups] = useState<TodayFollowup[] | null>(null);
  const [followupCount, setFollowupCount] = useState(0);
  const [followupError, setFollowupError] = useState<string | null>(null);
  const [revision, setRevision] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ appointment: Appointment; mode: "edit" | "reschedule" } | null>(null);
  const [logging, setLogging] = useState<TodayFollowup | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const refresh = useCallback(() => {
    invalidatePlanningCaches({ dateKeys: [todayKey] });
    setRefreshing(true);
    setRevision((value) => value + 1);
  }, [invalidatePlanningCaches, todayKey]);

  useEffect(() => {
    const events = ["clinicflow:booking-completed", "clinicflow:followup-changed", "clinicflow:client-changed"];
    events.forEach((name) => window.addEventListener(name, refresh));
    return () => events.forEach((name) => window.removeEventListener(name, refresh));
  }, [refresh]);

  useEffect(() => {
    const controller = new AbortController();
    setAppointmentError(null);
    fetchScheduleDay({ date: todayKey, signal: controller.signal })
      .then((day) => { if (!controller.signal.aborted) setAppointments(day.appointments); })
      .catch((cause) => {
        if (controller.signal.aborted || isAbortedRequest(cause)) return;
        setAppointmentError(scheduleLoadErrorMessage(cause));
      })
      .finally(() => { if (!controller.signal.aborted) setRefreshing(false); });
    return () => controller.abort();
  }, [fetchScheduleDay, revision, todayKey]);

  useEffect(() => {
    if (!canFollowup) return;
    const controller = new AbortController();
    setFollowupError(null);
    const load = (view: "today" | "overdue") =>
      apiFetchJson<FollowupQueue>(`/followups?view=${view}&sort=due&direction=asc`, { signal: controller.signal });
    Promise.all([load("today"), load("overdue")])
      .then(([dueToday, overdue]) => {
        if (controller.signal.aborted) return;
        setFollowups(todayFollowups(dueToday.items, overdue.items));
        setFollowupCount((dueToday.counts?.today ?? dueToday.items.length) + (dueToday.counts?.overdue ?? overdue.items.length));
      })
      .catch((cause) => {
        if (!isAbortedRequest(cause)) setFollowupError(requestErrorMessage(cause, "Follow-ups could not be loaded."));
      });
    return () => controller.abort();
  }, [canFollowup, revision]);

  const groups = useMemo(() => todayAppointments(appointments ?? []), [appointments]);
  const selected = appointments?.find((item) => item.id === selectedId) ?? null;

  const bookFollowup = (task: FollowupWorkTask) =>
    openQuickBook({
      locationId: task.visit?.locationId ?? undefined,
      refs: { customerId: task.customerId, followupTaskId: task.id, ...(task.visit?.providerId ? { providerId: task.visit.providerId } : {}) },
    });

  const dateLabel = new Intl.DateTimeFormat("en-NP", { timeZone: "Asia/Kathmandu", weekday: "long", day: "numeric", month: "long" }).format(new Date());

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <PageHeader
        title="Today"
        subtitle={dateLabel}
        action={
          <Button disabled={refreshing} onClick={refresh} variant="ghost">
            <RefreshCw aria-hidden="true" size={16} />
            {refreshing ? "Refreshing…" : "Refresh"}
          </Button>
        }
      />

      <TodayCounts
        booked={appointments ? groups.counts.booked : null}
        followups={canFollowup ? (followups ? followupCount : null) : undefined}
        here={appointments ? groups.counts.here : null}
        toCome={appointments ? groups.counts.toCome : null}
      />

      {notice ? <p className="text-sm text-[var(--text-muted)]" role="status">{notice}</p> : null}

      <div className="grid gap-4 xl:grid-cols-[minmax(0,1.4fr)_minmax(300px,1fr)]">
        <Panel title="Appointments">
          {appointmentError ? (
            <div className="p-4"><EmptyState actionLabel="Retry" body={appointmentError} onAction={refresh} title="Today's appointments could not be loaded" /></div>
          ) : !appointments ? (
            <ListSkeleton label="Loading today's appointments" />
          ) : (
            <TodayAppointmentList
              canBook={canBook}
              done={groups.done}
              onBook={() => openQuickBook({ locationId: data.locations[0]?.id })}
              onOpen={setSelectedId}
              upcoming={groups.upcoming}
            />
          )}
        </Panel>

        {canFollowup ? (
          <Panel title="Follow-ups due">
            {followupError ? (
              <div className="p-4"><EmptyState actionLabel="Retry" body={followupError} onAction={refresh} title="Follow-ups could not be loaded" /></div>
            ) : !followups ? (
              <ListSkeleton label="Loading follow-ups" />
            ) : (
              <TodayFollowupList
                hasMore={followupCount > followups.length}
                items={followups}
                onBook={canBook ? bookFollowup : undefined}
                onLog={setLogging}
              />
            )}
          </Panel>
        ) : null}
      </div>

      {editing ? (
        <AppointmentBookingModal
          defaultCustomerId={editing.appointment.customerId}
          defaultProviderId={editing.appointment.providerId}
          initialAppointment={editing.appointment}
          initialDate={clinicDateTime(new Date(editing.appointment.startsAtIso)).date}
          mode={editing.mode}
          onBooked={() => { setEditing(null); setSelectedId(null); refresh(); }}
          onClose={() => setEditing(null)}
        />
      ) : selected ? (
        <AppointmentDetailDrawer
          key={selected.id}
          appointment={buildAppointmentView(selected, data.customers, data.providers, data.services)}
          onBackgroundError={setNotice}
          onBookNext={canBook ? () => {
            const visit = selected;
            setSelectedId(null);
            openQuickBook({ locationId: data.locations[0]?.id, refs: { customerId: visit.customerId, providerId: visit.providerId } });
          } : undefined}
          onClose={() => setSelectedId(null)}
          onDelete={async () => {
            await deleteAppointment(selected.id);
            setSelectedId(null);
            refresh();
          }}
          onEdit={() => setEditing({ appointment: selected, mode: "edit" })}
          onReschedule={() => setEditing({ appointment: selected, mode: "reschedule" })}
          onStatusChange={async (status, reason) => {
            const id = selected.id;
            await updateAppointmentStatus(id, status, reason);
            setAppointments((current) => current?.map((item) => (item.id === id ? { ...item, status } : item)) ?? current);
          }}
        />
      ) : null}

      {logging ? (
        <StaffFollowupDialog
          key={logging.id}
          action="log"
          context={{
            customerId: logging.customerId,
            appointmentId: logging.appointmentId,
            name: logging.client.name,
            taskId: logging.id,
            updatedAtIso: logging.updatedAtIso,
            dueAtIso: logging.dueAtIso,
            dateOnly: logging.dateOnly,
            reason: logging.nextAction,
          }}
          onBook={canBook && logging.canManage ? () => bookFollowup(logging) : undefined}
          onClose={() => setLogging(null)}
          onSaved={() => {
            const clientId = logging.customerId;
            setLogging(null);
            setNotice("Call saved.");
            window.dispatchEvent(new CustomEvent("clinicflow:followup-changed", { detail: { clientId } }));
          }}
        />
      ) : null}
    </div>
  );
}

function TodayCounts({ booked, toCome, here, followups }: { booked: number | null; toCome: number | null; here: number | null; followups?: number | null }) {
  const tiles = [
    { label: "Booked today", value: booked },
    { label: "Still to come", value: toCome },
    { label: "Checked in", value: here },
    ...(followups === undefined ? [] : [{ label: "Follow-ups due", value: followups }]),
  ];
  return (
    <div className={`grid gap-2 ${tiles.length === 4 ? "grid-cols-2 sm:grid-cols-4" : "grid-cols-3"}`}>
      {tiles.map((tile) => (
        <div className="rounded-lg border border-[var(--border)] bg-[var(--surface)] px-3 py-2.5" key={tile.label}>
          <div className="text-xs text-[var(--text-muted)]">{tile.label}</div>
          <div className="mt-1 text-2xl font-semibold tabular-nums text-[var(--foreground)]">{tile.value ?? "–"}</div>
        </div>
      ))}
    </div>
  );
}

export function TodayAppointmentList({ upcoming, done, canBook, onBook, onOpen }: {
  upcoming: Appointment[];
  done: Appointment[];
  canBook: boolean;
  onBook: () => void;
  onOpen: (id: string) => void;
}) {
  if (!upcoming.length && !done.length) {
    return (
      <div className="p-4">
        <EmptyState
          actionLabel={canBook ? "Book appointment" : undefined}
          body="Nothing is booked for today yet."
          onAction={onBook}
          title="No appointments today"
        />
      </div>
    );
  }
  return (
    <div>
      {upcoming.length ? (
        <ul className="divide-y divide-[var(--border)]">
          {upcoming.map((appointment) => <TodayAppointmentRow appointment={appointment} key={appointment.id} onOpen={onOpen} />)}
        </ul>
      ) : (
        <p className="px-4 py-4 text-sm text-[var(--text-muted)]">No more appointments today.</p>
      )}
      {done.length ? (
        <details className="border-t border-[var(--border)]">
          <summary className="cursor-pointer px-4 py-3 text-sm font-medium text-[var(--text-muted)]">Done today ({done.length})</summary>
          <ul className="divide-y divide-[var(--border)] border-t border-[var(--border)]">
            {done.map((appointment) => <TodayAppointmentRow appointment={appointment} key={appointment.id} onOpen={onOpen} />)}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function TodayAppointmentRow({ appointment, onOpen }: { appointment: Appointment; onOpen: (id: string) => void }) {
  const name = appointment.clientSummary?.name ?? "Client";
  const provider = appointment.providerSummary?.name;
  const procedure = appointment.customProcedureName ?? appointment.serviceSummaries?.map((service) => service.name).join(", ");
  const action = todayActionLabel(appointment.status);
  return (
    <li className="flex items-center gap-3 px-4 py-3">
      <div className="w-14 shrink-0 text-sm font-semibold tabular-nums text-[var(--foreground)]">
        {timeLabel(appointment.startsAtIso)}
        <div className="text-xs font-normal text-[var(--text-muted)]">{timeLabel(endIso(appointment))}</div>
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-medium text-[var(--foreground)]">{name}</div>
        <div className="mt-0.5 truncate text-sm text-[var(--text-muted)]">{[procedure, provider].filter(Boolean).join(" · ") || "Visit"}</div>
        <div className="mt-1"><StatusPill status={appointment.status} /></div>
      </div>
      <Button
        className="min-h-11 shrink-0"
        onClick={() => onOpen(appointment.id)}
        variant={action === "Open" ? "ghost" : "secondary"}
      >
        {action}<span className="sr-only"> for {name}</span>
      </Button>
    </li>
  );
}

export function TodayFollowupList({ items, hasMore, onLog, onBook }: {
  items: TodayFollowup[];
  hasMore: boolean;
  onLog: (task: TodayFollowup) => void;
  onBook?: (task: TodayFollowup) => void;
}) {
  if (!items.length) {
    return <p className="px-4 py-6 text-sm text-[var(--text-muted)]">No follow-ups due right now.</p>;
  }
  return (
    <div>
      <ul className="divide-y divide-[var(--border)]">
        {items.map((task) => (
          <li className="px-4 py-3" key={task.id}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <div className="truncate font-medium text-[var(--foreground)]">{task.client.name}</div>
                <div className="mt-0.5 text-sm text-[var(--text-muted)]">
                  {task.overdue ? <span className="font-medium text-[var(--danger)]">Overdue · </span> : null}
                  {task.overdue ? followupDateLabel(task.dueAtIso, task.dateOnly) : isTimedFollowup(task) ? timeLabel(task.dueAtIso) : "Any time today"}
                  {task.nextAction ? ` · ${task.nextAction}` : ""}
                </div>
              </div>
              {task.client.phone ? (
                <a className="shrink-0 text-sm font-medium text-[var(--accent)] hover:underline" href={`tel:${task.client.phone}`}>{task.client.phone}</a>
              ) : null}
            </div>
            {task.canManage ? (
              <div className="mt-2 flex gap-2">
                <Button className="min-h-11" onClick={() => onLog(task)} variant="secondary">Log<span className="sr-only"> follow-up for {task.client.name}</span></Button>
                {onBook ? <Button className="min-h-11" onClick={() => onBook(task)} variant="ghost">Book<span className="sr-only"> appointment for {task.client.name}</span></Button> : null}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
      {hasMore ? (
        <Link className="block border-t border-[var(--border)] px-4 py-3 text-sm font-medium text-[var(--accent)] hover:underline" href="/followups">See all follow-ups</Link>
      ) : null}
    </div>
  );
}

function ListSkeleton({ label }: { label: string }) {
  return (
    <div aria-busy="true" className="animate-pulse space-y-3 p-4 motion-reduce:animate-none" role="status">
      <span className="sr-only">{label}</span>
      {[0, 1, 2].map((row) => (
        <div className="space-y-2" key={row}>
          <div className="h-4 w-2/3 rounded bg-[color:rgba(112,140,151,0.14)]" />
          <div className="h-3 w-1/2 rounded bg-[color:rgba(112,140,151,0.10)]" />
        </div>
      ))}
    </div>
  );
}
