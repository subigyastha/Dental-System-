import { apiFetchJson } from "./api-client";
import { createFinanceInvoice, issueFinanceInvoice, loadFinanceWorkspace, recordFinancePayment } from "./finance-api";
import { isPositiveMoney, requiresPaymentReference } from "./finance-domain";
import { addDaysToDateKey, addMonthsToDateKey } from "./followup-presets";
import { clinicDateTime } from "./followup-work";
import type { NextFollowupChoice } from "./next-followup";

/**
 * Visit record at Complete (doc 55 §3, plan 60 W2): procedure, note, payment and next follow-up
 * in one sheet. No schema change: the record is the existing visit report (one per appointment,
 * upserted), payment uses the visit invoice API with idempotency keys.
 */

export const PAYMENT_METHODS = [
  { value: "Cash", label: "Cash" },
  { value: "MobileWallet", label: "eSewa / Khalti" },
  { value: "BankTransfer", label: "Bank" },
  { value: "Card", label: "Card" },
] as const;
export type VisitPaymentMethod = (typeof PAYMENT_METHODS)[number]["value"];

export type VisitPaymentChoice =
  | { kind: "paid"; amountNpr: string; method: VisitPaymentMethod; reference: string }
  | { kind: "later"; amountNpr: string }
  | { kind: "none" }
  /** The signed-in staff member cannot bill (e.g. a doctor): reception logs it later. */
  | { kind: "skip" };

export type VisitSheet = {
  /** Service the record is filed under (picked chip, or the booked service for "Other"). */
  serviceId: string;
  /** Procedure as written on the record: the chip's name or the typed "Other" text. */
  procedure: string;
  note: string;
  payment: VisitPaymentChoice | null;
};

/** Categories whose follow-up is the routine recall (6 calendar months); the rest are after-treatment checks (7 days). */
const RECALL_CATEGORIES = new Set(["preventive", "diagnostic"]);

export function isRecallCategory(category: string | undefined) {
  return RECALL_CATEGORIES.has((category ?? "").trim().toLowerCase());
}

/** Suggested next follow-up (doc 55 decision 1): after treatment 7 days, recall 6 months, from the visit date. */
export function suggestedFollowup(category: string | undefined, visitDateKey: string, now = new Date()): Extract<NextFollowupChoice, { kind: "call" }> {
  const recall = isRecallCategory(category);
  const date = recall ? addMonthsToDateKey(visitDateKey, 6) : addDaysToDateKey(visitDateKey, 7);
  const today = clinicDateTime(now).date;
  return { kind: "call", date: date < today ? today : date, reason: recall ? "Routine check-up" : "Check healing", note: "" };
}

export function visitSheetProblem(sheet: VisitSheet): string | null {
  if (!sheet.procedure.trim()) return "Choose or type the procedure done.";
  if (!sheet.serviceId) return "This visit has no booked service to file the record under. Edit the booking first.";
  const payment = sheet.payment;
  if (!payment) return "Enter the payment, or choose No charge or Pay later.";
  if (payment.kind === "paid" || payment.kind === "later") {
    if (!isPositiveMoney(payment.amountNpr)) return "Enter the amount in NPR.";
  }
  if (payment.kind === "paid" && requiresPaymentReference(payment.method) && !payment.reference.trim()) return "Enter the payment reference.";
  return null;
}

export function paymentSummary(payment: VisitPaymentChoice | null) {
  if (!payment || payment.kind === "skip") return "";
  if (payment.kind === "none") return "no charge";
  if (payment.kind === "later") return `NPR ${payment.amountNpr} to pay later`;
  return `NPR ${payment.amountNpr} ${PAYMENT_METHODS.find((item) => item.value === payment.method)?.label ?? payment.method}`;
}

type FetchJson = <T>(path: string, init?: RequestInit) => Promise<T>;

export type VisitRecordContext = {
  organizationId: string;
  clientId: string;
  appointmentId: string;
  providerId: string;
};

/** Follow-up date stored on the record: clinic noon, so it never shifts a day in display. */
function followupDateIso(date: string) {
  return `${date}T12:00:00+05:45`;
}

