import { normalizeClientPhone } from "../customers/client-phone-normalization";

export type WhatsappPhoneCandidate = { normalizedValue: string; type: string; isPrimary: boolean; archivedAt: Date | null };

/** Nepal mobile ranges (96x, 97x, 98x) after the +977 country code. */
const NEPAL_MOBILE = /^9779[6-8]\d{8}$/;

function asMobile(value?: string | null) {
  const digits = normalizeClientPhone(value);
  return NEPAL_MOBILE.test(digits) ? "+" + digits : null;
}

/**
 * The E.164 WhatsApp number for a client, or null when none is a valid Nepal mobile.
 * Prefers the active primary mobile ClientPhone, then any active mobile, then the legacy phone field.
 */
export function whatsappNumber(phones: WhatsappPhoneCandidate[], fallbackPhone?: string | null) {
  const active = phones.filter(phone => !phone.archivedAt && phone.type === "Mobile");
  const ordered = [...active.filter(phone => phone.isPrimary), ...active.filter(phone => !phone.isPrimary)];
  for (const phone of ordered) {
    const number = asMobile(phone.normalizedValue);
    if (number) return number;
  }
  return asMobile(fallbackPhone);
}
