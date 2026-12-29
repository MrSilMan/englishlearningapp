import { describe, expect, it } from "vitest";
import { COUNTRY_CODES } from "@/config/markets";
import { countriesWithoutPrice, PRICE_SLOTS, priceForLink, selectPrice } from "@/server/services/pricing";

const base = { country: null, currency: "EUR", amount: 2500 };
const angola = { country: "AO", currency: "AOA", amount: 2_000_000 };
const brazil = { country: "BR", currency: "BRL", amount: 12_000 };
const portugal = { country: "PT", currency: "EUR", amount: 3000 };

describe("selectPrice", () => {
  it("uses the country's own price before the default one", () => {
    const prices = [base, angola, brazil, portugal];
    expect(selectPrice(prices, "PT")).toBe(portugal);
    expect(selectPrice(prices, "AO")).toBe(angola);
    expect(selectPrice(prices, "BR")).toBe(brazil);
    expect(selectPrice(prices, "MZ")).toBe(base);
  });

  it("never charges Angola or Brazil the default price in euros", () => {
    expect(selectPrice([base], "AO")).toBeNull();
    expect(selectPrice([base], "BR")).toBeNull();
  });

  it("refuses a price left in a currency the country no longer uses", () => {
    expect(selectPrice([base, { country: "MZ", currency: "MZN", amount: 100 }], "MZ")).toBeNull();
  });

  it("returns nothing when there is no price", () => {
    expect(selectPrice([], "PT")).toBeNull();
  });
});

describe("priceForLink", () => {
  const standard = { customAmount: null, customCurrency: null };
  const special = { customAmount: 1_500_000, customCurrency: "AOA" };

  it("uses the plan's price for the country", () => {
    expect(priceForLink(standard, [base, angola], "AO")).toEqual({ ok: true, amount: 2_000_000, currency: "AOA" });
    expect(priceForLink(standard, [base, angola], "PT")).toEqual({ ok: true, amount: 2500, currency: "EUR" });
    expect(priceForLink(standard, [base], "BR")).toEqual({ ok: false, reason: "PRICE_MISSING" });
  });

  it("uses a custom price only in its own currency, even when the plan has a price", () => {
    expect(priceForLink(special, [base, angola], "AO")).toEqual({ ok: true, amount: 1_500_000, currency: "AOA" });
    expect(priceForLink(special, [base, angola], "PT")).toEqual({ ok: false, reason: "CURRENCY_MISMATCH" });
    expect(priceForLink(special, [], "AO")).toMatchObject({ ok: true });
  });
});

it("lists the countries where a plan cannot be sold", () => {
  expect(countriesWithoutPrice([base])).toEqual(["AO", "BR"]);
  expect(countriesWithoutPrice([base, angola, brazil])).toEqual([]);
  expect(countriesWithoutPrice([])).toEqual(COUNTRY_CODES);
});

it("offers one default price and one per country, each in the country's currency", () => {
  expect(PRICE_SLOTS).toHaveLength(COUNTRY_CODES.length + 1);
  expect(PRICE_SLOTS.find(({ key }) => key === "default")).toEqual({ key: "default", country: null, currency: "EUR" });
  expect(PRICE_SLOTS.find(({ key }) => key === "AO")?.currency).toBe("AOA");
});
