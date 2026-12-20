import assert from "node:assert/strict";
import test from "node:test";
import { buildWhatsappMessage, firstName, suggestedWhatsappReason, whatsappHistoryLabel, whatsappLink, WHATSAPP_REASONS } from "./whatsapp";

const clinic = { name: "Koi Eye Care", phone: "01-4412345" };

test("each reason builds a short message with only first name, clinic, date/time and clinic phone", () => {
  for (const reason of WHATSAPP_REASONS) {
    const text = buildWhatsappMessage({ reason: reason.key, fullName: "Sita Kumari Sharma", clinic, atIso: "2026-12-11T04:45:00Z" });
    assert.match(text, /Sita\b/); assert.doesNotMatch(text, /Kumari|Sharma/);
    assert.match(text, /Koi Eye Care/); assert.match(text, /01-4412345/);
    assert.ok(text.length < 400, reason.key);
  }
  const reminder = buildWhatsappMessage({ reason: "appointment_reminder", fullName: "Sita Sharma", clinic, atIso: "2026-12-11T04:45:00Z" });
  assert.match(reminder, /11 Dec 2026/); assert.match(reminder, /10:30/);
});

test("no clinical details can enter a message; missing optional parts are left out cleanly", () => {
  const text = buildWhatsappMessage({ reason: "after_treatment_check", fullName: "Ram", clinic: { name: "Clinic", phone: null }, atIso: null,
    ...({ note: "root canal", procedure: "extraction" } as object) });
  assert.doesNotMatch(text, /root canal|extraction|undefined|null/);
  const recall = buildWhatsappMessage({ reason: "recall", fullName: "  ", clinic: { name: "Clinic", phone: "" }, atIso: null });
  assert.match(recall, /^Namaste,/); assert.doesNotMatch(recall, /undefined|null|call us on/i);
});

test("a Nepali variant exists for every reason", () => {
  for (const reason of WHATSAPP_REASONS) {
    const text = buildWhatsappMessage({ reason: reason.key, fullName: "Sita", clinic, atIso: "2026-12-11T04:45:00Z", language: "ne" });
    assert.match(text, /नमस्ते/); assert.match(text, /Koi Eye Care/);
  }
});

test("wa.me links use digits only and encode the message", () => {
  assert.equal(whatsappLink("+9779812345678", "Hi & bye?"), "https://wa.me/9779812345678?text=Hi%20%26%20bye%3F");
  assert.equal(whatsappLink(null, "Hi"), null);
  assert.equal(whatsappLink("", "Hi"), null);
});

test("helpers pick a sensible default reason and first name", () => {
  assert.equal(firstName(" Sita  Sharma "), "Sita"); assert.equal(firstName(""), "");
  assert.equal(suggestedWhatsappReason({ upcomingVisitAtIso: "2026-12-11T04:45:00Z", visitAtIso: null }), "appointment_reminder");
  assert.equal(suggestedWhatsappReason({ upcomingVisitAtIso: null, visitAtIso: "2026-12-01T04:45:00Z" }), "after_treatment_check");
  assert.equal(suggestedWhatsappReason({ upcomingVisitAtIso: null, visitAtIso: null }), "recall");
});

test("a sent WhatsApp stays 'waiting for reply' until staff record a later reply", () => {
  const sent = { id: "a", atIso: "2026-12-01T05:00:00Z", channel: "whatsapp", direction: "outbound", source: "manual", result: null, label: "WhatsApp sent" };
  assert.equal(whatsappHistoryLabel(sent, [sent]), "WhatsApp sent, waiting for reply");
  const earlierReply = { ...sent, id: "b", atIso: "2026-11-30T05:00:00Z", direction: "inbound", result: "reached" };
  assert.equal(whatsappHistoryLabel(sent, [sent, earlierReply]), "WhatsApp sent, waiting for reply");
  const reply = { ...sent, id: "c", atIso: "2026-12-01T06:00:00Z", direction: "inbound", result: "reached" };
  assert.equal(whatsappHistoryLabel(sent, [reply, sent]), "WhatsApp sent, client replied");
  assert.equal(whatsappHistoryLabel(reply, [reply, sent]), "Client replied on WhatsApp");
  const call = { ...sent, channel: "call", result: "reached", label: "Spoke to client" };
  assert.equal(whatsappHistoryLabel(call, [call]), "Spoke to client");
});