/** Saves the visit report. It is one row per appointment (upsert), so a retry never doubles. */
export async function saveVisitReport(sheet: VisitSheet, followup: NextFollowupChoice, ctx: VisitRecordContext, fetchJson: FetchJson = apiFetchJson as FetchJson) {
  const call = followup.kind === "call" ? followup : null;
  await fetchJson(`/customers/${encodeURIComponent(ctx.clientId)}/visit-reports`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      organizationId: ctx.organizationId,
      appointmentId: ctx.appointmentId,
      providerId: ctx.providerId,
      serviceId: sheet.serviceId,
      visitSummary: sheet.procedure.trim().slice(0, 200),
      clinicalNotes: sheet.note.trim() || undefined,
      followUpRequired: Boolean(call),
      followUpDateIso: call ? followupDateIso(call.date) : undefined,
      updateDentalChart: false,
    }),
  });
}

export type VisitPaymentKeys = { invoice: string; issue: string; payment: string };
export type VisitPaymentOutcome = "none" | "paid" | "billed" | "drafted" | "already-paid";

export type VisitPaymentDeps = {
  loadWorkspace: typeof loadFinanceWorkspace;
  createInvoice: typeof createFinanceInvoice;
  issueInvoice: typeof issueFinanceInvoice;
  recordPayment: typeof recordFinancePayment;
};

const defaultPaymentDeps: VisitPaymentDeps = {
  loadWorkspace: loadFinanceWorkspace,
  createInvoice: createFinanceInvoice,
  issueInvoice: issueFinanceInvoice,
  recordPayment: recordFinancePayment,
};

export function newPaymentKeys(requestId: string): VisitPaymentKeys {
  return { invoice: requestId + ":visit-invoice", issue: requestId + ":visit-issue", payment: requestId + ":visit-payment" };
}

const OPEN_STATUSES = new Set(["Draft", "Issued", "PartiallyPaid", "Paid"]);

/**
 * Payment for the visit through the invoice API. Never double-charges:
 * it reuses the visit's own invoice when one exists (so a retry after a lost response finds it),
 * every write carries an idempotency key that stays the same on retry,
 * and nothing is recorded once the invoice has no balance left.
 */
export async function saveVisitPayment(
  choice: VisitPaymentChoice,
  input: { clientId: string; appointmentId: string; description: string; serviceId?: string; paidAtIso: string; keys: VisitPaymentKeys },
  deps: VisitPaymentDeps = defaultPaymentDeps,
): Promise<VisitPaymentOutcome> {
  if (choice.kind === "none" || choice.kind === "skip") return "none";
  const workspace = await deps.loadWorkspace({ clientId: input.clientId, appointmentId: input.appointmentId });
  const locationId = workspace.visitContext?.locationId;
  if (!locationId) throw new Error("This visit has no clinic location, so the payment cannot be logged.");
  const existing = workspace.invoices.find((invoice) => OPEN_STATUSES.has(invoice.status));
  let invoice: { id: string; status: string; balanceNpr: string };
  if (existing) {
    invoice = existing;
  } else {
    const created = await deps.createInvoice({
      locationId,
      clientId: input.clientId,
      appointmentId: input.appointmentId,
      lineItems: [{ serviceId: input.serviceId, description: input.description.slice(0, 200) || "Visit", quantity: 1, unitPriceNpr: choice.amountNpr }],
    }, input.keys.invoice);
    invoice = { id: created.invoice.id, status: created.invoice.status, balanceNpr: choice.amountNpr };
  }
  if (invoice.status === "Draft") {
    if (!(existing?.capabilities ?? workspace.capabilities).canIssue) return "drafted";
    await deps.issueInvoice(invoice.id, input.keys.issue);
    invoice = { ...invoice, status: "Issued" };
  }
  if (choice.kind === "later") return "billed";
  const balance = Number(invoice.balanceNpr);
  if (!(balance > 0)) return "already-paid";
  const amount = Math.min(Number(choice.amountNpr), balance);
  await deps.recordPayment({
    invoiceId: invoice.id,
    locationId,
    amountNpr: amount.toFixed(2),
    method: choice.method,
    paidAtIso: input.paidAtIso,
    referenceNumber: choice.reference.trim() || undefined,
    idempotencyKey: input.keys.payment,
  });
  return "paid";
}

/** Plain words for the amber "Visit completed; X not saved." banner. */
export function unsavedPartsLabel(parts: Array<"record" | "payment" | "followup">) {
  const names = parts.map((part) => (part === "record" ? "visit note" : part === "payment" ? "payment" : "follow-up"));
  if (names.length <= 1) return names[0] ?? "";
  return names.slice(0, -1).join(", ") + " and " + names[names.length - 1];
}
