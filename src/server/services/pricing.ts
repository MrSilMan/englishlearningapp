import { COUNTRY_CODES, DEFAULT_CURRENCY, MARKETS, type CountryCode } from "@/config/markets";

type Price = { country: string | null; currency: string; amount: number };

/** The prices a plan can have: one default and one for each country. The currency is never typed in. */
export const PRICE_SLOTS: ReadonlyArray<{ key: string; country: CountryCode | null; currency: string }> = [
  { key: "default", country: null, currency: DEFAULT_CURRENCY },
  ...COUNTRY_CODES.map((country) => ({ key: country, country, currency: MARKETS[country].currency })),
];

/**
 * The price for a student's country: its own price if there is one, otherwise the default price.
 * Returns null when that price is not in the country's currency, because amounts are never converted.
 */
export function selectPrice<T extends Price>(prices: readonly T[], country: CountryCode): T | null {
  const price = prices.find((item) => item.country === country) ?? prices.find((item) => item.country === null);
  return price?.currency === MARKETS[country].currency ? price : null;
}

/** Countries where this plan cannot be sold yet. */
export function countriesWithoutPrice(prices: readonly Price[]): CountryCode[] {
  return COUNTRY_CODES.filter((country) => selectPrice(prices, country) === null);
}
