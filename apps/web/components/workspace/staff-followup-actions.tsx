"use client";

import { useRef, useState } from "react";
import { Button } from "@/components/ui";
import { apiFetchJson, ApiRequestError } from "@/lib/api-client";
import { requestErrorMessage } from "@/lib/request-error";
import { clinicDateTime } from "@/lib/followup-work";
import { staffFollowupDate } from "@/lib/staff-followup";
import { defaultCallPreset, followupCallPresets, safetyNetDate } from "@/lib/followup-presets";
import { Drawer, Field, inputClassName, textareaClassName } from "./elements";
import { WhatsappButton, type WhatsappContext } from "./whatsapp-action";

const ANSWERED_NOTES = ["Will book an appointment", "Doing well, no pain", "Will call back", "Not interested for now"];
const NO_ANSWER_NOTES = ["Ringing, no answer", "Phone switched off", "Busy, call later", "Wrong number"];

export type StaffFollowupContext = { customerId: string; appointmentId?: string | null; name: string; taskId?: string; updatedAtIso?: string; dueAtIso?: string; dateOnly?: boolean | null; reason?: string };

export function StaffFollowupActions({ context, scheduleContext, canManage = true, whatsapp }: { context: StaffFollowupContext; scheduleContext?: StaffFollowupContext; canManage?: boolean; whatsapp?: WhatsappContext }) {
  const [action, setAction] = useState<"log" | "schedule" | null>(null);
  const [notice, setNotice] = useState("");
  const noticeRef = useRef<HTMLParagraphElement>(null);
  if (!canManage) return <p className="text-xs text-[var(--text-muted)]">This record is read-only for follow-ups.</p>;
  return <div className="space-y-2">
    <div className="flex flex-wrap gap-2 [&_button]:h-auto [&_button]:min-h-10 [&_button]:max-w-full [&_button]:whitespace-normal [&_button]:py-2"><Button variant="secondary" onClick={() => { setNotice(""); setAction("log"); }}>Log follow-up</Button><Button variant="ghost" onClick={() => { setNotice(""); setAction("schedule"); }}>Schedule follow-up</Button>{whatsapp ? <WhatsappButton context={whatsapp} onSaved={message => { setNotice(message); window.requestAnimationFrame(() => noticeRef.current?.focus()); }} /> : null}</div>
    {notice ? <p ref={noticeRef} tabIndex={-1} role="status" className="text-sm">{notice}</p> : null}
    {action ? <StaffFollowupDialog action={action} context={action === "schedule" ? scheduleContext ?? context : context} onClose={() => setAction(null)} onSaved={() => {
      setAction(null); setNotice(action === "log" ? "Call saved." : "Follow-up scheduled.");
      window.dispatchEvent(new CustomEvent("clinicflow:followup-changed", { detail: { clientId: context.customerId } }));
      window.requestAnimationFrame(() => noticeRef.current?.focus());
    }} /> : null}
  </div>;
}

