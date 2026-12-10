"use client";

import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui";
import { apiFetchJson, ApiRequestError } from "@/lib/api-client";
import { clinicDateTime } from "@/lib/followup-work";
import { globalClientSearchPath, shouldSearchClients } from "@/lib/global-search";
import { nextFollowupProblem, nextFollowupSummary, saveNextFollowup, saveWhatNext, whatNextProblem, type NextFollowupChoice, type WhatNextChoice } from "@/lib/next-followup";
import { buildPastAppointmentRequest, CANCEL_REASONS, logPastAppointment, NO_SHOW_REASONS, pastConfirmMessage, type LogPastAppointmentResult, type PastOutcome } from "@/lib/past-booking";
import { requestErrorMessage } from "@/lib/request-error";
import { inputClassName, textareaClassName } from "./elements";
import { Chips, NextFollowupFields, WhatNextFields, defaultVisitChoice } from "./next-followup-fields";

type PanelClient = { id: string; name: string; phone: string };

function newKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `past-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

const segment = (selected: boolean) =>
  "min-h-12 rounded-md border px-2 text-[15px] font-semibold " +
  (selected ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] hover:bg-[var(--color-hover)]");

/**
 * Past booking (doc 61 Form 5, plan 60 §3a): confirmed past time → required outcome →
 * Completed: Next follow-up step; Cancelled / No-show: reason + What next. No hold.
 * Rendered inside the booking drawer body; client card on top, one sticky footer.
 */
export function PastBookingPanel({
  startsAtIso, locationId, providerId, providerName, serviceId, customProcedureName, procedureName, durationMinutes, notes,
  initialClient, onBack, onDone, onRebook, onLogged,
}: {
  startsAtIso: string; locationId: string; providerId: string; providerName?: string; serviceId?: string; customProcedureName?: string;
  procedureName?: string; durationMinutes?: number; notes?: string; initialClient: PanelClient | null;
  onBack: () => void; onDone: () => void; onRebook?: (clientId: string) => void; onLogged?: (result: LogPastAppointmentResult) => void;
}) {
  const [client, setClient] = useState<PanelClient | null>(initialClient);
  const [outcome, setOutcome] = useState<PastOutcome | "">("");
  const [reason, setReason] = useState("");
  const [choice, setChoice] = useState<NextFollowupChoice | null>(() => defaultVisitChoice(clinicDateTime(new Date(startsAtIso)).date));
  const [whatNext, setWhatNext] = useState<WhatNextChoice | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<LogPastAppointmentResult | null>(null);
  const [followupPending, setFollowupPending] = useState(false);
  const idempotencyKey = useRef(newKey());
  const followupRequestId = useRef(newKey());
  const visitDateKey = clinicDateTime(new Date(startsAtIso)).date;

  async function saveFollowup(saved: LogPastAppointmentResult) {
    if (outcome === "Completed" && choice) await saveNextFollowup(choice, { clientId: saved.client.id, appointmentId: saved.appointment.id, requestId: followupRequestId.current });
    else if (whatNext) await saveWhatNext(whatNext, { clientId: saved.client.id, requestId: followupRequestId.current });
  }

  async function save() {
    if (saving) return;
    let payload;
    try {
      payload = buildPastAppointmentRequest({ clientId: client?.id ?? "", locationId, providerId, serviceId, customProcedureName, durationMinutes, startsAtIso, outcome, reason, notes });
      const problem = outcome === "Completed" ? nextFollowupProblem(choice) : whatNextProblem(whatNext);
      if (problem) throw new Error(problem);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Check the details."); return; }
    setSaving(true); setError(null);
    let saved = result;
    try {
      if (!saved) {
        // Retries reuse the same Idempotency-Key, so a lost response never logs twice.
        saved = await logPastAppointment(payload, idempotencyKey.current);
        setResult(saved);
        onLogged?.(saved);
      }
    } catch (cause) {
      if (cause instanceof ApiRequestError && cause.reason === "IDEMPOTENCY_KEY_REUSED") idempotencyKey.current = newKey();
      setError(cause instanceof ApiRequestError && cause.reason === "SLOT_UNAVAILABLE" ? "The doctor already had a visit at that time. Pick another time." : requestErrorMessage(cause, "Not saved. Try again."));
      setSaving(false);
      return;
    }
    try {
      await saveFollowup(saved);
      setFollowupPending(false);
    } catch (cause) {
      setFollowupPending(true);
      setError("Past booking saved; follow-up not saved. " + requestErrorMessage(cause, "Try again."));
      setSaving(false);
      return;
    }
    setSaving(false);
    if (outcome !== "Completed" && whatNext?.kind === "rebook") { onRebook?.(saved.client.id); return; }
    if (outcome === "Completed" && choice?.kind === "book") { onRebook?.(saved.client.id); return; }
  }

  const when = new Date(startsAtIso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Kathmandu" });

  if (result && !followupPending && !error) {
    return <div className="flex min-h-full flex-col gap-5" aria-live="polite">
      <ClientCard client={client!} />
      <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-emerald-950">
        <p className="flex flex-wrap items-center gap-2 text-base font-semibold">{result.appointment.status === "NoShow" ? "No-show" : result.appointment.status} <span className="rounded-full border border-amber-300 bg-amber-50 px-2 py-0.5 text-[13px] font-semibold text-amber-900">Logged later</span></p>
        <p className="mt-1 text-sm">{when} · {providerName ?? "Doctor"} · {procedureName ?? "Visit"}</p>
        {outcome === "Completed" && choice ? <p className="mt-1 text-sm">Next: {nextFollowupSummary(choice)}</p> : null}
      </div>
      <Footer><Button onClick={onDone}>Done</Button></Footer>
    </div>;
  }

  return <div className="flex min-h-full flex-col gap-5">
    {client ? <ClientCard client={client} onChange={result ? undefined : () => setClient(null)} /> : <ClientPicker onPick={setClient} />}
    <p className="rounded-lg border border-dashed border-amber-400 bg-amber-50 p-3 text-sm text-amber-950">{pastConfirmMessage(startsAtIso).replace(" Log it as a past booking?", "")} · {providerName ?? "Doctor"} · {procedureName ?? "Visit"} · {durationMinutes ?? "?"} min</p>
    <fieldset className="space-y-2" disabled={Boolean(result) || saving}>
      <legend className="mb-2 text-base font-semibold">What happened? <span className="text-[var(--danger)]">*</span></legend>
      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Outcome">
        {([["Completed", "Completed"], ["Cancelled", "Cancelled"], ["NoShow", "No-show"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={outcome === value} className={segment(outcome === value)} onClick={() => { setOutcome(value); setReason(""); }}>{label}</button>)}
      </div>
    </fieldset>
    {outcome === "Completed" ? <NextFollowupFields visitDateKey={visitDateKey} value={choice} onChange={setChoice} disabled={saving} canBook={Boolean(onRebook)} /> : null}
    {outcome === "Cancelled" || outcome === "NoShow" ? <>
      <div className="space-y-2">
        <p className="text-sm font-medium">Reason <span className="text-[var(--danger)]">*</span></p>
        <Chips label="Reason" options={(outcome === "Cancelled" ? CANCEL_REASONS : NO_SHOW_REASONS).filter((item) => item !== "Other").map((item) => ({ label: item, value: item }))} selected={reason} onPick={setReason} disabled={saving || Boolean(result)} />
        <textarea aria-label="Reason" className={textareaClassName} rows={2} maxLength={500} placeholder="Or type the reason" value={reason} disabled={saving || Boolean(result)} onChange={(event) => setReason(event.target.value)} />
      </div>
      <WhatNextFields value={whatNext} onChange={setWhatNext} disabled={saving} canBook={Boolean(onRebook)} />
    </> : null}
    <div className="mt-auto space-y-2">
      {error ? <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-sm text-[var(--danger)]">{error}</p> : null}
      <Footer>
        <Button variant="ghost" disabled={saving || Boolean(result)} onClick={onBack}>Pick another time</Button>
        <Button loading={saving} loadingLabel="Saving" disabled={!client || !outcome} onClick={() => void save()}>{result ? "Try again" : "Save past booking"}</Button>
      </Footer>
    </div>
  </div>;
}

function Footer({ children }: { children: React.ReactNode }) {
  return <div className="booking-footer sticky -bottom-5 -mx-5 flex flex-wrap justify-end gap-2 border-t border-[var(--border)] bg-[var(--surface)] px-5 py-4">{children}</div>;
}

function ClientCard({ client, onChange }: { client: PanelClient; onChange?: () => void }) {
  return <section aria-label="Client" className="flex items-center justify-between gap-3 rounded-xl border border-[var(--border)] bg-[var(--surface-muted)] p-4">
    <div className="min-w-0"><p className="truncate text-base font-semibold">{client.name}</p><p className="text-sm tabular-nums text-[var(--text-muted)]">{client.phone || "No phone"}</p></div>
    {onChange ? <Button variant="ghost" onClick={onChange}>Change</Button> : null}
  </section>;
}

/** Past bookings need a saved client: search the existing client directory (same endpoint as top-bar search). */
function ClientPicker({ onPick }: { onPick: (client: PanelClient) => void }) {
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<PanelClient[]>([]);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!shouldSearchClients(query)) { setItems([]); return; }
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      void apiFetchJson<{ data: { items: Array<{ id: string; name: string; phone: string }> } }>(globalClientSearchPath(query), { signal: controller.signal, cache: "no-store" })
        .then((result) => { if (!controller.signal.aborted) { setItems(result.data.items); setError(null); } })
        .catch((cause) => { if (!controller.signal.aborted) setError(requestErrorMessage(cause, "Search failed.")); });
    }, 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [query]);
  return <section aria-label="Client" className="space-y-2 rounded-xl border border-[var(--border)] p-4">
    <label className="block text-sm font-medium">Client <span className="text-[var(--danger)]">*</span>
      <input autoFocus className={inputClassName + " mt-1"} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search by name or phone" />
    </label>
    {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
    {items.length ? <ul className="divide-y divide-[var(--border)] rounded-lg border border-[var(--border)]">{items.map((item) => <li key={item.id}><button type="button" className="flex min-h-12 w-full items-center justify-between gap-3 px-3 text-left text-sm hover:bg-[var(--color-hover)]" onClick={() => onPick(item)}><span className="font-medium">{item.name}</span><span className="tabular-nums text-[var(--text-muted)]">{item.phone}</span></button></li>)}</ul> : null}
    <p className="text-[13px] text-[var(--text-muted)]">A past booking needs a saved client. Add a new client first if they are not listed.</p>
  </section>;
}
