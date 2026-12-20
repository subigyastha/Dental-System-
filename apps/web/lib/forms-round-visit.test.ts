import assert from "node:assert/strict";
import test from "node:test";
import { newPaymentKeys, paymentSummary, saveVisitPayment, saveVisitReport, suggestedFollowup, unsavedPartsLabel, visitSheetProblem, type VisitPaymentDeps, type VisitSheet } from "./visit-record";

const at = (iso: string) => new Date(iso);
const sheet = (patch: Partial<VisitSheet> = {}): VisitSheet => ({ serviceId: "svc-1", procedure: "Scaling", note: "", payment: { kind: "none" }, ...patch });
const capabilities = { canCreateDraft: true, canIssue: true, canRecordPayment: true, canInitiateCorrection: false, canApproveCorrection: false, canReconcile: false };

test("visit sheet suggests 7 days after treatment and 6 months for recall", () => {
  const now = at("2026-12-10T10:00:00+05:45");
  assert.deepEqual(suggestedFollowup("Treatment", "2026-12-10", now), { kind: "call", date: "2026-12-17", reason: "Check healing", note: "" });
  assert.deepEqual(suggestedFollowup("Preventive", "2026-12-10", now), { kind: "call", date: "2027-06-10", reason: "Routine check-up", note: "" });
  assert.equal(suggestedFollowup("diagnostic", "2026-08-31", now).date, "2027-02-28", "calendar months clamp to month end");
  assert.equal(suggestedFollowup("Surgery", "2026-11-01", now).date, "2026-12-10", "a visit logged late never suggests a past date");
});

test("visit sheet needs a procedure, a payment choice and a valid amount", () => {
  assert.match(visitSheetProblem(sheet({ procedure: " " }))!, /procedure/);
  assert.match(visitSheetProblem(sheet({ payment: null }))!, /No charge or Pay later/);
  assert.match(visitSheetProblem(sheet({ payment: { kind: "paid", amountNpr: "0", method: "Cash", reference: "" } }))!, /amount/);
  assert.match(visitSheetProblem(sheet({ payment: { kind: "later", amountNpr: "12.345" } }))!, /amount/);
  assert.match(visitSheetProblem(sheet({ payment: { kind: "paid", amountNpr: "1500", method: "MobileWallet", reference: "" } }))!, /reference/);
  assert.equal(visitSheetProblem(sheet({ payment: { kind: "paid", amountNpr: "1500", method: "Cash", reference: "" } })), null);
  assert.equal(visitSheetProblem(sheet({ payment: { kind: "skip" } })), null);
  assert.equal(paymentSummary({ kind: "paid", amountNpr: "1500", method: "MobileWallet", reference: "x" }), "NPR 1500 eSewa / Khalti");
  assert.equal(unsavedPartsLabel(["record", "payment"]), "visit note and payment");
  assert.equal(unsavedPartsLabel(["record", "payment", "followup"]), "visit note, payment and follow-up");
});

test("visit record is the per-visit report, with procedure, note and follow-up date", async () => {
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const fetchJson = async <T,>(path: string, init?: RequestInit) => { calls.push({ path, body: JSON.parse(String(init?.body)) }); return {} as T; };
  const ctx = { organizationId: "org-1", clientId: "client 1", appointmentId: "appt-1", providerId: "prov-1" };
  await saveVisitReport(sheet({ note: " Mild bleeding " }), { kind: "call", date: "2027-06-10", reason: "Routine check-up", note: "" }, ctx, fetchJson);
  await saveVisitReport(sheet(), { kind: "none", reason: "Treatment finished" }, ctx, fetchJson);
  assert.equal(calls[0].path, "/customers/client%201/visit-reports");
  assert.deepEqual(calls[0].body, { organizationId: "org-1", appointmentId: "appt-1", providerId: "prov-1", serviceId: "svc-1", visitSummary: "Scaling", clinicalNotes: "Mild bleeding", followUpRequired: true, followUpDateIso: "2027-06-10T12:00:00+05:45", updateDentalChart: false });
  assert.equal(calls[1].body.followUpRequired, false);
  assert.equal(calls[1].body.clinicalNotes, undefined);
});

type Invoice = { id: string; invoiceNumber: string; status: string; balanceNpr: string; capabilities: typeof capabilities };

