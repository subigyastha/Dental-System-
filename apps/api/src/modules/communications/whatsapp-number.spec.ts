import assert from "node:assert/strict";
import test from "node:test";
import { whatsappNumber } from "./whatsapp-number";

test("Nepal mobiles in any entered form become +977 E.164", () => {
  for (const value of ["9812345678", "09812345678", "+977 981-234-5678", "00977 9812345678", "9779812345678", "9701234567", "9612345678"]) {
    assert.match(whatsappNumber([], value) ?? "", /^\+9779[6-8]\d{8}$/, value);
  }
  assert.equal(whatsappNumber([], "981-234-5678"), "+9779812345678");
});

test("landlines, short, foreign-looking and empty numbers have no WhatsApp number", () => {
  for (const value of ["", null, undefined, "01-4412345", "014412345", "98123", "98123456789", "+44 7700 900123", "9512345678"]) {
    assert.equal(whatsappNumber([], value), null, String(value));
  }
});

test("an active primary mobile ClientPhone wins over other numbers and the legacy phone field", () => {
  const phones = [
    { normalizedValue: "9779801111111", type: "Mobile", isPrimary: false, archivedAt: null },
    { normalizedValue: "9779802222222", type: "Mobile", isPrimary: true, archivedAt: null },
    { normalizedValue: "9779803333333", type: "Mobile", isPrimary: true, archivedAt: new Date() },
  ];
  assert.equal(whatsappNumber(phones, "9804444444"), "+9779802222222");
  assert.equal(whatsappNumber([phones[0]], "9804444444"), "+9779801111111");
  assert.equal(whatsappNumber([{ normalizedValue: "97714412345", type: "Landline", isPrimary: true, archivedAt: null }], "9804444444"), "+9779804444444");
  assert.equal(whatsappNumber([phones[2]], ""), null);
});
