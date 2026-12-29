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

type LinkPrice =
  | { ok: true; amount: number; currency: string }
  | { ok: false; reason: "CURRENCY_MISMATCH" | "PRICE_MISSING" };

/** What a student pays through a link. A custom price works only in its own currency. */
export function priceForLink(
  link: { customAmount: number | null; customCurrency: string | null },
  planPrices: readonly Price[],
  country: CountryCode,
): LinkPrice {
  if (link.customAmount !== null && link.customCurrency !== null) {
    return link.customCurrency === MARKETS[country].currency
      ? { ok: true, amount: link.customAmount, currency: link.customCurrency }
      : { ok: false, reason: "CURRENCY_MISMATCH" };
  }
  const price = selectPrice(planPrices, country);
  return price
    ? { ok: true, amount: price.amount, currency: price.currency }
    : { ok: false, reason: "PRICE_MISSING" };
}

/** Countries where this plan cannot be sold yet. */
export function countriesWithoutPrice(prices: readonly Price[]): CountryCode[] {
  return COUNTRY_CODES.filter((country) => selectPrice(prices, country) === null);
}