function fakeFinance(start: Invoice[] = [], caps = capabilities) {
  const invoices = [...start];
  const log: string[] = [];
  const payments = new Map<string, string>();
  const deps = {
    loadWorkspace: async () => ({ capabilities: caps, visitContext: { id: "appt-1", locationId: "loc-1" }, invoices }),
    createInvoice: async (input: { lineItems: Array<{ unitPriceNpr: string }> }, key: string) => {
      log.push("create:" + key);
      const invoice = { id: "inv-" + key, invoiceNumber: "INV-1", status: "Draft", balanceNpr: input.lineItems[0].unitPriceNpr, capabilities: caps };
      if (!invoices.some((item) => item.id === invoice.id)) invoices.push(invoice);
      return { invoice: { id: invoice.id, invoiceNumber: "INV-1", status: "Draft" as const }, replayed: false };
    },
    issueInvoice: async (id: string, key: string) => {
      log.push("issue:" + key);
      const invoice = invoices.find((item) => item.id === id)!; invoice.status = "Issued";
      return { invoice: { id, invoiceNumber: "INV-1", status: "Issued" as const }, replayed: false };
    },
    recordPayment: async (params: { invoiceId: string; amountNpr: string; idempotencyKey: string }) => {
      log.push("pay:" + params.amountNpr);
      if (!payments.has(params.idempotencyKey)) {
        payments.set(params.idempotencyKey, params.amountNpr);
        const invoice = invoices.find((item) => item.id === params.invoiceId)!;
        invoice.balanceNpr = (Number(invoice.balanceNpr) - Number(params.amountNpr)).toFixed(2);
        invoice.status = Number(invoice.balanceNpr) > 0 ? "PartiallyPaid" : "Paid";
      }
      return { payment: { id: "pay", invoiceId: params.invoiceId, amountNpr: params.amountNpr, status: "Completed", paidAtIso: "" }, replayed: false };
    },
  };
  return { deps: deps as unknown as VisitPaymentDeps, log, invoices, payments };
}

const input = { clientId: "client-1", appointmentId: "appt-1", description: "Scaling", serviceId: "svc-1", paidAtIso: "2026-12-10T05:00:00.000Z", keys: newPaymentKeys("req-1") };
const paid = { kind: "paid" as const, amountNpr: "1500", method: "Cash" as const, reference: "" };

test("visit payment creates, issues and pays the visit bill once, even when retried", async () => {
  const finance = fakeFinance();
  assert.equal(await saveVisitPayment(paid, input, finance.deps), "paid");
  assert.deepEqual(finance.log, ["create:req-1:visit-invoice", "issue:req-1:visit-issue", "pay:1500.00"]);
  // Retry after a lost response: the visit bill is found and already settled, so nothing is charged again.
  assert.equal(await saveVisitPayment(paid, input, finance.deps), "already-paid");
  assert.equal(finance.payments.size, 1);
  assert.equal(finance.log.filter((entry) => entry.startsWith("create")).length, 1);
});

test("visit payment reuses an open bill and never pays more than its balance", async () => {
  const finance = fakeFinance([{ id: "inv-old", invoiceNumber: "INV-9", status: "Issued", balanceNpr: "500.00", capabilities }]);
  assert.equal(await saveVisitPayment(paid, input, finance.deps), "paid");
  assert.deepEqual(finance.log, ["pay:500.00"]);
});

test("pay later bills without a payment; no charge writes nothing; reception drafts only", async () => {
  const later = fakeFinance();
  assert.equal(await saveVisitPayment({ kind: "later", amountNpr: "800" }, input, later.deps), "billed");
  assert.deepEqual(later.log, ["create:req-1:visit-invoice", "issue:req-1:visit-issue"]);

  const none = fakeFinance();
  assert.equal(await saveVisitPayment({ kind: "none" }, input, none.deps), "none");
  assert.equal(await saveVisitPayment({ kind: "skip" }, input, none.deps), "none");
  assert.deepEqual(none.log, []);

  const reception = fakeFinance([], { ...capabilities, canIssue: false });
  assert.equal(await saveVisitPayment(paid, input, reception.deps), "drafted");
  assert.deepEqual(reception.log, ["create:req-1:visit-invoice"]);
});

test("visit payment refuses a visit without a clinic location", async () => {
  const finance = fakeFinance();
  const deps = { ...finance.deps, loadWorkspace: async () => ({ capabilities, visitContext: { id: "appt-1", locationId: null }, invoices: [] }) } as unknown as VisitPaymentDeps;
  await assert.rejects(saveVisitPayment(paid, input, deps), /clinic location/);
  assert.deepEqual(finance.log, []);
});
