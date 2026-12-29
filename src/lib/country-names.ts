import { COUNTRY_CODES, type CountryCode } from "@/config/markets";

export function countryNames(locale: string): Record<CountryCode, string> {
  const names = new Intl.DisplayNames(locale, { type: "region" });
  return Object.fromEntries(COUNTRY_CODES.map((code) => [code, names.of(code) ?? code])) as Record<CountryCode, string>;
}