export function StaffFollowupDialog({ action, context, onClose, onSaved, onBook }: { action: "log" | "schedule"; context: StaffFollowupContext; onClose: () => void; onSaved: () => void; onBook?: () => void }) {
  const [date, setDate] = useState(action === "schedule" && context.dueAtIso ? clinicDateTime(new Date(context.dueAtIso)).date : "");
  const [time, setTime] = useState(action === "schedule" && context.dueAtIso && context.dateOnly !== true && (context.dateOnly === false || clinicDateTime(new Date(context.dueAtIso)).time !== "00:00") ? clinicDateTime(new Date(context.dueAtIso)).time : "");
  const [result, setResult] = useState<"" | "reached" | "no_answer">("");
  const [note, setNote] = useState("");
  const [reason, setReason] = useState(context.reason ?? "");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [conflict, setConflict] = useState(false);
  const [pending, setPending] = useState<string | null>(null);
  // Save and book (R18): the next follow-up comes from the visit; tomorrow is only a safety net.
  const [bookMode, setBookMode] = useState(false);
  const [requestId] = useState(() => crypto.randomUUID());
  const busy = useRef(false);
  const bookAfter = useRef(false);
  const dateTouched = useRef(Boolean(context.dueAtIso) && action === "schedule");
  const today = clinicDateTime(new Date()).date;
  const save = async () => {
    if (busy.current) return;
    let body: string;
    try {
      if (action === "log" && !result) throw new Error("Choose Answered or No answer.");
      const booking = action === "log" && bookAfter.current;
      const dueDate = booking ? safetyNetDate() : date;
      if (!dueDate) throw new Error("Choose the next follow-up date.");
      body = pending ?? JSON.stringify({ action, requestId, appointmentId: context.appointmentId ?? undefined,
        taskId: context.taskId, expectedUpdatedAtIso: context.updatedAtIso,
        ...(action === "log" ? { result, responseText: note.trim() || undefined, ...staffFollowupDate(dueDate, booking ? "" : time) } : { ...staffFollowupDate(date, time), reason: reason.trim() || undefined }) });
    } catch (cause) { setError(requestErrorMessage(cause, "Check the details.")); return; }
    busy.current = true; setSaving(true); setError(null); setPending(body);
    try {
      await apiFetchJson("/followups/clients/" + encodeURIComponent(context.customerId) + "/actions", { method: "POST", headers: { "content-type": "application/json" }, body });
      onSaved();
      // "Save and book": the call (with its safety-net date) is saved first, then booking opens for this client.
      if (bookAfter.current) onBook?.();
    } catch (cause) {
      if (cause instanceof ApiRequestError && [400, 403, 404, 409].includes(cause.status)) setPending(null);
      if (cause instanceof ApiRequestError && cause.status === 409) setConflict(true);
      setError(requestErrorMessage(cause, "Save not confirmed. Retry the same save to avoid duplicates."));
    } finally { busy.current = false; setSaving(false); }
  };
  const disabled = saving || Boolean(pending);
  const presets = followupCallPresets();
  const chooseResult = (value: "reached" | "no_answer") => {
    setResult(value);
    if (value === "no_answer") setBookMode(false);
    // Prefill the usual next date (R17); staff can tap another preset or pick a date.
    if (!dateTouched.current) {
      const preset = presets.find(item => item.key === defaultCallPreset(value)) ?? presets[0];
      setDate(preset.date); setTime(preset.time ?? "");
    }
  };
  const pickPreset = (value: string) => { dateTouched.current = true; setDate(value.slice(0, 10)); setTime(value.length > 10 ? value.slice(11) : ""); };
  const pickDate = (value: string) => { dateTouched.current = true; setDate(value); setTime(""); };
  const notes = result === "no_answer" ? NO_ANSWER_NOTES : ANSWERED_NOTES;
  return <Drawer title={action === "log" ? "Log follow-up" : "Schedule follow-up"} context={context.name} onClose={onClose} closeDisabled={saving || Boolean(pending)}>
    <form className="space-y-5" onSubmit={event => { event.preventDefault(); void save(); }}>
      {action === "log" ? <>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Call result">
          {([["reached", "Answered"], ["no_answer", "No answer"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={result === value} disabled={disabled} onClick={() => chooseResult(value)}
            className={"min-h-12 rounded-md border text-[15px] font-semibold " + (result === value ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--color-hover)]")}>{label}</button>)}
        </div>
        <div className="space-y-2">
          <Field label="Note"><textarea disabled={disabled} maxLength={2000} rows={2} className={textareaClassName} value={note} onChange={event => setNote(event.target.value)} /></Field>
          <PresetChips options={notes.map(text => ({ label: text, value: text }))} selected={note} disabled={disabled} onPick={setNote} />
        </div>
      </> : null}
      {action === "log" && onBook && result === "reached" ? <div className="grid grid-cols-2 gap-2" role="group" aria-label="Next follow-up">
        {([[false, "Pick a date"], [true, "Book now"]] as const).map(([value, label]) => <button key={label} type="button" aria-pressed={bookMode === value} disabled={disabled} onClick={() => setBookMode(value)}
          className={"min-h-12 rounded-md border text-[15px] font-semibold " + (bookMode === value ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--color-hover)]")}>{label}</button>)}
      </div> : null}
      {action === "log" && bookMode && result === "reached" ? <div className="rounded-lg bg-[var(--surface-muted)] p-3 text-sm">
        <p className="font-semibold">Next follow-up: after the visit</p>
        <p className="mt-1 text-[var(--text-muted)]">Safety net: Tomorrow, in case the booking is not finished. It closes when the booking is made.</p>
      </div> : <div className="space-y-2">
        <Field label={action === "log" ? "Next follow-up" : "Follow-up date"}><input required disabled={disabled} className={inputClassName} type="date" min={today} value={date} onChange={event => pickDate(event.target.value)} /></Field>
        <PresetChips options={presets.map(preset => ({ label: preset.label, value: preset.date + (preset.time ? "T" + preset.time : "") }))} selected={date + (time ? "T" + time : "")} disabled={disabled} onPick={pickPreset} />
        {action === "log" && time ? <p className="text-sm text-[var(--text-muted)]">Call at {time}</p> : null}
      </div>}
      {action === "schedule" ? <>
        <div className="flex flex-wrap items-end gap-3"><Field label="Time (optional)"><input disabled={disabled} className={inputClassName + " w-40"} type="time" value={time} onChange={event => setTime(event.target.value)} /></Field></div>
        <Field label="Reason (optional)"><input disabled={disabled} maxLength={500} className={inputClassName} value={reason} onChange={event => setReason(event.target.value)} /></Field>
      </> : null}
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
      {conflict ? <Button variant="secondary" onClick={() => { onClose(); window.dispatchEvent(new CustomEvent("clinicflow:followup-changed", { detail: { clientId: context.customerId } })); }}>Close and refresh</Button> : <div className="flex gap-2">{action === "log" && onBook && result === "reached" && bookMode ? <Button className="h-12 flex-1 text-base" disabled={saving} loading={saving} onClick={() => { bookAfter.current = true; void save(); }}>{pending && !saving ? "Retry save" : "Save and book"}</Button> : <Button className="h-12 flex-1 text-base" type="submit" onClick={() => { bookAfter.current = false; }} loading={saving}>{pending && !saving ? "Retry save" : action === "log" ? "Save" : "Schedule follow-up"}</Button>}</div>}
      {pending && !saving ? <p className="text-sm" role="status">Retry to confirm this save before closing or editing.</p> : null}
    </form>
  </Drawer>;
}

function PresetChips({ options, selected, disabled, onPick }: { options: Array<{ label: string; value: string }>; selected: string; disabled?: boolean; onPick: (value: string) => void }) {
  return <div className="flex flex-wrap gap-2">{options.map(option => <button key={option.label} type="button" disabled={disabled} aria-pressed={selected === option.value} onClick={() => onPick(option.value)}
    className={"min-h-10 rounded-full border px-3 text-sm font-medium " + (selected === option.value ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--color-hover)]")}>{option.label}</button>)}</div>;
}
