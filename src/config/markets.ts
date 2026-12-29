/**
 * Launch markets. To add a country, add one entry here.
 * `currency` is what the student is charged in; `locale` is the interface language.
 */
export const LOCALES = ["pt-PT", "pt-BR"] as const;
export type Locale = (typeof LOCALES)[number];
export const DEFAULT_LOCALE: Locale = "pt-PT";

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

export function isCountryCode(value: unknown): value is CountryCode {
  return typeof value === "string" && Object.hasOwn(MARKETS, value);
}

export function isLocale(value: unknown): value is Locale {
  return LOCALES.some((locale) => locale === value);
}

export function localeForCountry(country: string | null | undefined): Locale {
  return isCountryCode(country) ? MARKETS[country].locale : DEFAULT_LOCALE;
}
