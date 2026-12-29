import { describe, expect, it } from "vitest";
import { COUNTRY_CODES } from "@/config/markets";
import { countriesWithoutPrice, PRICE_SLOTS, selectPrice } from "@/server/services/pricing";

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
