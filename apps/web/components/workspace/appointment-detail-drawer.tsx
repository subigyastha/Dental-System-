"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { MoreHorizontal, PencilLine, Phone } from "lucide-react";
import { Button, StatusPill } from "@/components/ui";
import { displayAppointmentStatus, getPrimaryAppointmentAction, isOpenAppointment } from "@/lib/appointment-workflow";
import { clinicTime, overlapSummary, type AdjustTimeResult, type BookingCheckSuggestion } from "@/lib/booking-check";
import { useBookingCheck } from "./booking-time-fields";
import { createDelayedSend, UNDO_WINDOW_MS, type DelayedSendState } from "@/lib/delayed-send";
import { clinicDateTime } from "@/lib/followup-work";
import { completeNote, nextFollowupProblem, nextFollowupSummary, saveNextFollowup, saveWhatNext, whatNextProblem, type NextFollowupChoice, type WhatNextChoice } from "@/lib/next-followup";
import { CANCEL_REASONS, NO_SHOW_REASONS } from "@/lib/past-booking";
import { ApiRequestError } from "@/lib/api-client";
import { loadFinanceWorkspace } from "@/lib/finance-api";
import { isAbortedRequest, requestErrorMessage } from "@/lib/request-error";
import { newPaymentKeys, paymentSummary, saveVisitPayment, saveVisitReport, suggestedFollowup, unsavedPartsLabel, visitSheetProblem, type VisitPaymentKeys, type VisitPaymentOutcome, type VisitSheet } from "@/lib/visit-record";
import { useWorkspaceApp } from "./app-state";
import { Drawer, textareaClassName } from "./elements";
import { FollowupClientSuggestions } from "./followup-client-suggestions";
import { VisitPaymentButton } from "./finance/visit-payment";
import { Chips, NextFollowupFields, WhatNextFields } from "./next-followup-fields";
import { OTHER_PROCEDURE, VisitSheetFields, type ProcedureOption, type VisitFinance } from "./visit-sheet-fields";
import { buildAppointmentView, formatClockRange } from "./workspace-utils";

type LifecycleStatus = "Confirmed" | "Completed" | "Cancelled" | "NoShow";
type Mode = "details" | "complete" | "Cancelled" | "NoShow";
type PendingComplete = { choice: NextFollowupChoice; sheet: VisitSheet; requestId: string; paidAtIso: string; paymentKeys: VisitPaymentKeys };
type VisitPart = "record" | "payment" | "followup";
type Unsaved = { parts: VisitPart[]; detail: string };

const DRAFTED_NOTE = "Bill saved as a draft. An owner, admin or finance staff member issues it; then the payment is logged.";

