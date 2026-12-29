import { parsePhoneNumberFromString } from "libphonenumber-js";
import type { CountryCode } from "@/config/markets";

/**
 * Returns the number in E.164 format, or null. Numbers without a prefix are read as local to `country`,
 * and refused when there is no country.
 */
export function parsePhone(text: string, country?: CountryCode): string | null {
  const phone = parsePhoneNumberFromString(text, country);
  return phone?.isValid() ? phone.number : null;
}

/** +244923456789 becomes "+244 923 456 789", grouped the way that country does it. */
export function formatPhone(e164: string): string {
  return parsePhoneNumberFromString(e164)?.formatInternational() ?? e164;
}
