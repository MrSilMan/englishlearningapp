/**
 * Launch markets. To add a country, add one entry here.
 * `currency` is what the student is charged in; `locale` is the interface language.
 */
export const LOCALES = ["pt-PT", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "pt-PT";
/** Set once a student's country is known. */
export const LOCALE_COOKIE = "locale";
/** Currency of a plan's default price, used by every country without its own price. */
export const DEFAULT_CURRENCY = "EUR";

export type Market = {
  callingCode: string;
  currency: string;
  locale: Locale;
  timeZone: string;
};

export const MARKETS = {
  AO: { callingCode: "244", currency: "AOA", locale: "pt-PT", timeZone: "Africa/Luanda" },
  BR: { callingCode: "55", currency: "BRL", locale: "pt-BR", timeZone: "America/Sao_Paulo" },
  PT: { callingCode: "351", currency: "EUR", locale: "pt-PT", timeZone: "Europe/Lisbon" },
  MZ: { callingCode: "258", currency: "EUR", locale: "pt-PT", timeZone: "Africa/Maputo" },
  CV: { callingCode: "238", currency: "EUR", locale: "pt-PT", timeZone: "Atlantic/Cape_Verde" },
  GW: { callingCode: "245", currency: "EUR", locale: "pt-PT", timeZone: "Africa/Bissau" },
  ST: { callingCode: "239", currency: "EUR", locale: "pt-PT", timeZone: "Africa/Sao_Tome" },
  TL: { callingCode: "670", currency: "EUR", locale: "pt-PT", timeZone: "Asia/Dili" },
} as const satisfies Record<string, Market>;

export type CountryCode = keyof typeof MARKETS;
export const COUNTRY_CODES = Object.keys(MARKETS) as CountryCode[];
export const CURRENCIES = [...new Set(COUNTRY_CODES.map((country) => MARKETS[country].currency))];

/** Time zones offered for groups, one per market. */
export const TIME_ZONES = COUNTRY_CODES.map((country) => MARKETS[country].timeZone);

export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === "string" && Object.hasOwn(MARKETS, value);
}

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale === value);
}

/** Suggests a country from an international number: "+244…" or "00244…". Local numbers give null. */
export function countryFromPhone(phone: string): CountryCode | null {
  const number = phone.replace(/[^\d+]/g, "").replace(/^00/, "+");
  return COUNTRY_CODES.find((code) => number.startsWith(`+${MARKETS[code].callingCode}`)) ?? null;
}

export function localeForCountry(country: string | null | undefined): Locale {
  return isCountryCode(country) ? MARKETS[country].locale : DEFAULT_LOCALE;
}
