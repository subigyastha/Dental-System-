"use client";

import { useRef, useState } from "react";
import { createPortal } from "react-dom";
import { MessageCircle } from "lucide-react";
import { Button } from "@/components/ui";
import { apiFetchJson, ApiRequestError } from "@/lib/api-client";
import { requestErrorMessage } from "@/lib/request-error";
import { followupDateLabel } from "@/lib/staff-followup";
import { buildWhatsappMessage, isAppointmentReason, suggestedWhatsappReason, WHATSAPP_REASONS, whatsappLink, type WhatsappLanguage, type WhatsappReason } from "@/lib/whatsapp";
import { Drawer, Field, inputClassName } from "./elements";

export type WhatsappContext = {
  customerId: string; name: string; number: string | null;
  clinic: { name: string; phone: string | null };
  visitId?: string | null; visitAtIso?: string | null;
  upcomingVisit?: { id: string; atIso: string } | null;
  taskId?: string;
};

const linkButton = "app-button inline-flex min-h-10 items-center justify-center gap-2 rounded-md px-3 py-2 text-sm font-medium transition";

/** Stage A: staff press send in the clinic's WhatsApp Business app; the app keeps the record. */
export function WhatsappButton({ context, onSaved, compact = false }: { context: WhatsappContext; onSaved: (message: string) => void; compact?: boolean }) {
  const [open, setOpen] = useState(false);
  if (!context.number) return compact ? null : <Button variant="secondary" disabled>WhatsApp: no mobile</Button>;
  return <>
    {compact
      ? <Button className="h-10 w-10 shrink-0 px-0" variant="secondary" aria-label={"WhatsApp " + context.name} title="WhatsApp" onClick={() => setOpen(true)}><MessageCircle aria-hidden className="h-4 w-4" /></Button>
      : <Button variant="secondary" onClick={() => setOpen(true)}>WhatsApp</Button>}
    {/* Portal: table cells style every descendant button full-width, which would stretch the drawer's controls. */}
    {open ? createPortal(<WhatsappDrawer context={context} onClose={() => setOpen(false)} onSaved={message => { setOpen(false); onSaved(message); }} />, document.body) : null}
  </>;
}

function WhatsappDrawer({ context, onClose, onSaved }: { context: WhatsappContext; onClose: () => void; onSaved: (message: string) => void }) {
  const [mode, setMode] = useState<"send" | "reply">("send");
  const [reason, setReason] = useState<WhatsappReason>(() => suggestedWhatsappReason({ upcomingVisitAtIso: context.upcomingVisit?.atIso ?? null, visitAtIso: context.visitAtIso ?? null }));
  const [language, setLanguage] = useState<WhatsappLanguage>("en");
  const [replyText, setReplyText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [unsaved, setUnsaved] = useState<string | null>(null);
  const [sendRequestId] = useState(() => crypto.randomUUID());
  const [replyRequestId] = useState(() => crypto.randomUUID());
  const busy = useRef(false);
  const forAppointment = isAppointmentReason(reason);
  const message = buildWhatsappMessage({ reason, fullName: context.name, clinic: context.clinic, atIso: forAppointment ? context.upcomingVisit?.atIso : null, language });
  const link = whatsappLink(context.number, message);
  const locked = saving || Boolean(unsaved);

  const post = async (body: string, done: string) => {
    if (busy.current) return;
    busy.current = true; setSaving(true); setError(null); setUnsaved(body);
    try {
      await apiFetchJson("/followups/clients/" + encodeURIComponent(context.customerId) + "/actions", { method: "POST", headers: { "content-type": "application/json" }, body });
      window.dispatchEvent(new CustomEvent("clinicflow:followup-changed", { detail: { clientId: context.customerId } }));
      onSaved(done);
    } catch (cause) {
      if (cause instanceof ApiRequestError && [400, 403, 404, 409].includes(cause.status)) setUnsaved(null);
      setError(requestErrorMessage(cause, "The record was not confirmed. Retry to save it without sending again."));
    } finally { busy.current = false; setSaving(false); }
  };
  const recordSend = () => post(unsaved ?? JSON.stringify({ action: "whatsapp_sent", requestId: sendRequestId, purpose: reason,
    appointmentId: (forAppointment ? context.upcomingVisit?.id : context.visitId) ?? undefined, taskId: context.taskId }), "WhatsApp sent, waiting for reply.");
  const recordReply = () => post(unsaved ?? JSON.stringify({ action: "log", requestId: replyRequestId, result: "reached", channel: "whatsapp", direction: "inbound",
    appointmentId: context.visitId ?? undefined, responseText: replyText.trim() || undefined }), "Client reply recorded.");

  return <Drawer title="WhatsApp" context={context.name + " · " + context.number} onClose={onClose} closeDisabled={locked}>
    <div className="space-y-4">
      <div className="flex gap-2" role="tablist" aria-label="WhatsApp action">
        {([["send", "Send message"], ["reply", "Record reply"]] as const).map(([key, label]) => <Button key={key} variant={mode === key ? "primary" : "secondary"} disabled={locked} onClick={() => { setMode(key); setError(null); }}>{label}</Button>)}
      </div>
      {mode === "send" ? <>
        <Field label="Reason"><select disabled={locked} className={inputClassName} value={reason} onChange={event => setReason(event.target.value as WhatsappReason)}>
          {WHATSAPP_REASONS.map(item => <option key={item.key} value={item.key} disabled={isAppointmentReason(item.key) && !context.upcomingVisit}>{item.label}{isAppointmentReason(item.key) && !context.upcomingVisit ? " (no upcoming appointment)" : ""}</option>)}
        </select></Field>
        {forAppointment && context.upcomingVisit ? <p className="text-sm text-[var(--text-muted)]">Appointment: {followupDateLabel(context.upcomingVisit.atIso)}</p> : null}
        <div className="flex gap-2">{([["en", "English"], ["ne", "नेपाली"]] as const).map(([key, label]) => <Button key={key} variant={language === key ? "primary" : "ghost"} disabled={locked} onClick={() => setLanguage(key)}>{label}</Button>)}</div>
        <Field label="Message (fixed template, no clinical details)"><textarea readOnly rows={5} className={inputClassName + " h-auto py-2"} value={message} /></Field>
        <p className="text-sm text-[var(--text-muted)]">This opens WhatsApp with the message ready. Press send there. The app records it as sent, waiting for a reply.</p>
        {unsaved && !saving
          ? <Button onClick={() => void recordSend()}>Retry saving the record</Button>
          : link ? <a href={link} target="_blank" rel="noopener noreferrer" aria-disabled={saving} onClick={event => { if (saving) { event.preventDefault(); return; } void recordSend(); }}
            className={linkButton + " bg-[var(--accent)] text-white hover:bg-[var(--accent-strong)]" + (saving ? " pointer-events-none opacity-60" : "")}>Open WhatsApp</a> : null}
      </> : <>
        <p className="text-sm text-[var(--text-muted)]">Record a reply the client sent on WhatsApp. This counts as contact with the client.</p>
        <Field label="What did the client say? (optional)"><textarea disabled={locked} rows={4} maxLength={2000} className={inputClassName + " h-auto py-2"} value={replyText} onChange={event => setReplyText(event.target.value)} /></Field>
        <Button loading={saving} onClick={() => void recordReply()}>{unsaved && !saving ? "Retry save" : "Save reply"}</Button>
      </>}
      {error ? <p role="alert" className="text-sm text-[var(--danger)]">{error}</p> : null}
    </div>
  </Drawer>;
}
