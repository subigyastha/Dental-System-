import { randomUUID } from "node:crypto";

import { BadRequestException } from "@nestjs/common";

/**
 * Staff can be added with a phone number only (study 55 "Simplified staff
 * setup"). `User.email` is required and unique per clinic, so a phone-only
 * person gets a random address on the reserved `.invalid` domain. It is never
 * shown in the app (mapped to "") and cannot sign in: the account has no
 * password, and a password can't be set until a real email is added.
 */
export const NO_EMAIL_DOMAIN = "no-email.invalid";

export function isPlaceholderStaffEmail(email: string | null | undefined) {
  return Boolean(email && email.toLowerCase().endsWith(`@${NO_EMAIL_DOMAIN}`));
}

export function visibleStaffEmail(email: string) {
  return isPlaceholderStaffEmail(email) ? "" : email;
}

/** Returns the email to store: the given one, the existing placeholder, or a new placeholder. */
export function resolveStaffEmail(
  input: { email?: string | null; phone?: string | null },
  existingEmail?: string,
) {
  const email = input.email?.trim().toLowerCase();
  if (email) {
    if (isPlaceholderStaffEmail(email)) throw new BadRequestException("Enter a real email address");
    return email;
  }
  if (!input.phone?.trim()) throw new BadRequestException("Enter a phone number or an email");
  if (existingEmail && isPlaceholderStaffEmail(existingEmail)) return existingEmail;
  return `staff-${randomUUID()}@${NO_EMAIL_DOMAIN}`;
}
