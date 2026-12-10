"use client";

import { formatNpr } from "@/lib/finance-domain";
import { PAYMENT_METHODS, type VisitPaymentChoice, type VisitSheet } from "@/lib/visit-record";
import { inputClassName, textareaClassName } from "./elements";
import { Chips } from "./next-followup-fields";

export type ProcedureOption = { key: string; label: string; serviceId: string; category?: string };

/** What the sheet knows about billing for this visit, loaded when Complete opens. */
export type VisitFinance =
  | { status: "loading" }
  | { status: "ready"; canIssue: boolean; invoice?: { invoiceNumber: string; balanceNpr: string; status: string } }
  | { status: "unavailable"; message: string; retry?: () => void };

const segment = (selected: boolean) =>
  "min-h-12 rounded-md border px-2 text-[15px] font-semibold disabled:opacity-50 " +
  (selected ? "border-[var(--selected-border)] bg-[var(--accent-soft)] text-[var(--selected-text)]" : "border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] hover:bg-[var(--color-hover)]");

export const OTHER_PROCEDURE = "other";

/** Procedure done, visit note and payment: the top of the visit sheet at Complete (doc 55 §3). */
export function VisitSheetFields({ sheet, onChange, procedureKey, onProcedure, options, finance }: {
  sheet: VisitSheet;
  onChange: (sheet: VisitSheet) => void;
  procedureKey: string;
  onProcedure: (key: string) => void;
  options: ProcedureOption[];
  finance: VisitFinance;
}) {
  const payment = sheet.payment;
  const amount = payment?.kind === "paid" || payment?.kind === "later" ? payment.amountNpr : "";
  const setPayment = (next: VisitPaymentChoice) => onChange({ ...sheet, payment: next });
  const invoice = finance.status === "ready" ? finance.invoice : undefined;
  const settled = invoice ? !(Number(invoice.balanceNpr) > 0) : false;
  return <div className="space-y-5">
    <fieldset className="space-y-2">
      <legend className="mb-2 text-base font-semibold">Procedure done <span className="text-[var(--danger)]">*</span></legend>
      <Chips label="Procedure" options={[...options.map((option) => ({ label: option.label, value: option.key })), { label: "Other", value: OTHER_PROCEDURE }]} selected={procedureKey} onPick={onProcedure} />
      {procedureKey === OTHER_PROCEDURE ? <input aria-label="Other procedure" className={inputClassName} maxLength={200} placeholder="What was done" value={sheet.procedure} onChange={(event) => onChange({ ...sheet, procedure: event.target.value })} /> : null}
    </fieldset>

    <label className="block text-base font-semibold">Visit note
      <textarea className={textareaClassName + " mt-2 font-normal"} rows={3} maxLength={2000} placeholder="What was found and done" value={sheet.note} onChange={(event) => onChange({ ...sheet, note: event.target.value })} />
    </label>

    <fieldset className="space-y-3">
      <legend className="mb-2 text-base font-semibold">Payment {finance.status === "ready" && !settled ? <span className="text-[var(--danger)]">*</span> : null}</legend>
      {finance.status === "loading" ? <p className="text-sm text-[var(--text-muted)]">Loading payment…</p> : null}
      {finance.status === "unavailable" ? <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-[var(--surface-muted)] p-3 text-sm">
        <span>{finance.message}</span>
        {finance.retry ? <button type="button" className="min-h-10 rounded-md px-3 font-semibold underline" onClick={finance.retry}>Try again</button> : null}
      </div> : null}
      {finance.status === "ready" && settled && invoice ? <p className="rounded-lg bg-[var(--surface-muted)] p-3 text-sm">Already paid: {invoice.invoiceNumber}. Nothing more to charge.</p> : null}
      {finance.status === "ready" && !settled ? <>
        {invoice ? <p className="text-sm text-[var(--text-muted)]">Bill {invoice.invoiceNumber} is open for this visit · balance {formatNpr(invoice.balanceNpr)}.</p> : null}
        <div className="grid grid-cols-3 gap-2" role="group" aria-label="Payment">
          <button type="button" aria-pressed={payment?.kind === "paid"} className={segment(payment?.kind === "paid")} onClick={() => setPayment({ kind: "paid", amountNpr: amount, method: "Cash", reference: "" })}>Paid now</button>
          <button type="button" aria-pressed={payment?.kind === "later"} className={segment(payment?.kind === "later")} onClick={() => setPayment({ kind: "later", amountNpr: amount })}>Pay later</button>
          <button type="button" aria-pressed={payment?.kind === "none"} className={segment(payment?.kind === "none")} onClick={() => setPayment({ kind: "none" })}>No charge</button>
        </div>
        {payment?.kind === "paid" || payment?.kind === "later" ? <label className="block text-sm font-medium">Amount (NPR)
          <input className={inputClassName + " mt-1"} inputMode="decimal" placeholder="0" value={payment.amountNpr} onChange={(event) => setPayment({ ...payment, amountNpr: event.target.value.replace(/[^\d.]/g, "") })} />
        </label> : null}
        {payment?.kind === "paid" ? <>
          <Chips label="Payment method" options={PAYMENT_METHODS.map((item) => ({ label: item.label, value: item.value }))} selected={payment.method} onPick={(method) => setPayment({ ...payment, method: method as typeof payment.method })} />
          {payment.method !== "Cash" ? <input aria-label="Payment reference" className={inputClassName} maxLength={120} placeholder="Reference or transaction id" value={payment.reference} onChange={(event) => setPayment({ ...payment, reference: event.target.value })} /> : null}
        </> : null}
        {!finance.canIssue && (payment?.kind === "paid" || payment?.kind === "later") && !(invoice && invoice.status !== "Draft") ? <p className="text-[13px] text-[var(--text-muted)]">The bill is saved as a draft. An owner, admin or finance staff member issues it; then the payment is logged.</p> : null}
      </> : null}
    </fieldset>
  </div>;
}
