"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal, PencilLine, Phone } from "lucide-react";
import { Button, StatusPill } from "@/components/ui";
import { getPrimaryAppointmentAction } from "@/lib/appointment-workflow";
import { createDelayedSend, UNDO_WINDOW_MS, type DelayedSendState } from "@/lib/delayed-send";
import { clinicDateTime } from "@/lib/followup-work";
import { completeNote, nextFollowupProblem, nextFollowupSummary, saveNextFollowup, saveWhatNext, whatNextProblem, type NextFollowupChoice, type WhatNextChoice } from "@/lib/next-followup";
import { CANCEL_REASONS, NO_SHOW_REASONS } from "@/lib/past-booking";
import { requestErrorMessage } from "@/lib/request-error";
import { Drawer, textareaClassName } from "./elements";
import { FollowupClientSuggestions } from "./followup-client-suggestions";
import { VisitPaymentButton } from "./finance/visit-payment";
import { Chips, NextFollowupFields, WhatNextFields, defaultVisitChoice } from "./next-followup-fields";
import { buildAppointmentView, formatClockRange } from "./workspace-utils";

type LifecycleStatus = "Confirmed" | "CheckedIn" | "InProgress" | "Completed" | "Cancelled" | "NoShow";
type Mode = "details" | "complete" | "Cancelled" | "NoShow";
type PendingComplete = { choice: NextFollowupChoice; requestId: string };

function newRequestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Appointment details, Complete → Next follow-up, Undo, Cancel / No-show → What next (doc 61 Form 3).
 * Client card on top, fields below, every button in one sticky footer.
 */
