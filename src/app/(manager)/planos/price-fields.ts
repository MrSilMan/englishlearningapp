import { getLocale, getTranslations } from "next-intl/server";
import { countryNames } from "@/lib/country-names";
import { amountToInput } from "@/lib/money";
import { PRICE_SLOTS } from "@/server/services/pricing";

type Price = { country: string | null; currency: string; amount: number };

/** One text field per price a plan can have, filled in with the current amounts. */
export async function priceFields(prices: Price[]) {
  const [t, locale] = await Promise.all([getTranslations("plans"), getLocale()]);
  const countries = countryNames(locale);
  return PRICE_SLOTS.map(({ key, country, currency }) => {
    // An old price in another currency is not shown: the amount would mean something else.
    const current = prices.find((price) => price.country === country && price.currency === currency);
    return {
      key,
      label: t("priceLabel", { country: country ? countries[country] : t("defaultPrice"), currency }),
      value: current ? amountToInput(current.amount, currency) : "",
    };
  });
}