function newRequestId() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `req-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/**
 * Appointment details, Complete → visit sheet (procedure, note, payment, next follow-up; doc 55 §3),
 * Undo, Cancel / No-show → What next (doc 61 Form 3).
 * Client card on top, fields below, every button in one sticky footer.
 */
export function AppointmentDetailDrawer({
  appointment: givenAppointment,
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
  const [unsaved, setUnsaved] = useState<Unsaved | null>(null);
  const [paymentNote, setPaymentNote] = useState<string | null>(null);
  const [retrying, setRetrying] = useState(false);
  const [sheet, setSheet] = useState<VisitSheet | null>(null);
  const [procedureKey, setProcedureKey] = useState("");
  const [followupTouched, setFollowupTouched] = useState(false);
  const [finance, setFinance] = useState<VisitFinance>({ status: "loading" });
  const [financeRevision, setFinanceRevision] = useState(0);
  const { adjustAppointmentTime, data, refreshOperationalData } = useWorkspaceApp();
  // The page passes the visit as it was when tapped; after a one-tap fix show the saved time.
  // A later change from the page (Edit, reload) wins: the fix applies only while the page still has the old time.
  const givenTimeKey = `${givenAppointment.id}|${givenAppointment.providerId}|${givenAppointment.startsAtIso}|${givenAppointment.durationMinutes}`;
  const [fixed, setFixed] = useState<{ basis: string; appointment: AdjustTimeResult["appointment"] } | null>(null);
  const adjusted = fixed?.basis === givenTimeKey ? fixed.appointment : null;
  const appointment = useMemo(() => {
    if (!adjusted) return givenAppointment;
    const provider = data.providers.find((item) => item.id === adjusted.providerId) ?? givenAppointment.provider;
    return { ...givenAppointment, providerId: adjusted.providerId, provider, startsAtIso: adjusted.startsAtIso, durationMinutes: adjusted.durationMinutes };
  }, [adjusted, data.providers, givenAppointment]);
  const [, setTick] = useState(0);
  const mounted = useRef(true);
  const whatNextRequestId = useRef(newRequestId());
  const visitDateKey = clinicDateTime(new Date(appointment.startsAtIso)).date;

  const organizationId = data.organization.id;
  const props = useRef({ onStatusChange, onBookNext, onBackgroundError, appointment, organizationId, refreshOperationalData });
  props.current = { onStatusChange, onBookNext, onBackgroundError, appointment, organizationId, refreshOperationalData };

  /** Procedure chips: the booked procedure first, then the clinic's short list. */
  const procedureOptions = useMemo<ProcedureOption[]>(() => {
    const options: ProcedureOption[] = [];
    const booked = appointment.services;
    if (booked.length > 1) options.push({ key: "booked", label: appointment.procedureLabel, serviceId: booked[0].id, category: booked[0].category });
    for (const service of [...booked, ...data.services]) {
      if (options.length >= 8) break;
      if (options.some((option) => option.key === "svc:" + service.id)) continue;
      options.push({ key: "svc:" + service.id, label: service.name, serviceId: service.id, category: service.category });
    }
    return options;
  }, [appointment.procedureLabel, appointment.services, data.services]);
  const bookedServiceId = appointment.serviceIds[0] ?? "";

  const parts = useRef({ savePartsOf, reportParts });
  parts.current = { savePartsOf, reportParts };

  const sender = useMemo(() => createDelayedSend<PendingComplete>({
    onChange: (state) => { if (mounted.current) setSendState(state); },
    send: async (payload) => {
      const current = props.current;
      // Same request ids on retry: Complete is idempotent server-side; the record is one row per visit,
      // payment and follow-up reuse their idempotency keys.
      await current.onStatusChange("Completed", completeNote(payload.choice));
      const result = await parts.current.savePartsOf(payload, ["record", "payment", "followup"]);
      parts.current.reportParts(result);
      if (payload.choice.kind === "book") current.onBookNext?.();
    },
  }), []);

  /** Saves the visit parts after the status; each failure is kept so Try again redoes only that part. */
  async function savePartsOf(payload: PendingComplete, parts: VisitPart[]) {
    const current = props.current;
    const failed: Array<{ part: VisitPart; cause: unknown }> = [];
    let outcome: VisitPaymentOutcome | null = null;
    const ctx = { organizationId: current.organizationId, clientId: current.appointment.customerId, appointmentId: current.appointment.id, providerId: current.appointment.providerId };
    if (parts.includes("record")) {
      try { await saveVisitReport(payload.sheet, payload.choice, ctx); } catch (cause) { failed.push({ part: "record", cause }); }
    }
    if (parts.includes("payment")) {
      try {
        outcome = await saveVisitPayment(payload.sheet.payment ?? { kind: "skip" }, { clientId: ctx.clientId, appointmentId: ctx.appointmentId, description: payload.sheet.procedure, serviceId: payload.sheet.serviceId || undefined, paidAtIso: payload.paidAtIso, keys: payload.paymentKeys });
      } catch (cause) { failed.push({ part: "payment", cause }); }
    }
    if (parts.includes("followup")) {
      try { await saveNextFollowup(payload.choice, { clientId: ctx.clientId, appointmentId: ctx.appointmentId, requestId: payload.requestId }); } catch (cause) { failed.push({ part: "followup", cause }); }
    }
    if (!failed.some((item) => item.part === "record") && parts.includes("record")) {
      // The client page's visit history reads the records from operational data.
      void current.refreshOperationalData().catch(() => undefined);
      window.dispatchEvent(new CustomEvent("clinicflow:client-changed", { detail: { clientId: ctx.clientId } }));
    }
    return { failed, outcome };
  }

  function reportParts({ failed, outcome }: Awaited<ReturnType<typeof savePartsOf>>) {
    const current = props.current;
    const next: Unsaved | null = failed.length ? {
      parts: failed.map((item) => item.part),
      detail: "Visit completed; " + unsavedPartsLabel(failed.map((item) => item.part)) + " not saved. " + requestErrorMessage(failed[0].cause, "Try again."),
    } : null;
    if (mounted.current) {
      setUnsaved(next);
      if (outcome === "drafted") setPaymentNote(DRAFTED_NOTE);
    } else if (next) {
      current.onBackgroundError?.(next.detail.replace("Visit completed;", `Visit completed for ${current.appointment.customer?.name ?? "client"};`) + " Open the visit to retry.");
    }
  }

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
  const isOpen = isOpenAppointment(shownStatus);
  const isBooked = displayAppointmentStatus(shownStatus) === "Scheduled";
  // Overlaps stay visible after saving (doc 62 §4): the drawer re-checks this visit's own time.
  const appointmentEndIso = new Date(new Date(appointment.startsAtIso).getTime() + appointment.durationMinutes * 60_000).toISOString();
  const appointmentLocationId = (appointment as { locationId?: string | null }).locationId ?? data.locations[0]?.id;
  const visitCheck = useBookingCheck(
    mode === "details" && isOpen && appointmentLocationId
      ? { locationId: appointmentLocationId, providerId: appointment.providerId, startsAtIso: appointment.startsAtIso, endsAtIso: appointmentEndIso, clientId: appointment.customerId, excludeAppointmentId: appointment.id, include: ["suggestions"] }
      : null,
    0,
  );
  const [fixing, setFixing] = useState(false);
  async function applyFix(suggestion: BookingCheckSuggestion) {
    setFixing(true); setError(null);
    try {
      const result = await adjustAppointmentTime(appointment.id, { startsAtIso: suggestion.startsAtIso, endsAtIso: suggestion.endsAtIso, providerId: suggestion.providerId });
      setFixed({ basis: givenTimeKey, appointment: result.appointment });
    } catch (cause) {
      setError(cause instanceof ApiRequestError && cause.reason === "PAST_TIME" ? "That time has passed. Use Edit to pick another." : requestErrorMessage(cause, "The time could not be changed."));
    } finally {
      setFixing(false);
    }
  }
  const clientName = appointment.customer?.name ?? "Unknown client";
  const phone = appointment.customer?.phone;

  async function runStatus(status: LifecycleStatus) {
    setBusy(true); setError(null);
    try { await onStatusChange(status); } catch (cause) { setError(requestErrorMessage(cause, "The appointment could not be updated.")); }
    finally { setBusy(false); }
  }

  // Billing for this visit: who may bill and whether the visit already has a bill.
  useEffect(() => {
    if (mode !== "complete") return;
    const controller = new AbortController();
    setFinance({ status: "loading" });
    void loadFinanceWorkspace({ clientId: appointment.customerId, appointmentId: appointment.id, signal: controller.signal }).then((workspace) => {
      if (controller.signal.aborted) return;
      if (!workspace.capabilities.canCreateDraft) { setFinance({ status: "unavailable", message: "Payment is logged by reception." }); return; }
      const invoice = workspace.invoices.find((row) => ["Draft", "Issued", "PartiallyPaid", "Paid"].includes(row.status));
      setFinance({ status: "ready", canIssue: (invoice?.capabilities ?? workspace.capabilities).canIssue, invoice: invoice ? { invoiceNumber: invoice.invoiceNumber, balanceNpr: invoice.balanceNpr, status: invoice.status } : undefined });
    }).catch((cause) => {
      if (isAbortedRequest(cause)) return;
      if (cause instanceof ApiRequestError && cause.status === 403) setFinance({ status: "unavailable", message: "Payment is logged by reception." });
      else setFinance({ status: "unavailable", message: requestErrorMessage(cause, "Payment could not be loaded."), retry: () => setFinanceRevision((value) => value + 1) });
    });
    return () => controller.abort();
  }, [mode, appointment.customerId, appointment.id, financeRevision]);

  // Payment choice follows what billing allows: skipped when this person can't bill, "No charge" when already paid.
  useEffect(() => {
    setSheet((current) => {
      if (!current) return current;
      if (finance.status === "unavailable" && !finance.retry) return current.payment?.kind === "skip" ? current : { ...current, payment: { kind: "skip" } };
      if (finance.status === "ready" && finance.invoice && !(Number(finance.invoice.balanceNpr) > 0)) return current.payment?.kind === "none" ? current : { ...current, payment: { kind: "none" } };
      if (finance.status === "ready" && finance.invoice && !current.payment) return { ...current, payment: { kind: "paid", amountNpr: finance.invoice.balanceNpr, method: "Cash", reference: "" } };
      if (finance.status === "ready" && current.payment?.kind === "skip") return { ...current, payment: null };
      return current;
    });
  }, [finance]);

  function optionFor(key: string) {
    return procedureOptions.find((option) => option.key === key);
  }

  function pickProcedure(key: string) {
    setProcedureKey(key);
    setSheet((current) => {
      if (!current) return current;
      if (key === OTHER_PROCEDURE) return { ...current, serviceId: bookedServiceId || procedureOptions[0]?.serviceId || "", procedure: appointment.customProcedureName ?? "" };
      const option = optionFor(key);
      return option ? { ...current, serviceId: option.serviceId, procedure: option.label } : current;
    });
    if (!followupTouched && key !== OTHER_PROCEDURE) setChoice(suggestedFollowup(optionFor(key)?.category, visitDateKey));
  }

  function startComplete() {
    setError(null);
    if (!sheet) {
      const custom = appointment.customProcedureName;
      const key = custom ? OTHER_PROCEDURE : procedureOptions[0]?.key ?? OTHER_PROCEDURE;
      const option = optionFor(key);
      setProcedureKey(key);
      setSheet({ serviceId: option?.serviceId ?? bookedServiceId, procedure: custom ?? option?.label ?? "", note: "", payment: null });
      setChoice((current) => current ?? suggestedFollowup(option?.category ?? appointment.services[0]?.category, visitDateKey));
    }
    setMode("complete");
  }

  function confirmComplete() {
    if (!sheet || finance.status === "loading") { setError("Wait for the payment to load."); return; }
    const problem = visitSheetProblem(sheet) ?? nextFollowupProblem(choice);
    if (problem || !choice) { setError(problem); return; }
    setError(null); setUnsaved(null); setPaymentNote(null);
    const requestId = pending?.requestId ?? newRequestId();
    const samePayment = pending && JSON.stringify(pending.sheet.payment) === JSON.stringify(sheet.payment);
    sender.start({
      choice, sheet, requestId,
      paidAtIso: samePayment ? pending.paidAtIso : new Date().toISOString(),
      paymentKeys: samePayment ? pending.paymentKeys : newPaymentKeys(newRequestId()),
    });
    setMode("details");
  }

  function undo() {
    const previous = sender.payload;
    if (sender.undo() && previous) { setChoice(previous.choice); setSheet(previous.sheet); setMode("complete"); }
  }

  async function retryUnsaved() {
    if (!pending || !unsaved) return;
    setRetrying(true);
    try { reportParts(await savePartsOf(pending, unsaved.parts)); }
    finally { if (mounted.current) setRetrying(false); }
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
      <Button disabled={finance.status === "loading"} onClick={confirmComplete}>Complete</Button>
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
          {isOpen ? <MenuItem onClick={() => { setMoreOpen(false); onReschedule(); }}>Reschedule</MenuItem> : null}
          {isOpen ? <MenuItem danger onClick={() => { setMoreOpen(false); setReason(""); setWhatNext(null); setMode("Cancelled"); }}>Cancel appointment</MenuItem> : null}
          {isOpen ? <MenuItem danger onClick={() => { setMoreOpen(false); setReason(""); setWhatNext(null); setMode("NoShow"); }}>Mark no-show</MenuItem> : null}
          <MenuItem onClick={() => { setMoreOpen(false); setArchiveOpen(true); }}>Archive</MenuItem>
        </div> : null}
      </div>
      <Button variant="secondary" disabled={busy || sendState === "waiting"} onClick={onEdit}><PencilLine size={16} aria-hidden="true" />Edit</Button>
      {isBooked ? <Button variant="secondary" loading={busy} loadingLabel="Confirming appointment" disabled={sendState === "waiting"} onClick={() => void runStatus("Confirmed")}>Confirm</Button> : null}
      {nextAction ? <Button disabled={busy || sendState === "waiting"} onClick={startComplete}>Complete</Button> : null}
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
        {visitCheck.check && visitCheck.check.overlaps.length ? (
          <section aria-label="Overlaps" className="space-y-2 rounded-lg border border-orange-300 bg-orange-50 p-3 text-sm text-orange-950">
            {visitCheck.check.overlaps.map((overlap) => <p className="font-medium" key={overlap.appointmentId}>{overlapSummary(overlap)}</p>)}
            <div className="flex flex-wrap gap-2">
              {(visitCheck.check.suggestions ?? []).map((suggestion) => (
                <button className="min-h-10 rounded-lg border border-[var(--border)] bg-white px-3 text-sm font-medium text-[var(--foreground)] hover:border-[var(--accent)] disabled:opacity-50" disabled={fixing || busy} key={`${suggestion.kind}-${suggestion.providerId ?? ""}-${suggestion.startsAtIso}`} onClick={() => void applyFix(suggestion)} type="button">
                  {suggestion.kind === "other_provider" && suggestion.providerId ? `Move to ${data.providers.find((provider) => provider.id === suggestion.providerId)?.name ?? "another doctor"} ${clinicTime(suggestion.startsAtIso)}` : suggestion.label}
                </button>
              ))}
              <Button variant="secondary" disabled={fixing || busy} onClick={onEdit}>Adjust time</Button>
            </div>
            {fixing ? <p role="status">Changing the time…</p> : null}
          </section>
        ) : null}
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

      {mode === "complete" && sheet ? <>
        <VisitSheetFields sheet={sheet} onChange={setSheet} procedureKey={procedureKey} onProcedure={pickProcedure} options={procedureOptions} finance={finance} />
        <NextFollowupFields visitDateKey={visitDateKey} value={choice} onChange={(next) => { setFollowupTouched(true); setChoice(next); }} canBook={Boolean(onBookNext)} />
      </> : null}

      {mode === "Cancelled" || mode === "NoShow" ? <>
        <div className="space-y-2">
          <p className="text-base font-semibold">{mode === "Cancelled" ? "Why is it cancelled?" : "What happened?"} <span className="text-[var(--danger)]">*</span></p>
          <Chips label="Reason" options={reasons.filter((item) => item !== "Other").map((item) => ({ label: item, value: item }))} selected={reason} onPick={setReason} disabled={busy} />
          <textarea aria-label="Reason" className={textareaClassName} rows={2} maxLength={500} placeholder="Or type the reason" value={reason} disabled={busy} onChange={(event) => setReason(event.target.value)} />
        </div>
        <WhatNextFields value={whatNext} onChange={setWhatNext} disabled={busy} canBook={Boolean(onBookNext)} />
      </> : null}

      <div className="sticky -bottom-5 z-10 -mx-5 mt-auto space-y-2 bg-[var(--surface)] px-5">
        {sendState === "waiting" && pending ? <div role="status" className="flex items-center justify-between gap-3 rounded-lg bg-slate-900 px-4 py-3 text-sm text-white">
          <span>Completed · {[paymentSummary(pending.sheet.payment), nextFollowupSummary(pending.choice)].filter(Boolean).join(" · ")}</span>
          <span className="flex items-center gap-3"><span className="tabular-nums text-white/70" aria-hidden="true">{remaining}s</span><button type="button" className="min-h-10 rounded-md px-3 font-semibold text-sky-200 underline" onClick={undo}>Undo</button></span>
        </div> : null}
        {sendState === "sending" ? <p role="status" className="text-sm text-[var(--text-muted)]">Saving…</p> : null}
        {sendState === "failed" ? <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <span>Not completed yet. {requestErrorMessage(sender.error, "")}</span>
          <span className="flex gap-2"><Button variant="ghost" onClick={undo}>Change</Button><Button variant="secondary" onClick={() => void sender.flush()}>Try again</Button></span>
        </div> : null}
        {unsaved ? <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-950">
          <span>{unsaved.detail}</span>
          {pending ? <Button variant="secondary" loading={retrying} loadingLabel="Saving" onClick={() => void retryUnsaved()}>Try again</Button> : null}
        </div> : null}
        {paymentNote ? <p role="status" className="rounded-lg bg-[var(--surface-muted)] p-3 text-sm">{paymentNote}</p> : null}
        {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-[var(--danger)]">{error}</p> : null}
        <div className="booking-footer -mx-5 flex flex-wrap items-center justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-4">{footer}</div>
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