export function AppointmentDetailDrawer({
  appointment,
  onBackgroundError,
  onBookNext,
  onClose,
  onDelete,
  onEdit,
  onReschedule,
  onStatusChange,
}: {
  appointment: ReturnType<typeof buildAppointmentView>;
  /** Shown by the page when a send finishes after this drawer has closed. */
  onBackgroundError?: (message: string) => void;
  /** Opens booking for this client (Book now / Rebook now). */
  onBookNext?: () => void;
  onClose: () => void;
  onDelete: () => Promise<void>;
  onEdit: () => void;
  onReschedule: () => void;
  onStatusChange: (status: LifecycleStatus, reason?: string) => Promise<void>;
}) {
  const [mode, setMode] = useState<Mode>("details");
  const [moreOpen, setMoreOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [choice, setChoice] = useState<NextFollowupChoice | null>(null);
  const [reason, setReason] = useState("");
  const [whatNext, setWhatNext] = useState<WhatNextChoice | null>(null);
  const [sendState, setSendState] = useState<DelayedSendState>("idle");
  const [followupError, setFollowupError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  const mounted = useRef(true);
  const whatNextRequestId = useRef(newRequestId());
  const visitDateKey = clinicDateTime(new Date(appointment.startsAtIso)).date;

  const props = useRef({ onStatusChange, onBookNext, onBackgroundError, appointment });
  props.current = { onStatusChange, onBookNext, onBackgroundError, appointment };

  const sender = useMemo(() => createDelayedSend<PendingComplete>({
    onChange: (state) => { if (mounted.current) setSendState(state); },
    send: async ({ choice: next, requestId }) => {
      const current = props.current;
      // Same request ids on retry: Complete is idempotent server-side, the follow-up uses requestId.
      await current.onStatusChange("Completed", completeNote(next));
      try {
        await saveNextFollowup(next, { clientId: current.appointment.customerId, appointmentId: current.appointment.id, requestId });
        if (mounted.current) setFollowupError(null);
      } catch (cause) {
        const message = "Visit completed; follow-up not saved. " + requestErrorMessage(cause, "Try again.");
        if (mounted.current) setFollowupError(message); else current.onBackgroundError?.(message);
      }
      if (next.kind === "book") current.onBookNext?.();
    },
  }), []);

  // Send now when the drawer closes, another appointment opens (remount) or the page is hidden.
  useEffect(() => {
    mounted.current = true;
    const flushNow = () => { void sender.flush(); };
    const onVisibility = () => { if (document.visibilityState === "hidden") flushNow(); };
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", flushNow);
    return () => {
      mounted.current = false;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", flushNow);
      if (sender.state === "waiting") {
        void sender.flush().then(() => {
          if (sender.state === "failed") props.current.onBackgroundError?.(`Not completed yet: ${props.current.appointment.customer?.name ?? "client"}. Open the visit and press Complete again.`);
        });
      }
    };
  }, [sender]);

  useEffect(() => {
    if (sendState !== "waiting") return;
    const timer = window.setInterval(() => setTick((value) => value + 1), 250);
    return () => window.clearInterval(timer);
  }, [sendState]);

  const pending = sender.payload;
  const shownStatus = sendState === "waiting" || sendState === "sending" || sendState === "sent" ? "Completed" : appointment.status;
  const nextAction = getPrimaryAppointmentAction(shownStatus);
  const beforeCheckIn = ["Scheduled", "Confirmed"].includes(shownStatus);
  const clientName = appointment.customer?.name ?? "Unknown client";
  const phone = appointment.customer?.phone;

  async function runStatus(status: LifecycleStatus) {
    setBusy(true); setError(null);
    try { await onStatusChange(status); } catch (cause) { setError(requestErrorMessage(cause, "The appointment could not be updated.")); }
    finally { setBusy(false); }
  }

  function startComplete() {
    setError(null);
    setChoice((current) => current ?? defaultVisitChoice(visitDateKey));
    setMode("complete");
  }

  function confirmComplete() {
    const problem = nextFollowupProblem(choice);
    if (problem || !choice) { setError(problem); return; }
    setError(null);
    sender.start({ choice, requestId: pending?.requestId ?? newRequestId() });
    setMode("details");
  }

  function undo() {
    const previous = sender.payload;
    if (sender.undo() && previous) { setChoice(previous.choice); setMode("complete"); }
  }

  async function confirmCancelOrNoShow(status: "Cancelled" | "NoShow") {
    const problem = !reason.trim() ? "Choose or enter a reason." : whatNextProblem(whatNext);
    if (problem || !whatNext) { setError(problem); return; }
    setBusy(true); setError(null);
    try {
      await onStatusChange(status, reason.trim());
    } catch (cause) {
      setError(requestErrorMessage(cause, "The appointment could not be updated."));
      setBusy(false);
      return;
    }
    try {
      await saveWhatNext(whatNext, { clientId: appointment.customerId, requestId: whatNextRequestId.current });
    } catch (cause) {
      setBusy(false);
      setError((status === "Cancelled" ? "Cancelled" : "No-show saved") + "; next step not saved. " + requestErrorMessage(cause, "Try again."));
      return;
    }
    setBusy(false);
    if (whatNext.kind === "rebook") onBookNext?.();
    onClose();
  }

  const remaining = Math.ceil(sender.remainingMs() / 1000);
  const reasons = mode === "Cancelled" ? CANCEL_REASONS : NO_SHOW_REASONS;

  let footer: ReactNode;
  if (mode === "complete") {
    footer = <>
      <Button variant="ghost" disabled={busy} onClick={() => { setError(null); setMode("details"); }}>Back</Button>
      <Button onClick={confirmComplete}>Complete</Button>
    </>;
  } else if (mode === "Cancelled" || mode === "NoShow") {
    footer = <>
      <Button variant="ghost" disabled={busy} onClick={() => { setError(null); setMode("details"); }}>Keep appointment</Button>
      <Button variant="danger" loading={busy} loadingLabel="Saving" onClick={() => void confirmCancelOrNoShow(mode)}>{mode === "Cancelled" ? "Cancel appointment" : "Mark no-show"}</Button>
    </>;
  } else {
    footer = <>
      <div className="relative mr-auto">
        <button type="button" className="inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-medium text-[var(--text-muted)] hover:bg-[var(--surface-muted)] disabled:opacity-60" aria-expanded={moreOpen} aria-haspopup="menu" disabled={busy || sendState === "waiting"} onClick={() => setMoreOpen((open) => !open)}><MoreHorizontal size={16} aria-hidden="true" />More</button>
        {moreOpen ? <div role="menu" className="absolute bottom-full left-0 z-10 mb-2 w-52 overflow-hidden rounded-lg border border-[var(--border)] bg-[var(--surface)] shadow-lg">
          {beforeCheckIn ? <MenuItem onClick={() => { setMoreOpen(false); onReschedule(); }}>Reschedule</MenuItem> : null}
          {beforeCheckIn ? <MenuItem danger onClick={() => { setMoreOpen(false); setReason(""); setWhatNext(null); setMode("Cancelled"); }}>Cancel appointment</MenuItem> : null}
          {beforeCheckIn ? <MenuItem danger onClick={() => { setMoreOpen(false); setReason(""); setWhatNext(null); setMode("NoShow"); }}>Mark no-show</MenuItem> : null}
          <MenuItem onClick={() => { setMoreOpen(false); setArchiveOpen(true); }}>Archive</MenuItem>
        </div> : null}
      </div>
      <Button variant="secondary" disabled={busy || sendState === "waiting"} onClick={onEdit}><PencilLine size={16} aria-hidden="true" />Edit</Button>
      {nextAction ? <Button loading={busy} loadingLabel="Updating appointment" onClick={() => nextAction.status === "Completed" ? startComplete() : void runStatus(nextAction.status)}>{nextAction.status === "Completed" ? "Complete" : nextAction.label}</Button> : null}
    </>;
  }

  return <Drawer title={mode === "complete" ? "Complete visit" : mode === "Cancelled" ? "Cancel appointment" : mode === "NoShow" ? "Mark no-show" : "Appointment details"} onClose={onClose} closeDisabled={busy}>
    <div className="flex min-h-full flex-col gap-5">
      <section className="rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4" aria-label="Client">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <Link className="block truncate text-lg font-semibold text-[var(--foreground)] underline decoration-dotted underline-offset-4" href={`/clients/${encodeURIComponent(appointment.customerId)}`}>{clientName}</Link>
            <p className="mt-1 text-sm text-[var(--text-muted)]">{appointment.customer?.patientCode ?? ""}{phone ? (appointment.customer?.patientCode ? " · " : "") + phone : ""}</p>
          </div>
          {phone ? <a className="inline-flex min-h-11 items-center gap-1 rounded-md border border-[var(--border)] bg-[var(--surface)] px-3 text-sm font-medium" href={"tel:" + phone.replace(/[^\d+]/g, "")}><Phone size={16} aria-hidden="true" />Call</a> : null}
        </div>
        <div className="mt-3"><StatusPill status={shownStatus} /></div>
      </section>

      {mode === "details" ? <>
        <dl className="grid gap-3 sm:grid-cols-2" aria-label="Appointment information">
          <Detail label="When">{new Date(appointment.startsAtIso).toLocaleDateString("en-NP", { weekday: "short", day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Kathmandu" })} · {formatClockRange(appointment.startsAtIso, appointment.durationMinutes, appointment.bufferMinutes)}</Detail>
          <Detail label="Doctor">{appointment.provider?.name ?? "Unassigned"}</Detail>
          <Detail label="Procedure">{appointment.procedureLabel} · {appointment.durationMinutes} min</Detail>
          <Detail label="Contact">{appointment.communicationState}</Detail>
        </dl>
        {appointment.status === "Cancelled" ? <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-800">Cancelled: {appointment.cancellationReason || "Reason not recorded"}</p> : null}
        {appointment.notes ? <section><h3 className="text-sm font-semibold">Notes</h3><p className="mt-1 whitespace-pre-wrap text-sm text-[var(--text-muted)]">{appointment.notes}</p></section> : null}
        <section className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border)] pt-4">
          <h3 className="text-sm font-semibold">Payment</h3>
          <VisitPaymentButton appointmentId={appointment.id} clientId={appointment.customerId} clientName={clientName} description={appointment.procedureLabel} />
        </section>
        {appointment.status === "Completed" && sendState === "idle" ? <section className="space-y-3 border-t border-[var(--border)] pt-4"><h3 className="text-sm font-semibold">Next step</h3><FollowupClientSuggestions appointmentId={appointment.id} /></section> : null}
        {archiveOpen ? <ArchiveConfirm onCancel={() => setArchiveOpen(false)} onConfirm={async () => {
          setError(null);
          try { await onDelete(); } catch (cause) { setError(requestErrorMessage(cause, "The appointment could not be archived.")); }
        }} /> : null}
      </> : null}

      {mode === "complete" ? <NextFollowupFields visitDateKey={visitDateKey} value={choice} onChange={setChoice} canBook={Boolean(onBookNext)} /> : null}

      {mode === "Cancelled" || mode === "NoShow" ? <>
        <div className="space-y-2">
          <p className="text-base font-semibold">{mode === "Cancelled" ? "Why is it cancelled?" : "What happened?"} <span className="text-[var(--danger)]">*</span></p>
          <Chips label="Reason" options={reasons.filter((item) => item !== "Other").map((item) => ({ label: item, value: item }))} selected={reason} onPick={setReason} disabled={busy} />
          <textarea aria-label="Reason" className={textareaClassName} rows={2} maxLength={500} placeholder="Or type the reason" value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} />
        </div>
        <WhatNextFields value={whatNext} onChange={setWhatNext} disabled={busy} canBook={Boolean(onBookNext)} />
      </> : null}

      <div className="mt-auto space-y-2">
        {sendState === "waiting" && pending ? <div role="status" className="flex items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white">
          <span>Completed · {nextFollowupSummary(pending.choice)}</span>
          <span className="flex items-center gap-3"><span className="tabular-nums text-white/70" aria-hidden="true">{remaining}s</span><button type="button" className="min-h-10 rounded-md px-3 font-semibold text-sky-200 underline" onClick={undo}>Undo</button></span>
        </div> : null}
        {sendState === "sending" ? <p role="status" className="text-sm text-[var(--text-muted)]">Saving…</p> : null}
        {sendState === "failed" ? <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <span>Not completed yet. {requestErrorMessage(sender.error, "")}</span>
          <span className="flex gap-2"><Button variant="ghost" onClick={undo}>Change</Button><Button variant="secondary" onClick={() => void sender.flush()}>Try again</Button></span>
        </div> : null}
        {followupError ? <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <span>{followupError}</span>
          {pending ? <Button variant="secondary" onClick={async () => {
            try { await saveNextFollowup(pending.choice, { clientId: appointment.customerId, appointmentId: appointment.id, requestId: pending.requestId }); setFollowupError(null); }
            catch (cause) { setFollowupError("Visit completed; follow-up not saved. " + requestErrorMessage(cause, "Try again.")); }
          }}>Try again</Button> : null}
        </div> : null}
        {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-[var(--danger)]">{error}</p> : null}
        <div className="booking-footer sticky -bottom-5 -mx-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-4">{footer}</div>
      </div>
    </div>
  </Drawer>;
}

/** Undo window length, exported for the page toast and tests. */
export const COMPLETE_UNDO_SECONDS = UNDO_WINDOW_MS / 1000;

function Detail({ label, children }: { label: string; children: ReactNode }) {
  return <div className="rounded-xl border border-[var(--border)] bg-[var(--surface)] p-3"><dt className="text-[13px] font-semibold text-[var(--text-muted)]">{label}</dt><dd className="mt-1 text-sm font-medium text-[var(--foreground)]">{children}</dd></div>;
}

function MenuItem({ children, danger = false, onClick }: { children: ReactNode; danger?: boolean; onClick: () => void }) {
  return <button type="button" role="menuitem" className={"block min-h-11 w-full px-4 text-left text-sm hover:bg-[var(--color-hover)] " + (danger ? "text-[var(--danger)]" : "text-[var(--foreground)]")} onClick={onClick}>{children}</button>;
}

function ArchiveConfirm({ onCancel, onConfirm }: { onCancel: () => void; onConfirm: () => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  return <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
    <p className="text-sm font-semibold text-rose-900">Archive this appointment?</p>
    <p className="mt-1 text-[13px] text-rose-800">It leaves the schedule; its history is kept.</p>
    <div className="mt-3 flex justify-end gap-2">
      <Button variant="ghost" disabled={saving} onClick={onCancel}>Keep appointment</Button>
      <Button variant="secondary" loading={saving} loadingLabel="Archiving appointment" onClick={async () => { setSaving(true); try { await onConfirm(); } finally { setSaving(false); } }}>Archive</Button>
    </div>
  </div>;
}
